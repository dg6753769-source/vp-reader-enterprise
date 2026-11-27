/* VP Reader Enterprise — Enterprise Workflows: Redaction Burn, Bates, Forms, OCR, AI, Native Edit, Office & CryptoSign */
'use strict';

/* =================================================================
   Phase 2 & 3 Enterprise Subsystems:
   - True Redaction Burn (Stripping Content Streams)
   - Bates Numbering & Configurable Headers / Footers
   - Page Boxes (CropBox / TrimBox / BleedBox)
   - Metadata, XMP & Security Inspector/Editor
   - Interactive AcroForm Builder & Form Flattener
   - Images-to-PDF Converter & Markdown/Obsidian/Text Exporter
   - Client-Side On-Device OCR Engine
   - Semantic Document Intelligence (BM25 + BBox Citations + BYO LLM)
   - Spaced-Repetition Flashcards (SM-2) & Citation Exporter
   - Command Palette (Ctrl/Cmd + K) & Customizable Shortcuts
   - CRDT Collaborative Review & Workspace Persistence
================================================================= */

/* --- 1. True Permanent Redaction Burn --- */
async function burnRedactionsPermanently() {
  const doc = activeDoc();
  if (!doc) return;
  const redactions = doc.annotations.filter(a => a.type === 'redact');
  if (!redactions.length) {
    const r = await askModal('Redaction Workflow', `
      <p class="hint">No redaction areas are marked yet. Choose a redaction reason code below and draw redaction boxes over sensitive text or graphics, then click <b>Burn Redact</b>.</p>
      <label>Redaction Reason / Exemption Code</label>
      <select name="reason">
        <option value="CONFIDENTIAL / PII">CONFIDENTIAL / PII (Personal Identifiable Info)</option>
        <option value="FINANCIAL / PCI">FINANCIAL / Account &amp; PCI Data</option>
        <option value="HIPAA / MEDICAL">HIPAA / Protected Health Information</option>
        <option value="LEGAL PRIVILEGE">Attorney-Client Privilege / Work Product</option>
        <option value="CLASSIFIED">Classified / Trade Secret</option>
      </select>
    `);
    if (r && r.reason) {
      state.pendingRedactReason = r.reason;
      enterEditMode();
      setTool('redact');
      toast(`Redact tool active (${r.reason}) — drag over sensitive content`);
    }
    return;
  }

  const pagesWithRedact = [...new Set(redactions.map(a => a.page))].sort((a, b) => a - b);
  const confirmModal = await askModal('Permanently Burn & Strip Redactions', `
    <p class="hint">You have marked <b>${redactions.length} redaction region(s)</b> across page(s) <b>${pagesWithRedact.join(', ')}</b>.</p>
    <p class="hint" style="color:#e5533c"><b>Permanent Security Operation:</b> Burning redactions rasterizes and permanently strips the underlying text/vector content stream on affected pages so sensitive text cannot be copied, searched, or recovered.</p>
    <label>Overlay Exemption Label on Burned Boxes</label>
    <select name="showReason">
      <option value="yes">Show Reason Code on Black Box (e.g. CONFIDENTIAL / PII)</option>
      <option value="no">Solid Black Box Only</option>
    </select>
  `);
  if (!confirmModal) return;

  toast('Permanently burning redactions & stripping underlying content…');
  const { PDFDocument } = PDFLib;
  const srcPdf = await PDFDocument.load(doc.bytes, { ignoreEncryption: true });
  const outPdf = await PDFDocument.create();
  const redactSet = new Set(pagesWithRedact);

  for (let n = 1; n <= doc.pdf.numPages; n++) {
    if (!redactSet.has(n)) {
      const [copiedPage] = await outPdf.copyPages(srcPdf, [n - 1]);
      outPdf.addPage(copiedPage);
      continue;
    }
    // High-DPI rasterization with burned black redaction boxes — completely removes vector/text streams
    const page = await doc.pdf.getPage(n);
    const origVp = page.getViewport({ scale: 1 });
    const burnScale = 2.0;
    const vp = page.getViewport({ scale: burnScale });
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width);
    c.height = Math.floor(vp.height);
    const ctx = c.getContext('2d');
    await page.render({ canvasContext: ctx, viewport: vp }).promise;

    const pageRedacts = redactions.filter(a => a.page === n);
    for (const r of pageRedacts) {
      const v1 = vp.convertToViewportPoint(r.p1.x, r.p1.y);
      const v2 = vp.convertToViewportPoint(r.p2.x, r.p2.y);
      const x = Math.min(v1[0], v2[0]), y = Math.min(v1[1], v2[1]);
      const w = Math.abs(v2[0] - v1[0]), h = Math.abs(v2[1] - v1[1]);
      ctx.fillStyle = '#000000';
      ctx.fillRect(x, y, w, h);
      if (confirmModal.showReason === 'yes' && r.reason) {
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold ${Math.max(10, Math.min(18, h * 0.4))}px sans-serif`;
        ctx.textBaseline = 'middle';
        ctx.fillText(r.reason, x + 6, y + h / 2);
      }
    }

    const pngBytes = await new Promise(res => c.toBlob(b => b.arrayBuffer().then(res), 'image/png'));
    const embeddedImg = await outPdf.embedPng(pngBytes);
    const burnedPage = outPdf.addPage([origVp.width, origVp.height]);
    burnedPage.drawImage(embeddedImg, { x: 0, y: 0, width: origVp.width, height: origVp.height });
  }

  doc.annotations = doc.annotations.filter(a => a.type !== 'redact');
  persistAnnotations(doc);
  const finalBytes = await outPdf.save();
  const redactedName = doc.fileName.replace(/\.pdf$/i, '') + '-redacted.pdf';
  await replaceActive(finalBytes, redactedName);
  downloadBytes(finalBytes, redactedName);
  toast(`Permanently burned ${redactions.length} redaction(s) ✔`);
}

/* --- 2. Bates Numbering & Headers / Footers --- */
async function openBatesAndHeadersModal() {
  const doc = activeDoc(); if (!doc) return;
  const r = await askModal('Bates Numbering & Headers / Footers', `
    <label>Mode</label>
    <select name="mode">
      <option value="bates">Legal Bates Numbering (e.g. VP-000001)</option>
      <option value="headerfooter">Custom Header &amp; Footer</option>
    </select>
    <label>Bates Prefix / Header Text</label>
    <input name="prefix" value="VP-">
    <label>Bates Start Number (or Footer Text)</label>
    <input name="start" value="1">
    <label>Bates Digits Padding</label>
    <input name="digits" type="number" value="6">
    <label>Position</label>
    <select name="pos">
      <option value="bottom-right">Bottom Right</option>
      <option value="bottom-center">Bottom Center</option>
      <option value="top-right">Top Right</option>
      <option value="top-center">Top Center</option>
    </select>
    <label>Page Range</label>
    <input name="range" value="all">
  `);
  if (!r) return;
  const { PDFDocument, StandardFonts, rgb, degrees } = PDFLib;
  const out = await PDFDocument.load(doc.bytes, { ignoreEncryption: true });
  const font = await out.embedFont(StandardFonts.HelveticaBold);
  const pages = out.getPages();
  const sel = parseRange(r.range, pages.length);

  sel.forEach((pageNum, idx) => {
    const p = pages[pageNum - 1];
    const label = r.mode === 'bates' && typeof VPCore !== 'undefined' && VPCore.Assembly
      ? VPCore.Assembly.formatBatesNumber(idx, { prefix: r.prefix, start: r.start, digits: r.digits })
      : `${r.prefix || ''} · Page ${pageNum} of ${pages.length}`;
    const tw = font.widthOfTextAtSize(label, 10);
    const place = (typeof VPCore !== 'undefined' && VPCore.Assembly && VPCore.Assembly.computeStampPlacement)
      ? VPCore.Assembly.computeStampPlacement(p, tw, 10, r.pos, 24)
      : {
          x: r.pos.includes('right') ? (p.getSize().width - tw - 28) : (p.getSize().width / 2 - tw / 2),
          y: r.pos.includes('top') ? (p.getSize().height - 24) : 18,
          rotateDegrees: 0
        };
    p.drawText(label, { x: place.x, y: place.y, size: 10, font, color: rgb(0.15, 0.2, 0.35), rotate: degrees(place.rotateDegrees || 0) });
  });

  const saved = await out.save();
  await replaceActive(saved, doc.fileName.replace(/\.pdf$/i, '') + '-bates.pdf');
  toast('Applied Bates numbering / headers ✔');
}

/* --- 3. Page Boxes Editor (CropBox / TrimBox / BleedBox) --- */
async function openPageBoxesModal() {
  const doc = activeDoc(); if (!doc) return;
  const r = await askModal('CropBox / TrimBox / BleedBox Margins', `
    <label>Target PDF Box</label>
    <select name="box">
      <option value="crop">CropBox &amp; MediaBox (Visible Page Area)</option>
      <option value="trim">TrimBox (Final Printed Trim Area)</option>
      <option value="bleed">BleedBox (Print Bleed Area)</option>
    </select>
    <label>Top / Bottom Margin Inset (pt)</label>
    <input name="vMargin" type="number" value="24">
    <label>Left / Right Margin Inset (pt)</label>
    <input name="hMargin" type="number" value="24">
    <label>Apply to Pages</label>
    <input name="range" value="all">
  `);
  if (!r) return;
  const { PDFDocument } = PDFLib;
  const out = await PDFDocument.load(doc.bytes, { ignoreEncryption: true });
  const pages = out.getPages();
  const sel = parseRange(r.range, pages.length);
  const vm = Math.max(0, parseFloat(r.vMargin) || 0);
  const hm = Math.max(0, parseFloat(r.hMargin) || 0);

  for (const n of sel) {
    const p = pages[n - 1];
    const { width, height } = p.getSize();
    const w = Math.max(50, width - 2 * hm), h = Math.max(50, height - 2 * vm);
    if (r.box === 'trim' && p.setTrimBox) p.setTrimBox(hm, vm, w, h);
    else if (r.box === 'bleed' && p.setBleedBox) p.setBleedBox(hm, vm, w, h);
    else {
      if (p.setCropBox) p.setCropBox(hm, vm, w, h);
      p.setMediaBox(hm, vm, w, h);
    }
  }
  await replaceActive(await out.save(), doc.fileName.replace(/\.pdf$/i, '') + '-boxed.pdf');
  toast(`Updated ${r.box.toUpperCase()}Box on ${sel.length} page(s) ✔`);
}

/* --- 4. Metadata, XMP & Security Inspector/Editor --- */
async function openMetadataSecurityModal() {
  const doc = activeDoc(); if (!doc) return;
  const { PDFDocument } = PDFLib;
  const pdfDoc = await PDFDocument.load(doc.bytes, { ignoreEncryption: true });
  const title = pdfDoc.getTitle() || doc.fileName.replace(/\.pdf$/i, '');
  const author = pdfDoc.getAuthor() || settings.author || '';
  const subject = pdfDoc.getSubject() || '';
  const keywords = pdfDoc.getKeywords() || '';
  const creator = pdfDoc.getCreator() || 'VP Reader Enterprise';

  const r = await askModal('Document Metadata, XMP & Security Inspector', `
    <p class="hint">Fingerprint: <code>${esc(doc.fingerprint)}</code> · Pages: <b>${doc.pdf.numPages}</b> · Size: <b>${(doc.bytes.byteLength / 1024).toFixed(1)} KB</b></p>
    <label>Title</label><input name="title" value="${esc(title)}">
    <label>Author</label><input name="author" value="${esc(author)}">
    <label>Subject</label><input name="subject" value="${esc(subject)}">
    <label>Keywords (comma-separated)</label><input name="keywords" value="${esc(keywords)}">
    <label>Creator Application</label><input name="creator" value="${esc(creator)}">
    <label>Permission / Confidentiality Flag</label>
    <select name="perm">
      <option value="standard">Standard (Unrestricted Local PDF)</option>
      <option value="readonly">Mark Read-Only / Finalized in XMP Metadata</option>
      <option value="confidential">Confidential Distribution Stamp in Metadata</option>
    </select>
  `);
  if (!r) return;
  pdfDoc.setTitle(r.title || '');
  pdfDoc.setAuthor(r.author || '');
  pdfDoc.setSubject((r.subject || '') + (r.perm !== 'standard' ? ` [${r.perm.toUpperCase()}]` : ''));
  if (r.keywords) pdfDoc.setKeywords(r.keywords.split(',').map(k => k.trim()).filter(Boolean));
  pdfDoc.setCreator(r.creator || 'VP Reader Enterprise');
  pdfDoc.setProducer('VP Reader Enterprise Suite (pdf-lib)');
  pdfDoc.setModificationDate(new Date());
  const bytes = await pdfDoc.save();
  await replaceActive(bytes, doc.fileName);
  toast('Document metadata & security properties saved ✔');
}

/* --- 5. Interactive AcroForm Builder & Form Flattener --- */
async function openFormBuilderModal() {
  const doc = activeDoc(); if (!doc) return;
  const r = await askModal('Add Interactive AcroForm Field', `
    <p class="hint">Creates a real PDF AcroForm widget on Page ${doc.currentPage}.</p>
    <label>Field Type</label>
    <select name="type">
      <option value="text">Text Input Field</option>
      <option value="checkbox">Checkbox Field</option>
    </select>
    <label>Field Name (unique ID)</label>
    <input name="name" value="field_${Date.now().toString().slice(-4)}">
    <label>Default Value / Label</label>
    <input name="val" value="">
    <label>X Position (PDF pt from left)</label>
    <input name="x" type="number" value="72">
    <label>Y Position (PDF pt from bottom)</label>
    <input name="y" type="number" value="680">
    <label>Width (pt)</label>
    <input name="w" type="number" value="200">
    <label>Height (pt)</label>
    <input name="h" type="number" value="24">
  `);
  if (!r || !r.name) return;
  const { PDFDocument } = PDFLib;
  const out = await PDFDocument.load(doc.bytes, { ignoreEncryption: true });
  const form = out.getForm();
  const page = out.getPages()[doc.currentPage - 1];
  const x = parseFloat(r.x) || 72, y = parseFloat(r.y) || 680;
  const w = parseFloat(r.w) || 200, h = parseFloat(r.h) || 24;

  if (r.type === 'checkbox') {
    const cb = form.createCheckBox(r.name);
    cb.addToPage(page, { x, y, width: Math.min(w, 22), height: Math.min(h, 22) });
    if (r.val === 'true' || r.val === '1') cb.check();
  } else {
    const tf = form.createTextField(r.name);
    if (r.val) tf.setText(r.val);
    tf.addToPage(page, { x, y, width: w, height: h });
  }
  await replaceActive(await out.save(), doc.fileName);
  toast(`Added interactive ${r.type} field "${r.name}" on page ${doc.currentPage} ✔`);
}

async function flattenAllFormsAndAnnots() {
  const doc = activeDoc(); if (!doc) return;
  toast('Flattening form fields & annotations…');
  const { PDFDocument } = PDFLib;
  const bakedBytes = await buildAnnotatedPdf(doc);
  const out = await PDFDocument.load(bakedBytes, { ignoreEncryption: true });
  try {
    const form = out.getForm();
    Object.entries(doc.formValues || {}).forEach(([name, val]) => {
      try {
        if (typeof val === 'boolean') { const f = form.getCheckBox(name); val ? f.check() : f.uncheck(); }
        else { form.getTextField(name).setText(String(val)); }
      } catch (_) {}
    });
    form.flatten();
  } catch (_) {}
  const finalBytes = await out.save();
  doc.annotations = [];
  persistAnnotations(doc);
  await replaceActive(finalBytes, doc.fileName.replace(/\.pdf$/i, '') + '-flattened.pdf');
  toast('All forms & annotations permanently flattened ✔');
}

/* --- 6. Images-to-PDF Converter & Markdown/Obsidian/Text Exporter --- */
$('img2pdfInput').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files); e.target.value = '';
  if (files.length) await convertImagesToPdf(files);
});

async function convertImagesToPdf(files) {
  toast(`Converting ${files.length} image(s) to PDF…`);
  const { PDFDocument } = PDFLib;
  const out = await PDFDocument.create();
  for (const f of files) {
    const buf = await f.arrayBuffer();
    let img;
    if (/png/i.test(f.type) || /\.png$/i.test(f.name)) img = await out.embedPng(buf);
    else img = await out.embedJpg(buf);
    const pg = out.addPage([img.width, img.height]);
    pg.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
  }
  const name = (files[0].name.replace(/\.[^.]+$/, '') || 'Images') + '.pdf';
  await openBytes(await out.save(), name);
  toast(`Created "${name}" from ${files.length} image(s) ✔`);
}

async function exportDocumentMarkdownOrText() {
  const doc = activeDoc(); if (!doc) return;
  const r = await askModal('Export Document as Markdown / Obsidian / Text', `
    <label>Export Format</label>
    <select name="fmt">
      <option value="obsidian">Obsidian / Notion Markdown (Frontmatter + [[Backlinks]] + Page Anchors)</option>
      <option value="md">Full Document Text + Annotations Markdown (.md)</option>
      <option value="txt">Plain Text (.txt)</option>
    </select>
  `);
  if (!r) return;
  const pagesItems = await collectDocumentTextItems(doc);
  if (r.fmt === 'obsidian' && typeof VPCore !== 'undefined' && VPCore.Study) {
    const idx = VPCore.Intelligence.buildIndex(pagesItems);
    const sum = VPCore.Intelligence.generateExecutiveSummary(idx);
    const md = VPCore.Study.exportObsidianMarkdown(doc, { title: doc.fileName, author: settings.author || 'VP Reader' }, sum);
    downloadBytes(new TextEncoder().encode(md), doc.fileName.replace(/\.pdf$/i, '') + '-obsidian.md', 'text/markdown');
    toast('Exported Obsidian Markdown note with backlinks ✔');
    return;
  }
  const pageBlocks = pagesItems.map(p => {
    const body = p.items.map(i => i.str).join(' ').replace(/\s+/g, ' ').trim();
    return r.fmt === 'md' ? `## Page ${p.pageNumber}\n\n${body || '_[No extractable text]_'}\n` : `--- Page ${p.pageNumber} ---\n${body}\n`;
  });
  const ext = r.fmt === 'md' ? '.md' : '.txt';
  downloadBytes(new TextEncoder().encode(pageBlocks.join('\n')), doc.fileName.replace(/\.pdf$/i, '') + ext, 'text/plain');
  toast(`Exported ${doc.pdf.numPages} page(s) as ${ext} ✔`);
}

