/* ============================================================================
   VP Reader Enterprise — Modular Core Engine (Browser & Node.js Universal)
   Provides:
   1. OPFS + IndexedDB Workspace & Binary Persistence (VPCore.Storage)
   2. XFDF & JSON Annotation Serialization (VPCore.XFDF)
   3. Calibrated Measurement Math: Distance, Perimeter, Polygon Area (VPCore.Measure)
   4. Advanced Regex / Case / Whole-Word / Multi-Doc Search & Auto-Outline (VPCore.Search)
   5. Local-First Semantic Document Intelligence (BM25 + TF-IDF + BBox Citations) (VPCore.Intelligence)
   6. Cross-Document Text & Layout Diff Engine (VPCore.Diff)
   7. Study & Knowledge Graph: Spaced-Repetition Flashcards (SM-2), Citations (BibTeX/APA/MLA/Chicago), Obsidian Markdown (VPCore.Study)
   8. CRDT LWW-Element-Set Collaborative State & Webhook Adapter (VPCore.Collab)
   9. Document Assembly Utilities: Bates Numbering, Range Parsing, Dynamic Stamps (VPCore.Assembly)
============================================================================ */
'use strict';

(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.VPCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {

  /* =========================================================================
     1. STORAGE ENGINE: OPFS + IndexedDB Dual-Layer Workspace Persistence
  ========================================================================= */
  const DB_NAME = 'vp_reader_enterprise_db';
  const DB_VERSION = 1;

  class StorageEngine {
    constructor() {
      this.dbPromise = null;
      this.memoryFallback = new Map();
    }

    async openDB() {
      if (typeof indexedDB === 'undefined') return null;
      if (this.dbPromise) return this.dbPromise;
      this.dbPromise = new Promise((resolve) => {
        try {
          const req = indexedDB.open(DB_NAME, DB_VERSION);
          req.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('workspace')) db.createObjectStore('workspace', { keyPath: 'key' });
            if (!db.objectStoreNames.contains('flashcards')) db.createObjectStore('flashcards', { keyPath: 'id' });
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });
      return this.dbPromise;
    }

    async writeOPFS(fileName, uint8Array) {
      if (typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.getDirectory) return false;
      try {
        const rootDir = await navigator.storage.getDirectory();
        const safeName = 'vpr_' + String(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
        const fileHandle = await rootDir.getFileHandle(safeName, { create: true });
        if (fileHandle.createWritable) {
          const writable = await fileHandle.createWritable();
          await writable.write(uint8Array);
          await writable.close();
          return safeName;
        }
      } catch (_) {}
      return false;
    }

    async readOPFS(opfsKey) {
      if (!opfsKey || typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.getDirectory) return null;
      try {
        const rootDir = await navigator.storage.getDirectory();
        const fileHandle = await rootDir.getFileHandle(opfsKey);
        const file = await fileHandle.getFile();
        return new Uint8Array(await file.arrayBuffer());
      } catch (_) {
        return null;
      }
    }

    async deleteOPFS(opfsKey) {
      if (!opfsKey || typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.getDirectory) return;
      try {
        const rootDir = await navigator.storage.getDirectory();
        await rootDir.removeEntry(opfsKey);
      } catch (_) {}
    }

    async saveDocumentRecord(record) {
      // record: { id (fingerprint or fileName), fileName, bytes (Uint8Array), annotations, bookmarks, formValues, currentPage, zoomMode, viewMode, extraRotation, updatedAt }
      const copyBytes = record.bytes ? new Uint8Array(record.bytes) : null;
      let opfsKey = null;
      if (copyBytes) {
        opfsKey = await this.writeOPFS(record.id || record.fileName, copyBytes);
      }
      const payload = {
        id: record.id || record.fileName,
        fileName: record.fileName,
        opfsKey: opfsKey || null,
        bytes: opfsKey ? null : copyBytes, // only store bytes in IDB if OPFS unavailable
        size: copyBytes ? copyBytes.byteLength : (record.size || 0),
        annotations: record.annotations || [],
        bookmarks: record.bookmarks || [],
        formValues: record.formValues || {},
        currentPage: record.currentPage || 1,
        zoomMode: record.zoomMode || 'fit-width',
        viewMode: record.viewMode || 'continuous',
        extraRotation: record.extraRotation || 0,
        updatedAt: Date.now()
      };

      this.memoryFallback.set('file:' + payload.id, { ...payload, bytes: copyBytes });
      if (record.fileName) {
        this.memoryFallback.set('filename:' + record.fileName, { ...payload, bytes: copyBytes });
      }

      const db = await this.openDB();
      if (!db) return payload.id;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('files', 'readwrite');
          tx.objectStore('files').put(payload);
          tx.oncomplete = () => resolve(payload.id);
          tx.onerror = () => resolve(payload.id);
        } catch (_) {
          resolve(payload.id);
        }
      });
    }

    async loadDocumentRecord(idOrFileName) {
      const mem = this.memoryFallback.get('file:' + idOrFileName) || this.memoryFallback.get('filename:' + idOrFileName);
      const db = await this.openDB();
      if (!db) return mem || null;

      const rec = await new Promise((resolve) => {
        try {
          const tx = db.transaction('files', 'readonly');
          const store = tx.objectStore('files');
          const req = store.get(idOrFileName);
          req.onsuccess = () => {
            if (req.result) { resolve(req.result); return; }
            // fallback scan by fileName
            const allReq = store.getAll();
            allReq.onsuccess = () => {
              const found = (allReq.result || []).find(r => r.fileName === idOrFileName || r.id === idOrFileName);
              resolve(found || null);
            };
            allReq.onerror = () => resolve(null);
          };
          req.onerror = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });

      const target = rec || mem;
      if (!target) return null;
      if (!target.bytes && target.opfsKey) {
        target.bytes = await this.readOPFS(target.opfsKey);
      } else if (target.bytes && !(target.bytes instanceof Uint8Array)) {
        target.bytes = new Uint8Array(target.bytes);
      }
      return target;
    }

    async listSavedDocuments() {
      const db = await this.openDB();
      if (!db) {
        const list = [];
        for (const [k, v] of this.memoryFallback.entries()) {
          if (k.startsWith('file:')) list.push(v);
        }
        return list;
      }
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('files', 'readonly');
          const req = tx.objectStore('files').getAll();
          req.onsuccess = () => resolve((req.result || []).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)));
          req.onerror = () => resolve([]);
        } catch (_) {
          resolve([]);
        }
      });
    }

    async deleteDocumentRecord(idOrFileName) {
      const rec = await this.loadDocumentRecord(idOrFileName);
      if (rec && rec.opfsKey) await this.deleteOPFS(rec.opfsKey);
      this.memoryFallback.delete('file:' + idOrFileName);
      this.memoryFallback.delete('filename:' + idOrFileName);
      const db = await this.openDB();
      if (!db) return;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('files', 'readwrite');
          tx.objectStore('files').delete(rec ? rec.id : idOrFileName);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch (_) {
          resolve();
        }
      });
    }

    async saveWorkspaceSession(session) {
      // session: { openDocIds: [], activeIndex: 0, viewMode, zoomMode, paperTint, nightTemp, guides }
      this.memoryFallback.set('workspace:current', session);
      const db = await this.openDB();
      if (!db) return;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('workspace', 'readwrite');
          tx.objectStore('workspace').put({ key: 'current', ...session, updatedAt: Date.now() });
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch (_) {
          resolve();
        }
      });
    }

    async loadWorkspaceSession() {
      const db = await this.openDB();
      if (!db) return this.memoryFallback.get('workspace:current') || null;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction('workspace', 'readonly');
          const req = tx.objectStore('workspace').get('current');
          req.onsuccess = () => resolve(req.result || this.memoryFallback.get('workspace:current') || null);
          req.onerror = () => resolve(null);
        } catch (_) {
          resolve(null);
        }
      });
    }
  }

  /* =========================================================================
     2. XFDF (ISO 19444-1) & JSON ANNOTATION SERIALIZATION
  ========================================================================= */
  const xmlEsc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  const xmlUnesc = (s) => String(s == null ? '' : s)
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');

  function annotBounds(a) {
    const xs = [], ys = [];
    if (a.points && a.points.length) a.points.forEach(p => { xs.push(p.x); ys.push(p.y); });
    if (a.p1 && a.p2) { xs.push(a.p1.x, a.p2.x); ys.push(a.p1.y, a.p2.y); }
    if (a.rects && a.rects.length) a.rects.forEach(r => { xs.push(r.x1, r.x2); ys.push(r.y1, r.y2); });
    if (a.pos) { xs.push(a.pos.x, a.pos.x + 100); ys.push(a.pos.y - 24, a.pos.y); }
    if (!xs.length) return { x1: 0, y1: 0, x2: 10, y2: 10 };
    return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
  }

  const XFDF = {
    exportToXFDF(annotations, fileName = 'document.pdf') {
      const lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve">',
        `  <f href="${xmlEsc(fileName)}"/>`,
        '  <annots>'
      ];

      for (const a of (annotations || [])) {
        const page0 = Math.max(0, (a.page || 1) - 1);
        const b = annotBounds(a);
        const rectAttr = `${b.x1.toFixed(2)},${b.y1.toFixed(2)},${b.x2.toFixed(2)},${b.y2.toFixed(2)}`;
        const colorAttr = xmlEsc(a.color || '#ffd400');
        const authorAttr = xmlEsc(a.author || 'VP Reader');
        const statusAttr = xmlEsc(a.status || 'Open');
        const idAttr = xmlEsc(a.id != null ? String(a.id) : String(Date.now()));
        const opAttr = (a.opacity != null ? a.opacity : 1).toFixed(2);
        const swAttr = a.strokeWidth || 2;
        const payloadJson = xmlEsc(JSON.stringify({ ...a, _img: undefined }));

        let tag = 'square';
        if (a.type === 'highlight') tag = 'highlight';
        else if (a.type === 'underline') tag = 'underline';
        else if (a.type === 'strike') tag = 'strikeout';
        else if (a.type === 'squiggly') tag = 'squiggly';
        else if (a.type === 'note') tag = 'text';
        else if (a.type === 'text' || a.type === 'callout') tag = 'freetext';
        else if (a.type === 'ink' || a.type === 'highlighter') tag = 'ink';
        else if (a.type === 'line' || a.type === 'arrow' || a.type === 'measure') tag = 'line';
        else if (a.type === 'ellipse') tag = 'circle';
        else if (a.type === 'polygon') tag = 'polygon';
        else if (a.type === 'redact') tag = 'redact';
        else if (a.type === 'rubberstamp') tag = 'stamp';

        lines.push(`    <${tag} page="${page0}" rect="${rectAttr}" color="${colorAttr}" opacity="${opAttr}" width="${swAttr}" title="${authorAttr}" name="${idAttr}" state="${statusAttr}" vpr-type="${xmlEsc(a.type)}" vpr-json="${payloadJson}">`);
        if (a.text) {
          lines.push(`      <contents>${xmlEsc(a.text)}</contents>`);
        }
        if (Array.isArray(a.replies) && a.replies.length) {
          lines.push(`      <replies>${xmlEsc(JSON.stringify(a.replies))}</replies>`);
        }
        lines.push(`    </${tag}>`);
      }

      lines.push('  </annots>');
      lines.push('</xfdf>');
      return lines.join('\n');
    },

    importFromXFDF(xmlString) {
      const result = [];
      if (!xmlString || typeof xmlString !== 'string') return result;

      // Fast attribute extractor that works cleanly in both Browser and Node.js without external DOM dependencies
      const tagRegex = /<(highlight|underline|strikeout|squiggly|text|freetext|ink|line|circle|square|polygon|redact|stamp)\b([^>]*)>([\s\S]*?)<\/\1>/gi;
      let match;
      while ((match = tagRegex.exec(xmlString)) !== null) {
        const tag = match[1].toLowerCase();
        const attrStr = match[2];
        const inner = match[3] || '';

        const getAttr = (name) => {
          const m = attrStr.match(new RegExp(`${name}="([^"]*)"`, 'i'));
          return m ? xmlUnesc(m[1]) : null;
        };

        const rawJson = getAttr('vpr-json');
        if (rawJson) {
          try {
            const parsed = JSON.parse(rawJson);
            result.push(parsed);
            continue;
          } catch (_) {}
        }

        // Standard XFDF fallback for external Acrobat/Xodo XFDF files
        const page = parseInt(getAttr('page') || '0', 10) + 1;
        const rectParts = (getAttr('rect') || '0,0,100,100').split(',').map(Number);
        const [x1, y1, x2, y2] = rectParts.length === 4 ? rectParts : [0, 0, 100, 100];
        const color = getAttr('color') || '#ffd400';
        const opacity = parseFloat(getAttr('opacity') || '1');
        const strokeWidth = parseFloat(getAttr('width') || '2');
        const author = getAttr('title') || 'Reviewer';
        const status = getAttr('state') || 'Open';

        const contentsMatch = inner.match(/<contents>([\s\S]*?)<\/contents>/i);
        const text = contentsMatch ? xmlUnesc(contentsMatch[1]) : '';
        const repliesMatch = inner.match(/<replies>([\s\S]*?)<\/replies>/i);
        let replies = [];
        if (repliesMatch) {
          try { replies = JSON.parse(xmlUnesc(repliesMatch[1])); } catch (_) {}
        }

        let type = getAttr('vpr-type') || 'rect';
        if (!getAttr('vpr-type')) {
          if (tag === 'highlight' || tag === 'underline' || tag === 'squiggly') type = tag;
          else if (tag === 'strikeout') type = 'strike';
          else if (tag === 'text') type = 'note';
          else if (tag === 'freetext') type = 'text';
          else if (tag === 'circle') type = 'ellipse';
          else if (tag === 'square') type = 'rect';
          else if (tag === 'stamp') type = 'rubberstamp';
          else type = tag;
        }

        const annot = {
          type,
          page,
          color,
          opacity,
          strokeWidth,
          author,
          status,
          text,
          replies
        };

        if (['highlight', 'underline', 'strike', 'squiggly'].includes(type)) {
          annot.rects = [{ x1, y1, x2, y2 }];
        } else if (type === 'note' || type === 'text' || type === 'callout') {
          annot.pos = { x: x1, y: y2 };
        } else {
          annot.p1 = { x: x1, y: y1 };
          annot.p2 = { x: x2, y: y2 };
        }
        result.push(annot);
      }
      return result;
    }
  };

  /* =========================================================================
     3. CALIBRATED MEASUREMENT ENGINE (Distance, Perimeter, Polygon Area)
  ========================================================================= */
  const Measure = {
    distancePoints(p1, p2) {
      return Math.hypot((p2.x || 0) - (p1.x || 0), (p2.y || 0) - (p1.y || 0));
    },

    perimeterPoints(points, closed = false) {
      if (!Array.isArray(points) || points.length < 2) return 0;
      let total = 0;
      for (let i = 1; i < points.length; i++) {
        total += this.distancePoints(points[i - 1], points[i]);
      }
      if (closed && points.length > 2) {
        total += this.distancePoints(points[points.length - 1], points[0]);
      }
      return total;
    },

    polygonAreaPoints(points) {
      if (!Array.isArray(points) || points.length < 3) return 0;
      let sum = 0;
      for (let i = 0; i < points.length; i++) {
        const j = (i + 1) % points.length;
        sum += points[i].x * points[j].y - points[j].x * points[i].y;
      }
      return Math.abs(sum) / 2;
    },

    formatMeasurement(annot, scaleConfig) {
      // default: 72 PDF points = 1 inch
      const ppu = (scaleConfig && scaleConfig.ppu > 0) ? scaleConfig.ppu : 72;
      const unit = (scaleConfig && scaleConfig.unit) ? scaleConfig.unit : 'in';
      const mode = annot.measureMode || 'distance';

      if (mode === 'area' && Array.isArray(annot.points) && annot.points.length >= 3) {
        const areaPt2 = this.polygonAreaPoints(annot.points);
        const areaUnit2 = areaPt2 / (ppu * ppu);
        const perimUnit = this.perimeterPoints(annot.points, true) / ppu;
        return `${areaUnit2.toFixed(2)} ${unit}² (P: ${perimUnit.toFixed(2)} ${unit})`;
      }
      if (mode === 'perimeter' && Array.isArray(annot.points) && annot.points.length >= 2) {
        const perimUnit = this.perimeterPoints(annot.points, false) / ppu;
        return `${perimUnit.toFixed(2)} ${unit}`;
      }
      if (annot.p1 && annot.p2) {
        const distUnit = this.distancePoints(annot.p1, annot.p2) / ppu;
        return `${distUnit.toFixed(2)} ${unit}`;
      }
      return `0.00 ${unit}`;
    }
  };

  /* =========================================================================
     4. ADVANCED SEARCH (Regex, Case, Whole-Word, Snippets) & AUTO-OUTLINE
  ========================================================================= */
  const Search = {
    buildRegex(query, options = {}) {
      if (!query) return null;
      const { regex = false, caseSensitive = false, wholeWord = false } = options;
      let pattern = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (wholeWord) pattern = `\\b(?:${pattern})\\b`;
      const flags = caseSensitive ? 'g' : 'gi';
      try {
        return new RegExp(pattern, flags);
      } catch (_) {
        return null;
      }
    },

    searchDocumentPages(pagesTextItems, query, options = {}, docName = '') {
      // pagesTextItems: Array of { pageNumber, items: [{ str, transform, width, height }] }
      const rx = this.buildRegex(query, options);
      if (!rx) return [];
      const matches = [];

      for (const pg of pagesTextItems) {
        const items = pg.items || [];
        items.forEach((item, idx) => {
          const str = item.str || '';
          if (!str) return;
          rx.lastIndex = 0;
          let m;
          while ((m = rx.exec(str)) !== null) {
            if (m[0].length === 0) { rx.lastIndex++; continue; }
            const prevStr = idx > 0 ? (items[idx - 1].str || '') : '';
            const nextStr = idx < items.length - 1 ? (items[idx + 1].str || '') : '';
            const snippet = `${prevStr ? prevStr.slice(-25) + ' ' : ''}${str}${nextStr ? ' ' + nextStr.slice(0, 25) : ''}`.trim();
            matches.push({
              docName,
              page: pg.pageNumber,
              itemIdx: idx,
              start: m.index,
              len: m[0].length,
              matchText: m[0],
              snippet
            });
          }
        });
      }
      return matches;
    },

    generateAutoOutline(pagesTextItems) {
      // Heuristic heading detector based on font height (hypot of transform[2], transform[3] or transform[0], transform[3]) and numbered/title patterns
      const samples = [];
      for (const pg of pagesTextItems) {
        for (const item of (pg.items || [])) {
          const text = (item.str || '').trim();
          if (!text) continue;
          const tx = item.transform || [12, 0, 0, 12, 0, 0];
          const fontSize = Math.round(Math.hypot(tx[2] || 0, tx[3] || tx[0] || 12) * 10) / 10;
          samples.push({ page: pg.pageNumber, text, fontSize, y: tx[5] || 0 });
        }
      }
      if (!samples.length) return [];

      // Compute median body font size
      const sortedSizes = samples.map(s => s.fontSize).sort((a, b) => a - b);
      const medianSize = sortedSizes[Math.floor(sortedSizes.length / 2)] || 12;

      const headings = [];
      const seen = new Set();
      const numberedHeadingRx = /^(?:(?:chapter|section|part|phase|appendix)\s+\d+|(?:\d+\.)+\d*\s+[A-Z]|[IVXLCDM]+\.\s+[A-Z])/i;

      for (const s of samples) {
        if (s.text.length < 3 || s.text.length > 95) continue;
        const isLarger = s.fontSize >= medianSize * 1.18;
        const isNumbered = numberedHeadingRx.test(s.text);
        const isAllCapsHeading = s.fontSize >= medianSize && /^[A-Z0-9][A-Z0-9\s:&,\-–]{4,60}$/.test(s.text) && /[A-Z]{3}/.test(s.text);

        if (isLarger || isNumbered || isAllCapsHeading) {
          const key = `${s.page}:${s.text.toLowerCase()}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const level = s.fontSize >= medianSize * 1.45 ? 1 : (s.fontSize >= medianSize * 1.22 ? 2 : 3);
          headings.push({
            title: s.text,
            page: s.page,
            level,
            fontSize: s.fontSize,
            y: s.y
          });
        }
      }
      return headings.slice(0, 150);
    }
  };

  /* =========================================================================
     5. SEMANTIC DOCUMENT INTELLIGENCE (Local BM25 + TF-IDF + BBox Citations)
  ========================================================================= */
  const STOP_WORDS = new Set([
    'the', 'and', 'for', 'that', 'this', 'with', 'from', 'are', 'was', 'were', 'have', 'has', 'had',
    'not', 'but', 'what', 'all', 'when', 'can', 'said', 'there', 'use', 'each', 'which', 'she', 'how',
    'their', 'will', 'other', 'about', 'out', 'many', 'then', 'them', 'these', 'some', 'her', 'would',
    'make', 'like', 'him', 'into', 'time', 'look', 'two', 'more', 'write', 'see', 'number', 'way',
    'could', 'people', 'than', 'first', 'water', 'been', 'call', 'who', 'oil', 'its', 'now', 'find'
  ]);

  function tokenize(text) {
    return String(text || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length > 2 && !STOP_WORDS.has(w));
  }

  const Intelligence = {
    buildIndex(pagesTextItems) {
      // Group page items into semantic passages (~250-400 chars) with bounding boxes in PDF user coordinates
      const chunks = [];
      for (const pg of pagesTextItems) {
        const items = pg.items || [];
        let buffer = [];
        let charCount = 0;
        let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;

        const flush = () => {
          const text = buffer.join(' ').replace(/\s+/g, ' ').trim();
          if (text.length >= 15) {
            const tokens = tokenize(text);
            const tf = {};
            tokens.forEach(t => { tf[t] = (tf[t] || 0) + 1; });
            chunks.push({
              id: `p${pg.pageNumber}_c${chunks.length + 1}`,
              page: pg.pageNumber,
              text,
              tokens,
              tf,
              bbox: {
                x1: isFinite(x1) ? x1 : 50,
                y1: isFinite(y1) ? y1 : 50,
                x2: isFinite(x2) ? x2 : 540,
                y2: isFinite(y2) ? y2 : 750
              }
            });
          }
          buffer = [];
          charCount = 0;
          x1 = Infinity; y1 = Infinity; x2 = -Infinity; y2 = -Infinity;
        };

        for (const it of items) {
          const s = (it.str || '').trim();
          if (!s) continue;
          const tx = it.transform || [12, 0, 0, 12, 50, 700];
          const ix = tx[4] || 50;
          const iy = tx[5] || 700;
          const fh = Math.hypot(tx[2] || 0, tx[3] || 12) || 12;
          const iw = it.width || (s.length * fh * 0.5);

          x1 = Math.min(x1, ix);
          y1 = Math.min(y1, iy - fh * 0.25);
          x2 = Math.max(x2, ix + iw);
          y2 = Math.max(y2, iy + fh);

          buffer.push(s);
          charCount += s.length + 1;
          if (charCount >= 280 || /[.!?]$/.test(s) && charCount >= 140) {
            flush();
          }
        }
        if (buffer.length) flush();
      }

      // Compute IDF across chunks
      const df = {};
      let totalLen = 0;
      chunks.forEach(c => {
        totalLen += c.tokens.length;
        const unique = new Set(c.tokens);
        unique.forEach(t => { df[t] = (df[t] || 0) + 1; });
      });
      const avgLen = chunks.length ? totalLen / chunks.length : 1;

      return { chunks, df, avgLen, totalPages: pagesTextItems.length };
    },

    queryIndex(index, question, topK = 4) {
      if (!index || !index.chunks.length) {
        return { answer: 'No indexed text found in this document. Run On-Device OCR first if this is a scanned PDF.', citations: [] };
      }
      const qTokens = tokenize(question);
      const N = index.chunks.length;
      const k1 = 1.5, b = 0.75;

      const scored = index.chunks.map(chunk => {
        let score = 0;
        for (const qt of qTokens) {
          const tf = chunk.tf[qt] || 0;
          // Also boost partial prefix/substring matches
          let partialTf = tf;
          if (!partialTf) {
            for (const ct of chunk.tokens) {
              if (ct.includes(qt) || qt.includes(ct)) partialTf += 0.4;
            }
          }
          if (partialTf > 0) {
            const docFreq = index.df[qt] || 1;
            const idf = Math.log(1 + (N - docFreq + 0.5) / (docFreq + 0.5));
            const num = partialTf * (k1 + 1);
            const den = partialTf + k1 * (1 - b + b * (chunk.tokens.length / (index.avgLen || 1)));
            score += idf * (num / den);
          }
        }
        return { chunk, score };
      });

      scored.sort((a, b) => b.score - a.score);
      const top = scored.filter(s => s.score > 0).slice(0, topK);
      const selected = top.length ? top : scored.slice(0, Math.min(2, scored.length));

      const citations = selected.map((s, i) => ({
        ref: `[${i + 1}]`,
        page: s.chunk.page,
        bbox: s.chunk.bbox,
        text: s.chunk.text,
        score: Number(s.score.toFixed(3))
      }));

      const synthesized = citations
        .map(c => `${c.text} ${c.ref} (p.${c.page})`)
        .join('\n\n');

      return {
        answer: synthesized || 'No matching passages found.',
        citations
      };
    },

    generateExecutiveSummary(index) {
      if (!index || !index.chunks.length) {
        return { overview: 'Document has no extractable text layer.', keyTakeaways: [], glossary: [] };
      }
      // Score chunks by TF-IDF centrality + position weight (first/last chunks boost)
      const N = index.chunks.length;
      const termTotals = {};
      index.chunks.forEach(c => {
        c.tokens.forEach(t => { termTotals[t] = (termTotals[t] || 0) + 1; });
      });

      const rankedChunks = index.chunks.map((c, idx) => {
        let centrality = 0;
        c.tokens.forEach(t => {
          const idf = Math.log(1 + N / (index.df[t] || 1));
          centrality += (termTotals[t] || 1) * idf;
        });
        const norm = c.tokens.length ? centrality / Math.sqrt(c.tokens.length) : 0;
        const posBoost = idx === 0 ? 1.35 : (idx < 3 ? 1.15 : 1.0);
        return { chunk: c, score: norm * posBoost };
      }).sort((a, b) => b.score - a.score);

      const topTakeaways = rankedChunks.slice(0, 5).sort((a, b) => a.chunk.page - b.chunk.page).map(r => ({
        page: r.chunk.page,
        bbox: r.chunk.bbox,
        text: r.chunk.text
      }));

      // Glossary extraction: high-frequency technical/capitalized terms or key concepts
      const topTerms = Object.entries(termTotals)
        .filter(([term]) => term.length >= 4)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([term, count]) => {
          const firstChunk = index.chunks.find(c => c.tf[term]);
          return {
            term: term.charAt(0).toUpperCase() + term.slice(1),
            frequency: count,
            page: firstChunk ? firstChunk.page : 1,
            bbox: firstChunk ? firstChunk.bbox : null,
            context: firstChunk ? firstChunk.text.slice(0, 140) + (firstChunk.text.length > 140 ? '…' : '') : ''
          };
        });

      const overview = topTakeaways.length
        ? `Analyzed ${index.totalPages} page(s) and ${index.chunks.length} semantic passages. Key focus areas include ${topTerms.slice(0, 5).map(t => t.term).join(', ')}.`
        : 'Analyzed document structure.';

      return {
        overview,
        keyTakeaways: topTakeaways,
        glossary: topTerms
      };
    }
  };

  /* =========================================================================
     6. CROSS-DOCUMENT DIFF ENGINE (Version Comparison)
  ========================================================================= */
  const Diff = {
    compareDocuments(docAPages, docBPages) {
      // docAPages / docBPages: Array of { pageNumber, text }
      const maxPages = Math.max(docAPages.length, docBPages.length);
      const pageDiffs = [];
      let totalAdded = 0, totalRemoved = 0, totalModified = 0;

      for (let i = 0; i < maxPages; i++) {
        const textA = (docAPages[i] && docAPages[i].text ? docAPages[i].text : '').trim();
        const textB = (docBPages[i] && docBPages[i].text ? docBPages[i].text : '').trim();

        const linesA = textA ? textA.split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean) : [];
        const linesB = textB ? textB.split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean) : [];

        const setA = new Set(linesA);
        const setB = new Set(linesB);

        const removed = linesA.filter(l => !setB.has(l));
        const added = linesB.filter(l => !setA.has(l));
        const unchanged = linesA.filter(l => setB.has(l));

        let status = 'identical';
        if (!textA && textB) { status = 'added-page'; totalAdded += added.length || 1; }
        else if (textA && !textB) { status = 'removed-page'; totalRemoved += removed.length || 1; }
        else if (added.length || removed.length) {
          status = 'modified';
          totalAdded += added.length;
          totalRemoved += removed.length;
          totalModified++;
        }

        pageDiffs.push({
          page: i + 1,
          status,
          added,
          removed,
          unchangedCount: unchanged.length
        });
      }

      return {
        summary: {
          pagesCompared: maxPages,
          modifiedPages: totalModified,
          addedPassages: totalAdded,
          removedPassages: totalRemoved
        },
        pages: pageDiffs
      };
    }
  };

  /* =========================================================================
     7. STUDY, FLASHCARDS (SM-2), CITATIONS & OBSIDIAN MARKDOWN
  ========================================================================= */
  const Study = {
    generateFlashcards(doc, pagesTextMap = {}) {
      // Creates flashcards from highlights, sticky notes, callouts, and key passages
      const cards = [];
      const annots = (doc && doc.annotations) || [];
      for (const a of annots) {
        let content = (a.text || a.extractedText || '').trim();
        if (!content && pagesTextMap[a.page]) {
          content = pagesTextMap[a.page].slice(0, 180);
        }
        if (!content) continue;

        let front = `Page ${a.page} (${a.type.toUpperCase()}): What key concept is highlighted here?`;
        let back = content;

        if (content.includes(':')) {
          const parts = content.split(':');
          front = `Define / Explain: ${parts[0].trim()} (p.${a.page})`;
          back = parts.slice(1).join(':').trim() || content;
        } else if (content.length > 45) {
          const words = content.split(/\s+/);
          const mid = Math.floor(words.length / 2);
          const clozeWord = words.find(w => w.length >= 6) || words[mid];
          front = `Cloze (p.${a.page}): "${content.replace(clozeWord, '______')}"`;
          back = `${clozeWord} — Full passage: ${content}`;
        }

        cards.push({
          id: `fc_${a.id || cards.length + 1}`,
          page: a.page,
          front,
          back,
          interval: 1,
          repetition: 0,
          efactor: 2.5,
          dueDate: new Date().toISOString().slice(0, 10)
        });
      }
      return cards;
    },

    reviewFlashcardSM2(card, quality) {
      // SM-2 algorithm: quality 0..5
      const q = Math.max(0, Math.min(5, quality));
      let { repetition = 0, interval = 1, efactor = 2.5 } = card;
      if (q >= 3) {
        if (repetition === 0) interval = 1;
        else if (repetition === 1) interval = 6;
        else interval = Math.round(interval * efactor);
        repetition += 1;
      } else {
        repetition = 0;
        interval = 1;
      }
      efactor = Math.max(1.3, efactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02)));
      const nextDue = new Date(Date.now() + interval * 86400000).toISOString().slice(0, 10);
      return { ...card, repetition, interval, efactor: Number(efactor.toFixed(2)), dueDate: nextDue };
    },

    formatCitations(meta) {
      const title = (meta && meta.title) || (meta && meta.fileName ? meta.fileName.replace(/\.pdf$/i, '') : 'Untitled Document');
      const author = (meta && meta.author) || 'Unknown Author';
      const year = (meta && meta.year) || new Date().getFullYear();
      const publisher = (meta && meta.publisher) || 'VP Reader Local Library';
      const parts = author.trim().split(/\s+/);
      const surname = parts[parts.length - 1] || parts[0] || 'doc';
      const slug = surname.toLowerCase().replace(/[^a-z0-9]/g, '') + year;

      return {
        bibtex: `@misc{${slug},\n  title = {${title}},\n  author = {${author}},\n  year = {${year}},\n  note = {${publisher}}\n}`,
        apa: `${author}. (${year}). *${title}*. ${publisher}.`,
        mla: `${author}. *${title}*. ${publisher}, ${year}.`,
        chicago: `${author}. *${title}*. ${publisher}, ${year}.`
      };
    },

    exportObsidianMarkdown(doc, meta = {}, summary = null) {
      const title = meta.title || (doc.fileName || 'Document').replace(/\.pdf$/i, '');
      const slug = title.replace(/[^a-zA-Z0-9_-]/g, '_');
      const lines = [
        '---',
        `title: "${title.replace(/"/g, '\\"')}"`,
        `source: "[[${doc.fileName || 'document.pdf'}]]"`,
        `author: "${(meta.author || 'Unknown').replace(/"/g, '\\"')}"`,
        `exported_at: "${new Date().toISOString()}"`,
        'tags: [vp-reader, pdf-notes, research]',
        '---',
        '',
        `# ${title}`,
        ''
      ];

      if (summary && summary.overview) {
        lines.push('## Executive Summary');
        lines.push(summary.overview);
        lines.push('');
        if (Array.isArray(summary.keyTakeaways) && summary.keyTakeaways.length) {
          lines.push('### Key Takeaways');
          summary.keyTakeaways.forEach(k => {
            lines.push(`- ${k.text} ([[${doc.fileName}#page=${k.page}|p.${k.page}]])`);
          });
          lines.push('');
        }
      }

      lines.push('## Annotations & Highlights');
      const annots = (doc && doc.annotations) || [];
      if (!annots.length) {
        lines.push('_No annotations recorded._');
      } else {
        for (const a of annots) {
          const statusBadge = a.status ? ` \`[${a.status}]\`` : '';
          const txt = a.text || a.extractedText || `${a.type} annotation`;
          lines.push(`- **${a.type.toUpperCase()}** ([[${doc.fileName}#page=${a.page}|Page ${a.page}]] ^${slug}-p${a.page}-${a.id || 0})${statusBadge}: ${txt}`);
          if (Array.isArray(a.replies) && a.replies.length) {
            for (const r of a.replies) {
              lines.push(`  - 💬 *${r.author || 'Reviewer'}*: ${r.text}`);
            }
          }
        }
      }
      return lines.join('\n');
    }
  };

  /* =========================================================================
     8. CRDT COLLABORATIVE STATE & WEBHOOK WORKFLOW ADAPTER
  ========================================================================= */
  const Collab = {
    mergeAnnotationSets(localAnnots, remoteAnnots, tombstones = []) {
      // LWW-Element-Set CRDT merge by annotation id and updatedAt timestamp
      const dead = new Set(tombstones);
      const byId = new Map();

      for (const a of (localAnnots || [])) {
        if (dead.has(a.id)) continue;
        byId.set(a.id, { ...a, updatedAt: a.updatedAt || 1 });
      }
      for (const r of (remoteAnnots || [])) {
        if (dead.has(r.id)) continue;
        const existing = byId.get(r.id);
        if (!existing || (r.updatedAt || 2) >= (existing.updatedAt || 1)) {
          // Merge replies without losing local ones
          const mergedReplies = [];
          const seenR = new Set();
          for (const rep of [...(existing && existing.replies || []), ...(r.replies || [])]) {
            const key = `${rep.author || ''}:${rep.createdAt || ''}:${rep.text || ''}`;
            if (!seenR.has(key)) { seenR.add(key); mergedReplies.push(rep); }
          }
          byId.set(r.id, { ...r, replies: mergedReplies, updatedAt: Math.max(r.updatedAt || 2, existing ? existing.updatedAt || 1 : 0) });
        }
      }
      return Array.from(byId.values()).sort((a, b) => (a.page - b.page) || ((a.id || 0) - (b.id || 0)));
    },

    extractMentions(text) {
      const matches = String(text || '').match(/@([a-zA-Z0-9_.-]+)/g) || [];
      return Array.from(new Set(matches.map(m => m.slice(1))));
    },

    encodeShareSnapshot(doc) {
      const payload = {
        v: 2,
        file: doc.fileName,
        fp: doc.fingerprint,
        reviewStatus: doc.reviewStatus || 'In Review',
        annotations: (doc.annotations || []).map(({ _img, ...rest }) => rest),
        tombstones: doc.tombstones || []
      };
      const json = JSON.stringify(payload);
      if (typeof Buffer !== 'undefined') return Buffer.from(json, 'utf8').toString('base64');
      return btoa(unescape(encodeURIComponent(json)));
    },

    decodeShareSnapshot(b64) {
      try {
        let json;
        if (typeof Buffer !== 'undefined') json = Buffer.from(b64, 'base64').toString('utf8');
        else json = decodeURIComponent(escape(atob(b64)));
        return JSON.parse(json);
      } catch (_) {
        return null;
      }
    }
  };

  /* =========================================================================
     9. DOCUMENT ASSEMBLY UTILITIES (Bates Numbering, Page Ranges, Stamps)
  ========================================================================= */
  const Assembly = {
    parsePageRange(str, max) {
      if (!str || /all/i.test(String(str).trim())) {
        return Array.from({ length: max }, (_, i) => i + 1);
      }
      const out = new Set();
      String(str).split(',').forEach(part => {
        const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
        if (!m) return;
        const a = +m[1], b = m[2] ? +m[2] : a;
        const lo = Math.min(a, b), hi = Math.max(a, b);
        for (let i = lo; i <= hi; i++) {
          if (i >= 1 && i <= max) out.add(i);
        }
      });
      return [...out].sort((a, b) => a - b);
    },

    formatBatesNumber(index0, config = {}) {
      const prefix = config.prefix != null ? config.prefix : 'VP-';
      const suffix = config.suffix != null ? config.suffix : '';
      const start = parseInt(config.start != null ? config.start : 1, 10) || 1;
      const digits = parseInt(config.digits != null ? config.digits : 6, 10) || 6;
      const numStr = String(start + index0).padStart(digits, '0');
      return `${prefix}${numStr}${suffix}`;
    },

    formatDynamicStamp(label, author = 'Reviewer') {
      const dateStr = new Date().toISOString().slice(0, 16).replace('T', ' ');
      return {
        title: String(label || 'APPROVED').toUpperCase(),
        subtitle: `By ${author} · ${dateStr}`
      };
    },

    /**
     * Computes CropBox-aware and Rotation-aware (0, 90, 180, 270) coordinates
     * and text rotation angle for Bates numbering, page numbers, and headers/footers.
     */
    computeStampPlacement(pageOrInfo, textWidth, fontSize = 10, position = 'bottom-right', margin = 24) {
      let crop = null;
      let rawRot = 0;
      if (pageOrInfo && typeof pageOrInfo.getCropBox === 'function') {
        crop = pageOrInfo.getCropBox();
        rawRot = (pageOrInfo.getRotation && pageOrInfo.getRotation().angle) || 0;
      } else if (pageOrInfo && pageOrInfo.cropBox) {
        crop = pageOrInfo.cropBox;
        rawRot = pageOrInfo.rotation || 0;
      } else {
        const w = (pageOrInfo && pageOrInfo.width) || 612;
        const h = (pageOrInfo && pageOrInfo.height) || 792;
        crop = { x: 0, y: 0, width: w, height: h };
        rawRot = (pageOrInfo && pageOrInfo.rotation) || 0;
      }

      const angle = ((rawRot % 360) + 360) % 360;
      const isSwapped = angle === 90 || angle === 270;
      const visW = isSwapped ? crop.height : crop.width;
      const visH = isSwapped ? crop.width : crop.height;

      const pos = String(position || 'bottom-right').toLowerCase();
      let vx = margin;
      if (pos.includes('right')) vx = Math.max(margin, visW - textWidth - margin);
      else if (pos.includes('center')) vx = Math.max(margin, (visW - textWidth) / 2);

      const vy = pos.includes('top') ? Math.max(margin, visH - margin - fontSize) : margin;

      let rx = vx, ry = vy;
      if (angle === 90) {
        rx = crop.width - vy;
        ry = vx;
      } else if (angle === 180) {
        rx = crop.width - vx;
        ry = crop.height - vy;
      } else if (angle === 270) {
        rx = vy;
        ry = crop.height - vx;
      }

      return {
        x: Number((crop.x + rx).toFixed(2)),
        y: Number((crop.y + ry).toFixed(2)),
        rotateDegrees: angle,
        cropBox: crop
      };
    }
  };

  return {
    Storage: new StorageEngine(),
    StorageEngine,
    XFDF,
    Measure,
    Search,
    Intelligence,
    Diff,
    Study,
    Collab,
    Assembly,
    annotBounds
  };
});