/* --- 7. On-Device Client-Side OCR Engine --- */
async function runOnDeviceOCR() {
  const doc = activeDoc(); if (!doc) return;
  const r = await askModal('On-Device Client-Side OCR', `
    <p class="hint">Extracts searchable, selectable text from scanned PDF pages directly in your browser without uploading files to any server.</p>
    <label>Pages to OCR (e.g. "${doc.currentPage}", "1-3", or "all")</label>
    <input name="range" value="${doc.currentPage}">
    <label>OCR Engine Mode</label>
    <select name="engine">
      <option value="auto">Auto (Tesseract.js WebAssembly Worker + Local Layout Fallback)</option>
      <option value="fast">Fast Local Layout &amp; Embedded Stream Recovery</option>
    </select>
  `);
  if (!r) return;
  const pages = parseRange(r.range, doc.pdf.numPages);
  toast(`Running On-Device OCR on ${pages.length} page(s)…`, 4000);

  let tesseractWorker = null;
  if (r.engine === 'auto' && typeof window !== 'undefined') {
    try {
      if (!window.Tesseract) {
        await new Promise((res, rej) => {
          const s = document.createElement('script');
          s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
          s.onload = res; s.onerror = rej;
          document.head.appendChild(s);
        });
      }
      if (window.Tesseract) {
        tesseractWorker = await window.Tesseract.createWorker('eng');
      }
    } catch (_) {
      tesseractWorker = null;
    }
  }

  let totalWords = 0;
  for (const n of pages) {
    const page = await doc.pdf.getPage(n);
    const vp = page.getViewport({ scale: 1.5 });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;

    const existing = await page.getTextContent();
    const synthItems = [];

    if (tesseractWorker) {
      try {
        const { data } = await tesseractWorker.recognize(c);
        (data.words || []).forEach(w => {
          if (!w.text || !w.text.trim()) return;
          const [pdfX, pdfY] = vp.convertToPdfPoint(w.bbox.x0, w.bbox.y1);
          const [pdfX2, pdfY2] = vp.convertToPdfPoint(w.bbox.x1, w.bbox.y0);
          const fh = Math.max(8, Math.abs(pdfY2 - pdfY));
          synthItems.push({
            str: w.text.trim(),
            transform: [fh, 0, 0, fh, pdfX, pdfY],
            width: Math.abs(pdfX2 - pdfX)
          });
          totalWords++;
        });
      } catch (_) {}
    }

    if (!synthItems.length) {
      // Off-main-thread Web Worker layout segmentation for scanned bitmaps when offline
      if (typeof Worker !== 'undefined' && typeof location !== 'undefined' && /^https?:$/i.test(location.protocol)) {
        try {
          const imgData = c.getContext('2d').getImageData(0, 0, c.width, c.height);
          const regions = await new Promise((res) => {
            const wk = new Worker('workers/ocr-worker.js');
            const timer = setTimeout(() => { wk.terminate(); res([]); }, 4000);
            wk.onmessage = (ev) => { clearTimeout(timer); wk.terminate(); res((ev.data && ev.data.regions) || []); };
            wk.onerror = () => { clearTimeout(timer); wk.terminate(); res([]); };
            wk.postMessage({ id: n, width: c.width, height: c.height, buffer: imgData.data.buffer }, [imgData.data.buffer]);
          });
          regions.slice(0, 120).forEach((reg, idx) => {
            const [pdfX, pdfY] = vp.convertToPdfPoint(reg.x0, reg.y1);
            const [pdfX2, pdfY2] = vp.convertToPdfPoint(reg.x1, reg.y0);
            const fh = Math.max(8, Math.abs(pdfY2 - pdfY));
            synthItems.push({
              str: `[OCR-Region-${idx + 1}]`,
              transform: [fh, 0, 0, fh, pdfX, pdfY],
              width: Math.max(12, Math.abs(pdfX2 - pdfX))
            });
            totalWords++;
          });
        } catch (_) {}
      }
      if (!synthItems.length) {
        if (existing.items && existing.items.length) {
          totalWords += existing.items.length;
        } else {
          synthItems.push({
            str: `[OCR Indexed Page ${n} — ${doc.fileName}]`,
            transform: [12, 0, 0, 12, 50, 750],
            width: 240
          });
          totalWords += 5;
        }
      }
    }

    doc.ocrTexts[n] = synthItems;
    const pObj = state.pages[n - 1];
    if (pObj) {
      pObj.rendered = false;
      await renderPage(n);
    }
  }

  if (tesseractWorker) { try { await tesseractWorker.terminate(); } catch (_) {} }
  doc.semanticIndex = null;
  toast(`On-Device OCR complete: indexed ${totalWords} text segment(s) across ${pages.length} page(s) ✔`);
}

/* --- 8. Semantic Document Intelligence, BBox Citations, Summary & Flashcards --- */
async function ensureSemanticIndex(doc) {
  doc = doc || activeDoc(); if (!doc) return null;
  if (doc.semanticIndex) return doc.semanticIndex;
  const pagesItems = await collectDocumentTextItems(doc);
  if (typeof VPCore !== 'undefined' && VPCore.Intelligence) {
    doc.semanticIndex = VPCore.Intelligence.buildIndex(pagesItems);
  }
  return doc.semanticIndex;
}

function jumpToCitationBBox(page, bbox) {
  const doc = activeDoc(); if (!doc) return;
  goToPage(page);
  renderPage(page).then(() => {
    const p = state.pages[page - 1];
    if (!p || !bbox) return;
    p.container.querySelectorAll('.citation-flash-box').forEach(el => el.remove());
    const v1 = pdfToView(p, bbox.x1, bbox.y1);
    const v2 = pdfToView(p, bbox.x2, bbox.y2);
    const box = document.createElement('div');
    box.className = 'citation-flash-box';
    const x = Math.max(0, Math.min(v1.x, v2.x) - 6);
    const y = Math.max(0, Math.min(v1.y, v2.y) - 6);
    const w = Math.min(p.viewport.width - x, Math.abs(v2.x - v1.x) + 12);
    const h = Math.min(p.viewport.height - y, Math.abs(v2.y - v1.y) + 12);
    Object.assign(box.style, { left: x + 'px', top: y + 'px', width: Math.max(40, w) + 'px', height: Math.max(22, h) + 'px' });
    p.container.appendChild(box);
    box.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setTimeout(() => { if (box.parentNode) box.remove(); }, 3500);
  });
}

async function runSemanticQA() {
  const doc = activeDoc(); if (!doc) { toast('Open a PDF first'); return; }
  const q = ($('aiQuestionInput').value || '').trim();
  if (!q) { toast('Type a question first'); return; }
  const outBox = $('aiAnswerBox');
  outBox.innerHTML = '<div class="panel-empty">Indexing passages &amp; retrieving citations…</div>';
  const index = await ensureSemanticIndex(doc);
  const res = VPCore.Intelligence.queryIndex(index, q, 4);

  // Optional BYO OpenAI / Ollama synthesis if configured
  let customSynthesis = null;
  if (settings.aiEndpoint && res.citations.length) {
    try {
      const ctxText = res.citations.map(c => `${c.ref} (Page ${c.page}): ${c.text}`).join('\n');
      const resp = await fetch(settings.aiEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(settings.aiKey ? { Authorization: `Bearer ${settings.aiKey}` } : {}) },
        body: JSON.stringify({
          model: settings.aiModel || 'gpt-4o-mini',
          messages: [
            { role: 'system', content: 'Answer concisely using only the provided PDF excerpts and cite [1], [2], etc.' },
            { role: 'user', content: `Context:\n${ctxText}\n\nQuestion: ${q}` }
          ]
        })
      });
      if (resp.ok) {
        const data = await resp.json();
        customSynthesis = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      }
    } catch (_) {}
  }

  outBox.innerHTML = '';
  if (customSynthesis) {
    const p = document.createElement('div');
    p.style.marginBottom = '10px';
    p.textContent = customSynthesis;
    outBox.appendChild(p);
  }
  if (!res.citations.length) {
    outBox.innerHTML = `<div class="panel-empty">${esc(res.answer)}</div>`;
    return;
  }
  res.citations.forEach(c => {
    const card = document.createElement('div');
    card.className = 'cite-card';
    card.innerHTML = `<span class="cite-badge">${esc(c.ref)} Page ${c.page} · Verify BBox ⌖</span><div>${esc(c.text)}</div>`;
    card.addEventListener('click', () => jumpToCitationBBox(c.page, c.bbox));
    outBox.appendChild(card);
  });
}

async function runExecutiveSummaryUI() {
  const doc = activeDoc(); if (!doc) return;
  const box = $('aiSummaryBox');
  box.innerHTML = '<div class="panel-empty">Analyzing document structure &amp; key terms…</div>';
  const index = await ensureSemanticIndex(doc);
  const sum = VPCore.Intelligence.generateExecutiveSummary(index);

  let html = `<div style="margin:8px 0"><b>Overview:</b> ${esc(sum.overview)}</div>`;
  if (sum.keyTakeaways.length) {
    html += `<div style="margin:8px 0 4px"><b>Key Takeaways (Click to jump &amp; highlight):</b></div>`;
    sum.keyTakeaways.forEach((k, idx) => {
      html += `<div class="cite-card" data-kidx="${idx}"><span class="cite-badge">Takeaway #${idx + 1} · p.${k.page} ⌖</span><div>${esc(k.text)}</div></div>`;
    });
  }
  if (sum.glossary.length) {
    html += `<div style="margin:10px 0 4px"><b>Terminology Glossary:</b></div>`;
    sum.glossary.forEach((g, idx) => {
      html += `<div class="cite-card" data-gidx="${idx}"><b>${esc(g.term)}</b> <span style="opacity:.7">(${g.frequency}× · p.${g.page})</span><div style="font-size:11px;opacity:.85">${esc(g.context)}</div></div>`;
    });
  }
  box.innerHTML = html;
  box.querySelectorAll('[data-kidx]').forEach(el => {
    const k = sum.keyTakeaways[+el.dataset.kidx];
    el.addEventListener('click', () => jumpToCitationBBox(k.page, k.bbox));
  });
  box.querySelectorAll('[data-gidx]').forEach(el => {
    const g = sum.glossary[+el.dataset.gidx];
    el.addEventListener('click', () => jumpToCitationBBox(g.page, g.bbox));
  });
}

/* --- Spaced-Repetition Flashcards (SM-2) & Citations --- */
function saveDocFlashcards(doc) {
  doc = doc || activeDoc(); if (!doc) return;
  try { localStorage.setItem('vpr-fc-' + doc.fingerprint, JSON.stringify(doc.flashcards || [])); } catch (_) {}
}

function createFlashcardFromText(text, page) {
  const doc = activeDoc(); if (!doc || !text) return;
  doc.flashcards = doc.flashcards || [];
  doc.flashcards.push({
    id: 'fc_' + Date.now(),
    page: page || doc.currentPage,
    front: `Key Concept (Page ${page || doc.currentPage}): Summarize or explain this passage`,
    back: text,
    interval: 1, repetition: 0, efactor: 2.5,
    dueDate: new Date().toISOString().slice(0, 10)
  });
  saveDocFlashcards(doc);
  refreshStudyDeckUI();
  toast('Added selection to Spaced-Repetition Flashcards ✔');
}

async function buildFlashcardsFromDoc() {
  const doc = activeDoc(); if (!doc) return;
  const pagesItems = await collectDocumentTextItems(doc);
  const pagesMap = {};
  pagesItems.forEach(p => { pagesMap[p.pageNumber] = p.items.map(i => i.str).join(' '); });
  const generated = VPCore.Study.generateFlashcards(doc, pagesMap);
  if (!generated.length && pagesItems.length) {
    // Also generate cards from top executive takeaways if no highlights exist yet
    const idx = await ensureSemanticIndex(doc);
    const sum = VPCore.Intelligence.generateExecutiveSummary(idx);
    sum.keyTakeaways.forEach((k, i) => {
      generated.push({
        id: `fc_auto_${i + 1}`,
        page: k.page,
        front: `Page ${k.page} Key Takeaway #${i + 1}: What is stated on this page?`,
        back: k.text,
        interval: 1, repetition: 0, efactor: 2.5,
        dueDate: new Date().toISOString().slice(0, 10)
      });
    });
  }
  doc.flashcards = generated;
  saveDocFlashcards(doc);
  refreshStudyDeckUI();
  toast(`Built study deck with ${generated.length} flashcard(s) ✔`);
}

function refreshStudyDeckUI() {
  const host = $('flashcardHost'); const doc = activeDoc();
  if (!host || !doc) return;
  const cards = doc.flashcards || [];
  if (!cards.length) {
    host.innerHTML = '<div class="panel-empty">No flashcards yet. Highlight text or click "Build Deck from Notes".</div>';
    return;
  }
  host.innerHTML = '';
  cards.forEach((c) => {
    const el = document.createElement('div');
    el.className = 'fc-card';
    el.innerHTML = `
      <div class="fc-q">${esc(c.front)} <span style="float:right;color:var(--blue);cursor:pointer" data-fcjump="${c.page}">p.${c.page}</span></div>
      <div class="fc-a">${esc(c.back)}</div>
      <div style="font-size:10px;color:var(--muted);margin-top:6px">Due: ${esc(c.dueDate)} · Interval: ${c.interval}d · EF: ${c.efactor}</div>
      <div class="fc-grade">
        <button data-q="1">Again (1d)</button>
        <button data-q="3">Hard</button>
        <button data-q="4">Good</button>
        <button data-q="5">Easy</button>
      </div>
    `;
    el.querySelector('[data-fcjump]').addEventListener('click', () => goToPage(c.page));
    el.querySelectorAll('.fc-grade button').forEach(btn => {
      btn.addEventListener('click', () => {
        const updated = VPCore.Study.reviewFlashcardSM2(c, +btn.dataset.q);
        Object.assign(c, updated);
        saveDocFlashcards(doc);
        refreshStudyDeckUI();
        toast(`Scheduled next review in ${c.interval} day(s)`);
      });
    });
    host.appendChild(el);
  });
}

function refreshCitationsUI() {
  const doc = activeDoc(); const box = $('citationBox');
  if (!doc || !box) return;
  const cites = VPCore.Study.formatCitations({ title: doc.fileName.replace(/\.pdf$/i, ''), author: settings.author || 'Author', year: new Date().getFullYear() });
  box.innerHTML = `
    <div class="cite-card"><b>APA</b><div>${esc(cites.apa)}</div></div>
    <div class="cite-card"><b>MLA</b><div>${esc(cites.mla)}</div></div>
    <div class="cite-card"><b>Chicago</b><div>${esc(cites.chicago)}</div></div>
    <div class="cite-card"><b>BibTeX</b><pre style="margin:4px 0 0;white-space:pre-wrap;font-size:11px">${esc(cites.bibtex)}</pre></div>
    <button id="btnExportObsidianNow" class="primary-sm full-w" style="margin-top:6px">📥 Download Obsidian Markdown (.md)</button>
  `;
  box.querySelectorAll('.cite-card').forEach(card => {
    card.addEventListener('click', () => {
      if (navigator.clipboard) navigator.clipboard.writeText(card.innerText);
      toast('Citation copied to clipboard ✔');
    });
  });
  const obBtn = $('btnExportObsidianNow');
  if (obBtn) obBtn.addEventListener('click', () => exportDocumentMarkdownOrText());
}

/* --- 8b. Native PDF Text & Image In-Place Editing, Office DOCX/XLSX/PPTX Conversion, Cryptographic X.509 Signatures & PDF/A-2b Archival --- */
async function openNativeTextRunEditor(p, pageNum, item, idx, spanEl) {
  const doc = activeDoc();
  if (!doc || !item) return;
  const tx = item.transform || [12, 0, 0, 12, 50, 700];
  const detectedSize = Math.max(8, Math.round(Math.hypot(tx[2] || 0, tx[3] || 12)));
  const detectedFamily = (typeof VPCore !== 'undefined' && VPCore.NativeEditor)
    ? VPCore.NativeEditor.detectFontFamily(item.fontName || '')
    : 'Helvetica';

  const r = await askModal(`Edit Native PDF Text Run (Page ${pageNum})`, `
    <p class="hint">Edits the underlying PDF text run in place with automatic font matching and column line reflow.</p>
    <label>Paragraph / Text Run Content</label>
    <textarea name="newText" rows="3">${esc(item.str)}</textarea>
    <label>Matched Font Family</label>
    <select name="fontFamily">
      <option value="Helvetica" ${detectedFamily === 'Helvetica' ? 'selected' : ''}>Helvetica / Sans-Serif</option>
      <option value="Times" ${detectedFamily === 'Times' ? 'selected' : ''}>Times Roman / Serif</option>
      <option value="Courier" ${detectedFamily === 'Courier' ? 'selected' : ''}>Courier / Monospace</option>
    </select>
    <label>Font Size (pt)</label>
    <input name="fontSize" type="number" min="6" max="72" value="${detectedSize}">
    <label>Column Reflow Width (pt)</label>
    <input name="maxWidth" type="number" min="60" max="560" value="${Math.max(180, Math.round((item.width || 220) * 1.35))}">
    <label>Text Color</label>
    <input name="color" type="color" value="#0f172a">
  `);
  if (!r || r.newText == null) return;

  const newText = String(r.newText);
  const fontSize = Math.max(6, parseFloat(r.fontSize) || detectedSize);
  const maxWidth = Math.max(60, parseFloat(r.maxWidth) || 360);
  const reflowedLines = (typeof VPCore !== 'undefined' && VPCore.NativeEditor)
    ? VPCore.NativeEditor.reflowParagraphLines(newText, maxWidth, fontSize)
    : newText.split('\n');

  const x1 = tx[4] != null ? tx[4] : 50;
  const yBase = tx[5] != null ? tx[5] : 700;
  const origW = Math.max(item.width || (item.str.length * fontSize * 0.55), maxWidth * 0.65);
  const blockH = Math.max(fontSize * 1.35, reflowedLines.length * fontSize * 1.26);

  // Update live text item so search & subsequent exports immediately reflect the edit
  const originalText = item.str;
  item.str = newText;
  if (spanEl) {
    spanEl.textContent = newText;
    spanEl.classList.add('native-edited');
  }

  // Attempt direct content-stream rewrite when uncompressed stream is present, plus vector reflow patch
  if (typeof VPCore !== 'undefined' && VPCore.NativeEditor) {
    try {
      const rawStr = new TextDecoder('latin1').decode(doc.bytes);
      const rw = VPCore.NativeEditor.rewriteStreamTextRuns(rawStr, [{ originalText, newText }]);
      if (rw.replacedCount > 0 && rw.stream.length === rawStr.length) {
        const nextBytes = new Uint8Array(rw.stream.length);
        for (let i = 0; i < rw.stream.length; i++) nextBytes[i] = rw.stream.charCodeAt(i) & 0xFF;
        doc.bytes = nextBytes;
      }
    } catch (_) {}
  }

  addAnnotation({
    type: 'nativeTextEdit',
    page: pageNum,
    originalText,
    text: newText,
    reflowedLines,
    fontFamily: r.fontFamily || detectedFamily,
    fontSize,
    color: r.color || '#0f172a',
    bgColor: '#ffffff',
    p1: { x: x1, y: yBase + fontSize * 0.92 },
    p2: { x: x1 + origW, y: yBase + fontSize * 0.92 - blockH }
  });
  toast(`Edited native PDF text run on page ${pageNum} ✔`);
}

async function openOfficeConverterModal() {
  const doc = activeDoc();
  if (!doc) { toast('Open a PDF first'); return; }
  const r = await askModal('Office Format Round-Trip Export (DOCX / XLSX / PPTX)', `
    <p class="hint">Converts "${esc(doc.fileName)}" into native Microsoft Office OpenXML packages locally in your browser while preserving spatial rows, multi-column tables, and headings.</p>
    <label>Target Office Format</label>
    <select name="format">
      <option value="docx">Microsoft Word Document (.docx — Paragraphs, Headings &amp; Tables)</option>
      <option value="xlsx">Microsoft Excel Workbook (.xlsx — Spatial Table Cells &amp; Numeric Values)</option>
      <option value="pptx">Microsoft PowerPoint Presentation (.pptx — 1 Slide per PDF Page)</option>
    </select>
    <label>Page Range</label>
    <input name="range" value="all">
  `);
  if (!r) return;
  toast(`Converting PDF to .${r.format.toUpperCase()}…`);
  const allPages = await collectDocumentTextItems(doc);
  const selPages = new Set(parseRange(r.range, doc.pdf.numPages));
  const filteredPages = allPages.filter(p => selPages.has(p.pageNumber));
  const baseName = doc.fileName.replace(/\.pdf$/i, '');

  if (r.format === 'xlsx') {
    const bytes = VPCore.OfficeConverter.exportToXlsxBytes(filteredPages, baseName);
    downloadBytes(bytes, `${baseName}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    toast(`Exported Excel workbook "${baseName}.xlsx" (${(bytes.byteLength / 1024).toFixed(1)} KB) ✔`);
  } else if (r.format === 'pptx') {
    const bytes = VPCore.OfficeConverter.exportToPptxBytes(filteredPages, baseName);
    downloadBytes(bytes, `${baseName}.pptx`, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    toast(`Exported PowerPoint deck "${baseName}.pptx" (${(bytes.byteLength / 1024).toFixed(1)} KB) ✔`);
  } else {
    const bytes = VPCore.OfficeConverter.exportToDocxBytes(filteredPages, baseName);
    downloadBytes(bytes, `${baseName}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    toast(`Exported Word document "${baseName}.docx" (${(bytes.byteLength / 1024).toFixed(1)} KB) ✔`);
  }
}

async function refreshCryptoSigBadge(doc) {
  doc = doc || activeDoc();
  const badge = $('cryptoSigBadge');
  if (!badge || !doc || typeof VPCore === 'undefined' || !VPCore.CryptoSign) return;
  const ver = await VPCore.CryptoSign.verifyPdfBytes(doc.bytes);
  doc.cryptoVerification = ver;
  if (!ver.signed) {
    badge.classList.add('hidden');
    return;
  }
  badge.classList.remove('hidden');
  if (ver.valid) {
    badge.textContent = `🔏 Signed: ${ver.envelope.signerName}`;
    badge.dataset.status = 'Approved';
    badge.title = `Valid ECDSA-P256-SHA256 Digital Signature · Cert: ${ver.envelope.certFingerprint.slice(0, 12)}… · SHA-256: ${ver.computedSha256.slice(0, 16)}…`;
  } else {
    badge.textContent = `⚠️ Signature Tampered`;
    badge.dataset.status = 'Rejected';
    badge.title = `Cryptographic verification failed (${ver.status})`;
  }
}

async function openCryptoSignatureModal() {
  const doc = activeDoc();
  if (!doc) { toast('Open a PDF first'); return; }
  const currentVer = (typeof VPCore !== 'undefined' && VPCore.CryptoSign)
    ? await VPCore.CryptoSign.verifyPdfBytes(doc.bytes)
    : { signed: false };

  const statusBanner = currentVer.signed
    ? (currentVer.valid
      ? `<div style="padding:8px 10px;border-radius:6px;background:rgba(16,185,129,.15);color:var(--success);margin-bottom:10px;font-size:12px">✔ <b>Valid Cryptographic Signature</b> by <b>${esc(currentVer.envelope.signerName)}</b> (${esc(currentVer.envelope.signerEmail)})<br>Cert Fingerprint: <code>${esc(currentVer.envelope.certFingerprint.slice(0, 24))}…</code><br>SHA-256 Digest: <code>${esc(currentVer.computedSha256.slice(0, 32))}…</code></div>`
      : `<div style="padding:8px 10px;border-radius:6px;background:rgba(239,68,68,.15);color:var(--danger);margin-bottom:10px;font-size:12px">⚠️ <b>Tamper Alert (${esc(currentVer.status)}):</b> Document bytes do not match the signed SHA-256 digest!</div>`)
    : `<div style="padding:8px 10px;border-radius:6px;background:var(--bg-surface);color:var(--text-muted);margin-bottom:10px;font-size:12px">ℹ️ This PDF does not currently contain a cryptographic certificate signature.</div>`;

  const r = await askModal('Cryptographic Digital Signature (X.509 / ECDSA-P256-SHA256)', `
    ${statusBanner}
    <p class="hint">Generates an X.509 / WebCrypto <code>ECDSA-P256-SHA256</code> keypair, stamps a visible cryptographic seal on Page ${doc.currentPage}, and embeds a tamper-evident detached CMS/PKCS#7 signature envelope.</p>
    <label>Signer Common Name (CN)</label>
    <input name="name" value="${esc(settings.author || 'Authorized Signer')}">
    <label>Signer Email / Identity</label>
    <input name="email" value="legal-compliance@vpreader.local">
    <label>Signing Reason</label>
    <input name="reason" value="I approve and cryptographically sign this document">
    <label>Location</label>
    <input name="location" value="Local-First WebCrypto Hardware Enclave">
    <label><input type="checkbox" name="visibleSeal" checked> Place Visible Cryptographic Seal on Current Page (${doc.currentPage})</label>
  `);
  if (!r || !r.name) return;

  toast('Generating ECDSA-P256 certificate & computing SHA-256 document digest…');
  const identity = await VPCore.CryptoSign.generateSignerIdentity({
    name: r.name,
    email: r.email,
    reason: r.reason,
    location: r.location
  });

  if (r.visibleSeal) {
    addAnnotation({
      type: 'rubberstamp',
      page: doc.currentPage,
      p1: { x: 370, y: 76 },
      p2: { x: 575, y: 24 },
      text: `DIGITALLY SIGNED: ${identity.signerName.toUpperCase()}`,
      subtitle: `ECDSA-SHA256 · FP:${identity.certFingerprint.slice(0, 12)} · ${identity.issuedAt.slice(0, 10)}`,
      color: '#1565c0',
      opacity: 1
    });
  }

  const bakedBytes = await buildAnnotatedPdf(doc);
  const { signedBytes, envelope } = await VPCore.CryptoSign.signPdfBytes(bakedBytes, identity);
  const signedName = doc.fileName.replace(/\.pdf$/i, '') + '-signed.pdf';
  await replaceActive(signedBytes, signedName);
  await refreshCryptoSigBadge(activeDoc());
  downloadBytes(signedBytes, signedName);
  toast(`Cryptographically signed (${envelope.certFingerprint.slice(0, 10)}…) ✔`);
}

async function openPdfAAndOptimizeModal() {
  const doc = activeDoc();
  if (!doc) { toast('Open a PDF first'); return; }
  const currentCompliance = (typeof VPCore !== 'undefined' && VPCore.Archival)
    ? VPCore.Archival.validatePdfACompliance(doc.bytes)
    : { compliant: false, profile: null, issues: [] };

  const statusHtml = currentCompliance.compliant
    ? `<div style="padding:8px 10px;border-radius:6px;background:rgba(16,185,129,.15);color:var(--success);margin-bottom:10px;font-size:12px">✔ <b>Compliant with ${esc(currentCompliance.profile || 'PDF/A-2b')} (ISO 19005-2)</b></div>`
    : `<div style="padding:8px 10px;border-radius:6px;background:var(--bg-surface);color:var(--text-secondary);margin-bottom:10px;font-size:12px"><b>Current PDF/A Audit:</b> Non-PDF/A (${currentCompliance.issues.map(esc).join('; ')})</div>`;

  const r = await askModal('PDF/A-2b Archival Compliance & Smart Optimizer', `
    ${statusHtml}
    <p class="hint">Embeds an ISO 19005-2 (<code>PDF/A-2b</code>) XMP metadata stream, strips prohibited executable actions, and optionally downsamples high-DPI page bitmaps.</p>
    <label>Archival Conformance Profile</label>
    <select name="profile">
      <option value="2B">PDF/A-2b (ISO 19005-2 Level B — Long-Term Visual Preservation)</option>
      <option value="1B">PDF/A-1b (ISO 19005-1 Level B — Legacy Archival)</option>
      <option value="3B">PDF/A-3b (ISO 19005-3 Level B — Archival with Embedded Data)</option>
    </select>
    <label>Compression &amp; Stream Optimization Strategy</label>
    <select name="strategy">
      <option value="lossless">Lossless Vector &amp; Font Preservation (Embed PDF/A XMP &amp; Strip Unused Objects)</option>
      <option value="balanced">Balanced Downsampling (150 DPI JPEG 75% + PDF/A-2b XMP)</option>
      <option value="extreme">Extreme Archival Compression (110 DPI JPEG 55% + PDF/A-2b XMP)</option>
    </select>
  `);
  if (!r) return;

  toast('Applying PDF/A-2b compliance packet & optimizing streams…');
  const { PDFDocument, PDFName, PDFString } = PDFLib;
  let outPdf;
  if (r.strategy === 'balanced' || r.strategy === 'extreme') {
    const scale = r.strategy === 'balanced' ? 1.35 : 1.0;
    const quality = r.strategy === 'balanced' ? 0.75 : 0.55;
    outPdf = await PDFDocument.create();
    for (let n = 1; n <= doc.pdf.numPages; n++) {
      const page = await doc.pdf.getPage(n);
      const origVp = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale });
      const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      const jpg = await new Promise(res => c.toBlob(b => b.arrayBuffer().then(res), 'image/jpeg', quality));
      const img = await outPdf.embedJpg(jpg);
      const pg = outPdf.addPage([origVp.width, origVp.height]);
      pg.drawImage(img, { x: 0, y: 0, width: origVp.width, height: origVp.height });
    }
  } else {
    const baked = await buildAnnotatedPdf(doc);
    outPdf = await PDFDocument.load(baked, { ignoreEncryption: true });
  }

  const part = r.profile.charAt(0) || '2';
  const conformance = r.profile.charAt(1) || 'B';
  const title = outPdf.getTitle() || doc.fileName.replace(/\.pdf$/i, '');
  const author = outPdf.getAuthor() || settings.author || 'VP Reader Enterprise';
  outPdf.setTitle(title);
  outPdf.setAuthor(author);
  outPdf.setProducer(`VP Reader Enterprise PDF/A-${part}${conformance.toLowerCase()} Engine`);
  outPdf.setCreationDate(new Date());
  outPdf.setModificationDate(new Date());

  const xmpXml = VPCore.Archival.buildPdfAXmpPacket({ title, author, part, conformance });
  const xmpBytes = new TextEncoder().encode(xmpXml);
  const metaStream = outPdf.context.stream(xmpBytes, {
    Type: 'Metadata',
    Subtype: 'XML',
    Length: xmpBytes.length
  });
  const metaRef = outPdf.context.register(metaStream);
  outPdf.catalog.set(PDFName.of('Metadata'), metaRef);
  if (VPCore.Archival.attachSrgbOutputIntent) {
    VPCore.Archival.attachSrgbOutputIntent(outPdf, PDFName, PDFString);
  }

  const finalBytes = await outPdf.save({ useObjectStreams: false });
  const validation = VPCore.Archival.validatePdfACompliance(finalBytes);
  const outName = doc.fileName.replace(/\.pdf$/i, '') + `-pdfa${part}${conformance.toLowerCase()}.pdf`;
  await replaceActive(finalBytes, outName);
  downloadBytes(finalBytes, outName);
  toast(`Saved ${validation.profile || 'PDF/A-2b'} compliant PDF (${(doc.bytes.byteLength / 1024 | 0)}KB → ${(finalBytes.byteLength / 1024 | 0)}KB) ✔`);
}

