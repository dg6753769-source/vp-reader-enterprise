/* VP Reader Enterprise — Annotation Engine, Drawing, Notes & Ribbon */
'use strict';

/* =================================================================
   Annotation drawing
================================================================= */
function drawAnnotations(n, temp) {
  const p = state.pages[n - 1]; if (!p) return;
  const dpr = window.devicePixelRatio || 1, vp = p.viewport;
  if (p.annotCanvas.width !== Math.floor(vp.width * dpr)) {
    p.annotCanvas.width = Math.floor(vp.width * dpr); p.annotCanvas.height = Math.floor(vp.height * dpr);
    p.annotCanvas.style.width = vp.width + 'px'; p.annotCanvas.style.height = vp.height + 'px';
  }
  const ctx = p.annotCanvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, vp.width, vp.height);
  const list = activeDoc().annotations.filter(a => a.page === n);
  if (temp) list.push(temp);
  for (const a of list) drawOneAnnotation(ctx, p, a);
}

function drawOneAnnotation(ctx, p, a) {
  const s = state.scale;
  ctx.save();
  ctx.strokeStyle = a.color; ctx.fillStyle = a.color;
  ctx.lineWidth = (a.strokeWidth || 2) * s; ctx.lineJoin = ctx.lineCap = 'round';
  ctx.globalAlpha = a.opacity != null ? a.opacity : 1;
  const V = pt => pdfToView(p, pt.x, pt.y);
  switch (a.type) {
    case 'ink': case 'highlighter': {
      if (a.type === 'highlighter') { ctx.globalAlpha = 0.35; ctx.lineWidth = (a.strokeWidth || 8) * s; }
      if (a.type === 'ink' && a.points.length > 1 && a.points.some(pt => pt.p && pt.p !== 0.5)) {
        for (let i = 1; i < a.points.length; i++) {
          const v1 = V(a.points[i - 1]), v2 = V(a.points[i]);
          const pr = a.points[i].p || 0.5;
          ctx.lineWidth = Math.max(1, (a.strokeWidth || 2) * (0.45 + pr * 1.15) * s);
          ctx.beginPath(); ctx.moveTo(v1.x, v1.y); ctx.lineTo(v2.x, v2.y); ctx.stroke();
        }
      } else {
        ctx.beginPath();
        a.points.forEach((pt, i) => { const v = V(pt); i ? ctx.lineTo(v.x, v.y) : ctx.moveTo(v.x, v.y); });
        ctx.stroke();
      }
      break;
    }
    case 'line': case 'arrow': {
      const v1 = V(a.p1), v2 = V(a.p2);
      ctx.beginPath(); ctx.moveTo(v1.x, v1.y); ctx.lineTo(v2.x, v2.y); ctx.stroke();
      if (a.type === 'arrow') {
        const ang = Math.atan2(v2.y - v1.y, v2.x - v1.x), len = 10 + (a.strokeWidth || 2) * 2 * s;
        ctx.beginPath(); ctx.moveTo(v2.x, v2.y);
        ctx.lineTo(v2.x - len * Math.cos(ang - .45), v2.y - len * Math.sin(ang - .45));
        ctx.moveTo(v2.x, v2.y); ctx.lineTo(v2.x - len * Math.cos(ang + .45), v2.y - len * Math.sin(ang + .45));
        ctx.stroke();
      }
      break;
    }
    case 'rect': case 'ellipse': case 'redact': {
      const v1 = V(a.p1), v2 = V(a.p2);
      const x = Math.min(v1.x, v2.x), y = Math.min(v1.y, v2.y), w = Math.abs(v2.x - v1.x), h = Math.abs(v2.y - v1.y);
      if (a.type === 'redact') {
        ctx.globalAlpha = 0.85; ctx.fillStyle = '#111'; ctx.fillRect(x, y, w, h);
        ctx.globalAlpha = 1; ctx.strokeStyle = '#e53935'; ctx.lineWidth = 1.5 * s; ctx.strokeRect(x, y, w, h);
        const code = a.reason || 'REDACTED';
        ctx.fillStyle = '#fff'; ctx.font = 'bold ' + Math.max(9, Math.min(12 * s, h * 0.45)) + 'px sans-serif';
        ctx.textBaseline = 'middle'; ctx.fillText('██ ' + code, x + 4 * s, y + h / 2);
      }
      else if (a.type === 'rect') ctx.strokeRect(x, y, w, h);
      else { ctx.beginPath(); ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); ctx.stroke(); }
      break;
    }
    case 'cloud': {
      const v1 = V(a.p1), v2 = V(a.p2);
      const x = Math.min(v1.x, v2.x), y = Math.min(v1.y, v2.y), w = Math.abs(v2.x - v1.x), h = Math.abs(v2.y - v1.y);
      drawCloud(ctx, x, y, w, h); break;
    }
    case 'polygon': {
      if (!a.points.length) break;
      ctx.beginPath();
      a.points.forEach((pt, i) => { const v = V(pt); i ? ctx.lineTo(v.x, v.y) : ctx.moveTo(v.x, v.y); });
      if (a.closed) ctx.closePath();
      ctx.stroke(); break;
    }
    case 'highlight': {
      ctx.globalAlpha = (a.opacity != null ? a.opacity : 1) * 0.4;
      for (const r of a.rects) { const v1 = V({ x: r.x1, y: r.y1 }), v2 = V({ x: r.x2, y: r.y2 }); ctx.fillRect(Math.min(v1.x, v2.x), Math.min(v1.y, v2.y), Math.abs(v2.x - v1.x), Math.abs(v2.y - v1.y)); }
      break;
    }
    case 'underline': case 'strike': case 'squiggly': {
      ctx.lineWidth = Math.max(1.5, 2 * s);
      for (const r of a.rects) {
        const yPdf = a.type === 'strike' ? (r.y1 + r.y2) / 2 : Math.min(r.y1, r.y2);
        const v1 = V({ x: r.x1, y: yPdf }), v2 = V({ x: r.x2, y: yPdf });
        if (a.type === 'squiggly') drawSquiggle(ctx, v1, v2);
        else { ctx.beginPath(); ctx.moveTo(v1.x, v1.y); ctx.lineTo(v2.x, v2.y); ctx.stroke(); }
      }
      break;
    }
    case 'text': case 'callout': {
      const v = V(a.pos);
      if (a.type === 'callout' && a.tail) { const t = V(a.tail); ctx.beginPath(); ctx.moveTo(t.x, t.y); ctx.lineTo(v.x, v.y); ctx.stroke(); }
      ctx.font = ((a.fontSize || 14) * s) + 'px sans-serif'; ctx.textBaseline = 'top';
      a.text.split('\n').forEach((line, i) => ctx.fillText(line, v.x, v.y + i * (a.fontSize || 14) * 1.25 * s));
      break;
    }
    case 'signature': {
      const v1 = V(a.p1), v2 = V(a.p2);
      if (!a._img) { a._img = new Image(); a._img.onload = () => drawAnnotations(a.page); a._img.src = a.data; }
      if (a._img.complete) ctx.drawImage(a._img, Math.min(v1.x, v2.x), Math.min(v1.y, v2.y), Math.abs(v2.x - v1.x), Math.abs(v2.y - v1.y));
      break;
    }
    case 'measure': {
      let mx = 0, my = 0;
      if (Array.isArray(a.points) && a.points.length >= 2) {
        ctx.beginPath();
        a.points.forEach((pt, i) => { const v = V(pt); i ? ctx.lineTo(v.x, v.y) : ctx.moveTo(v.x, v.y); mx += v.x; my += v.y; });
        if (a.measureMode === 'area') { ctx.closePath(); ctx.save(); ctx.globalAlpha = 0.15; ctx.fill(); ctx.restore(); }
        ctx.stroke();
        mx /= a.points.length; my /= a.points.length;
      } else if (a.p1 && a.p2) {
        const v1 = V(a.p1), v2 = V(a.p2);
        ctx.beginPath(); ctx.moveTo(v1.x, v1.y); ctx.lineTo(v2.x, v2.y); ctx.stroke();
        const ang = Math.atan2(v2.y - v1.y, v2.x - v1.x), t = 5 * s;
        [[v1, ang], [v2, ang]].forEach(([v, an]) => { ctx.beginPath(); ctx.moveTo(v.x - t * Math.sin(an), v.y + t * Math.cos(an)); ctx.lineTo(v.x + t * Math.sin(an), v.y - t * Math.cos(an)); ctx.stroke(); });
        mx = (v1.x + v2.x) / 2; my = (v1.y + v2.y) / 2;
      }
      const label = measureLabel(a);
      ctx.font = 'bold ' + (11 * s) + 'px sans-serif'; ctx.textBaseline = 'bottom'; ctx.globalAlpha = 1;
      const w = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(20,22,26,.88)'; ctx.fillRect(mx - w / 2 - 5, my - 16 * s, w + 10, 16 * s);
      ctx.fillStyle = '#fff'; ctx.fillText(label, mx - w / 2, my - 3 * s);
      break;
    }
    case 'rubberstamp': {
      const v1 = V(a.p1), v2 = V(a.p2);
      const x = Math.min(v1.x, v2.x), y = Math.min(v1.y, v2.y), w = Math.abs(v2.x - v1.x), h = Math.abs(v2.y - v1.y);
      ctx.lineWidth = 2 * s; ctx.strokeStyle = a.color; ctx.strokeRect(x, y, w, h);
      ctx.font = 'bold ' + (Math.min(h * (a.subtitle ? 0.36 : 0.5), 16 * s)) + 'px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = a.color; ctx.fillText(a.text, x + w / 2, y + (a.subtitle ? h * 0.38 : h / 2));
      if (a.subtitle) {
        ctx.font = Math.max(8, Math.min(h * 0.22, 10 * s)) + 'px sans-serif';
        ctx.fillText(a.subtitle, x + w / 2, y + h * 0.74);
      }
      ctx.textAlign = 'left';
      break;
    }
    case 'nativeTextEdit': {
      const v1 = V(a.p1), v2 = V(a.p2);
      const x = Math.min(v1.x, v2.x), y = Math.min(v1.y, v2.y);
      const w = Math.max(24, Math.abs(v2.x - v1.x)), h = Math.max(12, Math.abs(v2.y - v1.y));
      ctx.globalAlpha = 1;
      ctx.fillStyle = a.bgColor || '#ffffff';
      ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
      ctx.fillStyle = a.color || '#0f172a';
      const fs = (a.fontSize || 12) * s;
      const fam = a.fontFamily === 'Times' ? 'Georgia, "Times New Roman", serif' : (a.fontFamily === 'Courier' ? '"Courier New", monospace' : 'Inter, sans-serif');
      ctx.font = `${fs}px ${fam}`;
      ctx.textBaseline = 'top';
      const lines = (a.reflowedLines && a.reflowedLines.length) ? a.reflowedLines : String(a.text || '').split('\n');
      lines.forEach((ln, idx) => ctx.fillText(ln, x, y + idx * fs * 1.24));
      break;
    }
  }
  ctx.restore();
  if (state.selected === a) drawSelectionBox(ctx, p, a);
}

function measureLabel(a) {
  if (typeof VPCore !== 'undefined' && VPCore.Measure) {
    return VPCore.Measure.formatMeasurement(a, state.measureScale);
  }
  if (!a.p1 || !a.p2) return '0.00 in';
  const dpt = Math.hypot(a.p2.x - a.p1.x, a.p2.y - a.p1.y);
  if (state.measureScale) return (dpt / state.measureScale.ppu).toFixed(2) + ' ' + state.measureScale.unit;
  return (dpt / 72).toFixed(2) + ' in';
}
function annotBounds(a) {
  let xs = [], ys = [];
  if (a.points) a.points.forEach(p => { xs.push(p.x); ys.push(p.y); });
  if (a.p1) { xs.push(a.p1.x, a.p2.x); ys.push(a.p1.y, a.p2.y); }
  if (a.rects) a.rects.forEach(r => { xs.push(r.x1, r.x2); ys.push(r.y1, r.y2); });
  if (a.pos) { xs.push(a.pos.x, a.pos.x + 60); ys.push(a.pos.y, a.pos.y - 20); }
  if (!xs.length) return null;
  return { x1: Math.min(...xs), y1: Math.min(...ys), x2: Math.max(...xs), y2: Math.max(...ys) };
}
function drawSelectionBox(ctx, p, a) {
  const b = annotBounds(a); if (!b) return;
  const v1 = pdfToView(p, b.x1, b.y1), v2 = pdfToView(p, b.x2, b.y2);
  ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = '#2c7be5'; ctx.lineWidth = 1.5; ctx.globalAlpha = 1;
  ctx.strokeRect(Math.min(v1.x, v2.x) - 4, Math.min(v1.y, v2.y) - 4, Math.abs(v2.x - v1.x) + 8, Math.abs(v2.y - v1.y) + 8);
  ctx.restore();
}
function drawSquiggle(ctx, v1, v2) {
  const dx = v2.x - v1.x, dy = v2.y - v1.y, len = Math.hypot(dx, dy), amp = 2.2, step = 4;
  const nx = -dy / len, ny = dx / len;
  ctx.beginPath();
  for (let d = 0; d <= len; d += step) {
    const t = d / len, bx = v1.x + dx * t, by = v1.y + dy * t;
    const off = (Math.floor(d / step) % 2 ? 1 : -1) * amp;
    d === 0 ? ctx.moveTo(bx, by) : ctx.lineTo(bx + nx * off, by + ny * off);
  }
  ctx.stroke();
}
function drawCloud(ctx, x, y, w, h) {
  const r = Math.max(6, Math.min(w, h) / 8);
  ctx.beginPath();
  const arc = (cx, cy) => ctx.arc(cx, cy, r, 0, Math.PI * 2);
  for (let px = x; px < x + w; px += r * 1.6) { arc(px, y); arc(px, y + h); }
  for (let py = y; py < y + h; py += r * 1.6) { arc(x, py); arc(x + w, py); }
  ctx.stroke();
}

/* sticky notes (threaded replies + status tags: Open, Accepted, Rejected, Completed) */
function renderNotePins(n) {
  const p = state.pages[n - 1];
  if (!p) return;
  p.container.querySelectorAll('.note-pin').forEach(e => e.remove());
  for (const a of activeDoc().annotations.filter(a => a.page === n && a.type === 'note')) {
    const pin = document.createElement('div'); pin.className = 'note-pin';
    const st = a.status || 'Open';
    pin.textContent = st === 'Accepted' ? '✅' : (st === 'Rejected' ? '❌' : (st === 'Completed' ? '☑️' : '💬'));
    const v = pdfToView(p, a.pos.x, a.pos.y);
    pin.style.left = (v.x - 9) + 'px'; pin.style.top = (v.y - 9) + 'px';
    pin.title = `[${st}] ${a.author || 'Note'}: ${a.text || 'Click to open thread'}`;
    pin.addEventListener('pointerdown', e => e.stopPropagation());
    pin.addEventListener('click', e => { e.stopPropagation(); openNotePopup(p, a); });
    p.container.appendChild(pin);
  }
}
function openNotePopup(p, a) {
  closeNotePopups();
  a.replies = Array.isArray(a.replies) ? a.replies : [];
  a.status = a.status || 'Open';
  a.author = a.author || settings.author || 'Reviewer';
  const v = pdfToView(p, a.pos.x, a.pos.y);
  const pop = document.createElement('div'); pop.className = 'note-popup';
  pop.style.left = Math.min(v.x + 14, Math.max(10, p.viewport.width - 290)) + 'px';
  pop.style.top = Math.max(8, v.y) + 'px';

  const renderRepliesHtml = () => a.replies.map(r =>
    `<div class="np-reply"><b>${esc(r.author || 'Reviewer')}</b> <span style="opacity:.65">· ${esc(r.time || '')}</span><div>${esc(r.text || '')}</div></div>`
  ).join('');

  pop.innerHTML = `
    <div class="np-head">
      <span>👤 ${esc(a.author)}</span>
      <select class="np-status">
        ${['Open', 'Accepted', 'Rejected', 'Completed'].map(s => `<option ${a.status === s ? 'selected' : ''}>${s}</option>`).join('')}
      </select>
    </div>
    <textarea placeholder="Write a comment or @mention…"></textarea>
    <div class="np-replies">${renderRepliesHtml()}</div>
    <div class="np-reply-row">
      <input type="text" class="np-reply-in" placeholder="Reply to thread…">
      <button data-act="reply">Reply</button>
    </div>
    <div class="np-actions" style="margin-top:6px">
      <button data-act="del">Delete</button>
      <button data-act="ok">Save</button>
    </div>`;
  pop.querySelector('textarea').value = a.text || '';
  pop.addEventListener('pointerdown', e => e.stopPropagation());
  pop.querySelector('.np-status').addEventListener('change', (ev) => {
    const prev = { text: a.text, status: a.status, replies: [...a.replies] };
    a.status = ev.target.value;
    a.updatedAt = Date.now();
    recordModifyUndo(a, prev);
    persistAnnotations(); refreshAnnotList(); renderNotePins(a.page);
    if (typeof dispatchReviewWebhook === 'function') dispatchReviewWebhook('annotation_status', a);
  });
  pop.addEventListener('click', e => {
    const act = e.target.dataset && e.target.dataset.act;
    if (act === 'reply') {
      const inp = pop.querySelector('.np-reply-in');
      const rtxt = inp.value.trim();
      if (!rtxt) return;
      const prev = { text: a.text, status: a.status, replies: [...a.replies] };
      a.replies.push({ author: settings.author || 'Reviewer', text: rtxt, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), createdAt: Date.now() });
      a.updatedAt = Date.now();
      recordModifyUndo(a, prev);
      inp.value = '';
      pop.querySelector('.np-replies').innerHTML = renderRepliesHtml();
      persistAnnotations(); refreshAnnotList();
    } else if (act === 'ok') {
      const newText = pop.querySelector('textarea').value;
      if (newText !== a.text) {
        const prev = { text: a.text, status: a.status, replies: [...a.replies] };
        a.text = newText;
        a.updatedAt = Date.now();
        recordModifyUndo(a, prev);
      }
      persistAnnotations(); refreshAnnotList(); pop.remove(); renderNotePins(a.page);
    } else if (act === 'del') { removeAnnotation(a); pop.remove(); }
  });
  p.container.appendChild(pop); pop.querySelector('textarea').focus();
}
function closeNotePopups() { document.querySelectorAll('.note-popup').forEach(e => e.remove()); }

/* =================================================================
   Annotation model + undo/redo (add, remove, move, modify) + persistence
================================================================= */
function addAnnotation(a, skipUndo) {
  const doc = activeDoc();
  if (!doc) return;
  a.id = doc.annotIdSeq++;
  a.author = a.author || settings.author || 'VP Reader';
  a.status = a.status || 'Open';
  a.updatedAt = Date.now();
  doc.annotations.push(a);
  if (!skipUndo) { doc.undoStack.push({ action: 'add', annot: a }); doc.redoStack = []; }
  drawAnnotations(a.page); if (a.type === 'note') renderNotePins(a.page);
  persistAnnotations(); refreshAnnotList();
}
function removeAnnotation(a, skipUndo) {
  const doc = activeDoc();
  if (!doc) return;
  doc.annotations = doc.annotations.filter(x => x !== a);
  if (doc.tombstones && a.id) doc.tombstones.push(a.id);
  if (!skipUndo) { doc.undoStack.push({ action: 'remove', annot: a }); doc.redoStack = []; }
  drawAnnotations(a.page); if (a.type === 'note') renderNotePins(a.page);
  persistAnnotations(); refreshAnnotList();
}
function recordModifyUndo(a, prevState) {
  const doc = activeDoc();
  if (!doc) return;
  doc.undoStack.push({ action: 'modify', annot: a, prev: prevState, next: { text: a.text, status: a.status, replies: a.replies ? [...a.replies] : [] } });
  doc.redoStack = [];
}
function undo() {
  const doc = activeDoc(); if (!doc) return;
  const op = doc.undoStack.pop(); if (!op) { toast('Nothing to undo'); return; }
  if (op.action === 'add') doc.annotations = doc.annotations.filter(x => x !== op.annot);
  else if (op.action === 'remove') doc.annotations.push(op.annot);
  else if (op.action === 'move') translateAnnot(op.annot, -op.dx, -op.dy);
  else if (op.action === 'modify' && op.prev) Object.assign(op.annot, op.prev);
  doc.redoStack.push(op); drawAnnotations(op.annot.page); renderNotePins(op.annot.page); persistAnnotations(); refreshAnnotList();
}
function redo() {
  const doc = activeDoc(); if (!doc) return;
  const op = doc.redoStack.pop(); if (!op) { toast('Nothing to redo'); return; }
  if (op.action === 'add') doc.annotations.push(op.annot);
  else if (op.action === 'remove') doc.annotations = doc.annotations.filter(x => x !== op.annot);
  else if (op.action === 'move') translateAnnot(op.annot, op.dx, op.dy);
  else if (op.action === 'modify' && op.next) Object.assign(op.annot, op.next);
  doc.undoStack.push(op); drawAnnotations(op.annot.page); renderNotePins(op.annot.page); persistAnnotations(); refreshAnnotList();
}
function persistAnnotations(doc) {
  doc = doc || activeDoc(); if (!doc || !doc.fingerprint) return;
  const clean = doc.annotations.map(({ _img, ...r }) => r);
  try { localStorage.removeItem('vpr-annots-' + doc.fingerprint); } catch (e) {}
  if (typeof VPCore !== 'undefined' && VPCore.Storage) {
    VPCore.Storage.saveDocumentRecord({
      id: doc.fingerprint, fileName: doc.fileName, bytes: doc.bytes,
      annotations: clean, bookmarks: doc.bookmarks, formValues: doc.formValues,
      currentPage: doc.currentPage, zoomMode: state.zoomMode, viewMode: state.viewMode, extraRotation: doc.extraRotation
    });
  } else {
    try { localStorage.setItem('vpr-annots-' + doc.fingerprint, JSON.stringify(clean)); } catch (e) {}
  }
  if (collabChannel) {
    try { collabChannel.postMessage({ type: 'sync-annots', fp: doc.fingerprint, fileName: doc.fileName, annotations: clean, tombstones: doc.tombstones || [], reviewStatus: doc.reviewStatus }); } catch (_) {}
  }
}

const ANNOT_LABELS = { ink: 'Pen', highlighter: 'Highlighter', line: 'Line', arrow: 'Arrow', rect: 'Rectangle', ellipse: 'Ellipse', cloud: 'Cloud', polygon: 'Polygon', redact: 'Redaction', highlight: 'Highlight', underline: 'Underline', strike: 'Strikethrough', squiggly: 'Squiggly', text: 'Text', callout: 'Callout', note: 'Note', signature: 'Signature', measure: 'Measurement', rubberstamp: 'Stamp', nativeTextEdit: 'Native Text Edit' };
function refreshAnnotList() {
  if (typeof renderTabs === 'function') renderTabs();
  const box = $('annots'); const doc = activeDoc(); if (!doc || !box) return;
  if (!doc.annotations.length) { box.innerHTML = '<div class="panel-empty">No annotations yet.<br><span style="font-size:11px;opacity:.75">Click <b>Annotate</b> in the top bar or select text to highlight.</span></div>'; return; }
  box.innerHTML = '';
  for (const a of doc.annotations) {
    const d = document.createElement('div'); d.className = 'an-item';
    d.style.borderLeftColor = a.color || 'var(--accent)';
    const st = a.status || 'Open';
    const stBadge = ` <span class="an-status-pill" data-st="${esc(st)}">${esc(st)}</span>`;
    const replyCnt = Array.isArray(a.replies) && a.replies.length ? ` · 💬 ${a.replies.length}` : '';
    const extraInfo = a.type === 'measure'
      ? `<div style="margin-top:3px;font-variant-numeric:tabular-nums">📏 ${esc(measureLabel(a))}</div>`
      : (a.type === 'redact'
        ? `<div style="margin-top:3px">🛡️ Reason: ${esc(a.reason || 'REDACTED')}</div>`
        : (a.text ? `<div style="margin-top:3px;color:var(--text-secondary)">${esc(a.text.slice(0, 80))}</div>` : ''));
    d.innerHTML = `<span class="an-del" title="Delete annotation">✕</span><span class="an-swatch" style="background:${a.color}"></span><span class="an-type">${ANNOT_LABELS[a.type] || a.type}</span> · p.${a.page}${stBadge}${replyCnt}${extraInfo}`;
    d.querySelector('.an-del').addEventListener('click', e => { e.stopPropagation(); removeAnnotation(a); });
    d.addEventListener('click', () => goToPage(a.page));
    box.appendChild(d);
  }
}

/* =================================================================
   Pointer interaction (pressure ink, perimeter/area measure, dynamic stamps, redaction reasons)
================================================================= */
function bindPageEvents(p, pageNum) {
  let drawing = null;
  p.container.addEventListener('pointerdown', (e) => {
    closeNotePopups();
    // Stylus / Apple Pencil palm rejection: ignore simultaneous touch palm contact while pen is active
    if (e.pointerType === 'pen') {
      state.lastPenTimestamp = Date.now();
    } else if (e.pointerType === 'touch' && state.lastPenTimestamp && (Date.now() - state.lastPenTimestamp < 650)) {
      return;
    }
    const tool = state.tool;
    if (tool === 'select' || tool === 'hand' || tool === 'nativeEdit') return;
    if (tool === 'multiselect') { startSelectDrag(p, pageNum, e); return; }
    e.preventDefault();
    let pt = clientToPdf(p, e.clientX, e.clientY);
    if (state.rulers || state.grid) {
      // Snap to 6-point grid when guides are active and Shift is held
      if (e.shiftKey) pt = { x: Math.round(pt.x / 6) * 6, y: Math.round(pt.y / 6) * 6 };
    }
    pt.p = e.pressure || 0.5;
    if (tool === 'eraser') { eraseAt(pageNum, pt); return; }
    if (tool === 'polygon') { handlePolygon(p, pageNum, pt); return; }
    if (tool === 'measure' && (state.measureMode === 'perimeter' || state.measureMode === 'area')) {
      handleMeasurePoly(p, pageNum, pt); return;
    }
    if (tool === 'stamp') {
      if (!state.pendingStamp) { pickStamp(); return; }
      const w = 150, h = 46;
      const dyn = (typeof VPCore !== 'undefined' && VPCore.Assembly)
        ? VPCore.Assembly.formatDynamicStamp(state.pendingStamp, settings.author || 'Reviewer')
        : { title: state.pendingStamp, subtitle: '' };
      addAnnotation({ type: 'rubberstamp', page: pageNum, p1: { x: pt.x - w / 2, y: pt.y + h / 2 }, p2: { x: pt.x + w / 2, y: pt.y - h / 2 }, text: dyn.title, subtitle: dyn.subtitle, color: STAMP_COLORS[state.pendingStamp] || '#c62828', opacity: 1 });
      afterTool(); return;
    }
    if (tool === 'measure') drawing = { type: 'measure', measureMode: 'distance', page: pageNum, p1: pt, p2: pt, color: state.color, strokeWidth: state.strokeWidth, opacity: 1 };
    if (tool === 'note') { const a = { type: 'note', page: pageNum, pos: pt, text: '', status: 'Open', replies: [], author: settings.author || 'Reviewer', color: state.color }; addAnnotation(a); openNotePopup(p, a); afterTool(); return; }
    if (tool === 'text' || tool === 'callout') {
      askModal(tool === 'callout' ? 'Callout text' : 'Text box', '<textarea name="t" rows="3" placeholder="Type text…"></textarea>').then(r => {
        if (r && r.t) addAnnotation({ type: tool, page: pageNum, pos: pt, tail: tool === 'callout' ? { x: pt.x - 40, y: pt.y - 40 } : null, text: r.t, fontSize: state.fontSize, color: state.color });
      });
      afterTool(); return;
    }
    if (tool === 'signature') {
      if (!state.sigImage) { openSigModal(); toast('Draw a signature, then click a page to place it'); return; }
      const w = 150, h = 150 * state.sigImage.h / state.sigImage.w;
      addAnnotation({ type: 'signature', page: pageNum, data: state.sigImage.data, p1: { x: pt.x, y: pt.y }, p2: { x: pt.x + w, y: pt.y - h }, color: '#000' });
      afterTool(); return;
    }
    if (tool === 'ink' || tool === 'highlighter') drawing = { type: tool, page: pageNum, points: [pt], color: state.color, strokeWidth: tool === 'highlighter' ? Math.max(8, state.strokeWidth * 2) : state.strokeWidth, opacity: state.opacity };
    else if (['line', 'arrow', 'rect', 'ellipse', 'cloud', 'redact'].includes(tool)) drawing = { type: tool, page: pageNum, p1: pt, p2: pt, reason: tool === 'redact' ? state.pendingRedactReason : undefined, color: state.color, strokeWidth: state.strokeWidth, opacity: state.opacity };
    if (drawing) p.container.setPointerCapture(e.pointerId);
  });
  p.container.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const pt = clientToPdf(p, e.clientX, e.clientY);
    pt.p = e.pressure || 0.5;
    if (drawing.points) drawing.points.push(pt); else drawing.p2 = pt;
    drawAnnotations(pageNum, drawing);
  });
  p.container.addEventListener('pointerup', () => {
    if (!drawing) return; const d = drawing; drawing = null;
    if (d.points && d.points.length < 2) { drawAnnotations(pageNum); return; }
    if (!d.points && Math.hypot(d.p2.x - d.p1.x, d.p2.y - d.p1.y) < 2) { drawAnnotations(pageNum); return; }
    if (d.type === 'ink' && typeof settings !== 'undefined' && settings.smoothInk) d.points = smoothPoints(d.points);
    addAnnotation(d); afterTool();
  });
  p.container.addEventListener('dblclick', () => {
    if ((state.tool === 'polygon' || state.tool === 'measure') && state.polyDraft) finishPolygon();
  });
}

/* after using a tool, revert to select unless continuous edit is on */
function afterTool() { if (!state.continuousEdit && state.tool !== 'select') setTool('select'); }

function handlePolygon(p, pageNum, pt) {
  if (!state.polyDraft || state.polyDraft.page !== pageNum) state.polyDraft = { type: 'polygon', page: pageNum, points: [], color: state.color, strokeWidth: state.strokeWidth, opacity: state.opacity, closed: true };
  state.polyDraft.points.push(pt);
  drawAnnotations(pageNum, state.polyDraft);
}
function handleMeasurePoly(p, pageNum, pt) {
  if (!state.polyDraft || state.polyDraft.page !== pageNum) {
    state.polyDraft = { type: 'measure', measureMode: state.measureMode, page: pageNum, points: [], color: state.color, strokeWidth: state.strokeWidth, opacity: 1, closed: state.measureMode === 'area' };
    toast(`Click vertices for ${state.measureMode}, double-click to finish`);
  }
  state.polyDraft.points.push(pt);
  drawAnnotations(pageNum, state.polyDraft);
}
function finishPolygon() {
  const d = state.polyDraft; state.polyDraft = null;
  const minPts = (d && d.type === 'measure' && d.measureMode === 'perimeter') ? 2 : 3;
  if (d && d.points.length >= minPts) { addAnnotation(d); afterTool(); }
  else if (d) drawAnnotations(d.page);
}

function eraseAt(pageNum, pt) {
  const tol = 8; const doc = activeDoc();
  const hits = doc.annotations.filter(a => {
    if (a.page !== pageNum) return false;
    if (a.points) return a.points.some(q => Math.hypot(q.x - pt.x, q.y - pt.y) < tol + (a.strokeWidth || 2));
    if (a.p1 && a.p2) { const x1 = Math.min(a.p1.x, a.p2.x) - tol, x2 = Math.max(a.p1.x, a.p2.x) + tol, y1 = Math.min(a.p1.y, a.p2.y) - tol, y2 = Math.max(a.p1.y, a.p2.y) + tol; return pt.x >= x1 && pt.x <= x2 && pt.y >= y1 && pt.y <= y2; }
    if (a.rects) return a.rects.some(r => pt.x >= Math.min(r.x1, r.x2) - tol && pt.x <= Math.max(r.x1, r.x2) + tol && pt.y >= Math.min(r.y1, r.y2) - tol && pt.y <= Math.max(r.y1, r.y2) + tol);
    if (a.pos) return Math.hypot(a.pos.x - pt.x, a.pos.y - pt.y) < (a.type === 'note' ? 15 : 40);
    return false;
  });
  if (hits.length) removeAnnotation(hits[hits.length - 1]);
}

/* --- rubber stamp picker (with dynamic date & reviewer stamp option) --- */
async function pickStamp() {
  const r = await askModal('Dynamic Rubber Stamp', `<label>Choose a stamp</label><select name="s">${RUBBER_STAMPS.map(s => `<option>${s}</option>`).join('')}</select><label>Custom stamp text (optional)</label><input name="custom" placeholder="Or enter custom stamp…">`);
  if (r) {
    const label = (r.custom && r.custom.trim()) ? r.custom.trim().toUpperCase() : r.s;
    state.pendingStamp = label;
    toast('Click a page to place the "' + label + '" dynamic stamp');
  }
}

/* --- measure calibration --- */
async function calibrateMeasure() {
  const curUnit = (state.measureScale && state.measureScale.unit) || 'in';
  const curPpu = (state.measureScale && state.measureScale.ppu) || 72;
  const r = await askModal('Calibrate Measurement Scale', `
    <label>Measurement Mode</label>
    <select name="mode">
      <option value="distance" ${state.measureMode === 'distance' ? 'selected' : ''}>Distance (2-point ruler)</option>
      <option value="perimeter" ${state.measureMode === 'perimeter' ? 'selected' : ''}>Perimeter (Multi-point polyline, double-click to finish)</option>
      <option value="area" ${state.measureMode === 'area' ? 'selected' : ''}>Area &amp; Perimeter (Closed polygon, double-click to finish)</option>
    </select>
    <label>PDF Points per 1 Real-World Unit (72 pt = 1 inch at 1:1 scale)</label>
    <input name="ppu" type="number" step="0.1" value="${curPpu}">
    <label>Display Unit</label>
    <select name="unit">${['in', 'cm', 'mm', 'm', 'ft', 'px'].map(u => `<option ${curUnit === u ? 'selected' : ''}>${u}</option>`).join('')}</select>
  `);
  if (r) {
    state.measureMode = r.mode || 'distance';
    state.measureScale = { ppu: Math.max(0.1, parseFloat(r.ppu) || 72), unit: r.unit || 'in' };
    document.querySelectorAll('#spMeasureOpts [data-mmode]').forEach(b => b.classList.toggle('active', b.dataset.mmode === state.measureMode));
    if (activeDoc()) state.pages.forEach((_, idx) => drawAnnotations(idx + 1));
    refreshAnnotList();
    toast(`Scale calibrated: ${state.measureScale.ppu} pt = 1 ${state.measureScale.unit} (${state.measureMode})`);
  }
}

/* --- multiselect: pick + drag an annotation with undo recording --- */
function hitTest(pageNum, pt) {
  const tol = 6; const doc = activeDoc();
  const list = doc.annotations.filter(a => a.page === pageNum);
  for (let i = list.length - 1; i >= 0; i--) {
    const a = list[i], b = annotBounds(a); if (!b) continue;
    if (pt.x >= b.x1 - tol && pt.x <= b.x2 + tol && pt.y >= b.y1 - tol && pt.y <= b.y2 + tol) return a;
  }
  return null;
}
function translateAnnot(a, dx, dy) {
  if (a.points) a.points.forEach(p => { p.x += dx; p.y += dy; });
  if (a.p1) { a.p1.x += dx; a.p1.y += dy; a.p2.x += dx; a.p2.y += dy; }
  if (a.rects) a.rects.forEach(r => { r.x1 += dx; r.x2 += dx; r.y1 += dy; r.y2 += dy; });
  if (a.pos) { a.pos.x += dx; a.pos.y += dy; }
  if (a.tail) { a.tail.x += dx; a.tail.y += dy; }
}
function startSelectDrag(p, pageNum, e) {
  const start = clientToPdf(p, e.clientX, e.clientY);
  const a = hitTest(pageNum, start);
  state.selected = a;
  drawAnnotations(pageNum);
  if (!a) { refreshAnnotList(); return; }
  let last = start, moved = false, totalDx = 0, totalDy = 0;
  p.container.setPointerCapture(e.pointerId);
  const move = (ev) => {
    const cur = clientToPdf(p, ev.clientX, ev.clientY);
    const dx = cur.x - last.x, dy = cur.y - last.y;
    translateAnnot(a, dx, dy);
    totalDx += dx; totalDy += dy;
    last = cur; moved = true;
    drawAnnotations(pageNum); if (a.type === 'note') renderNotePins(pageNum);
  };
  const up = () => {
    p.container.removeEventListener('pointermove', move);
    p.container.removeEventListener('pointerup', up);
    if (moved) {
      const doc = activeDoc();
      if (doc) { doc.undoStack.push({ action: 'move', annot: a, dx: totalDx, dy: totalDy }); doc.redoStack = []; }
      persistAnnotations(); refreshAnnotList();
    }
  };
  p.container.addEventListener('pointermove', move); p.container.addEventListener('pointerup', up);
}

/* text markup from selection */
function applyTextMarkup(kind) {
  const sel = window.getSelection(); if (!sel || sel.isCollapsed) return false;
  const extractedText = sel.toString().trim();
  const rects = Array.from(sel.getRangeAt(0).getClientRects()); if (!rects.length) return false;
  const byPage = new Map();
  for (const r of rects) {
    if (r.width < 1 || r.height < 1) continue;
    for (const p of state.pages) {
      const c = p.container.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      if (cx >= c.left && cx <= c.right && cy >= c.top && cy <= c.bottom) {
        const [x1, y1] = p.viewport.convertToPdfPoint(r.left - c.left, r.top - c.top);
        const [x2, y2] = p.viewport.convertToPdfPoint(r.right - c.left, r.bottom - c.top);
        const n = parseInt(p.container.dataset.page, 10);
        if (!byPage.has(n)) byPage.set(n, []);
        byPage.get(n).push({ x1, y1, x2, y2 }); break;
      }
    }
  }
  if (!byPage.size) return false;
  for (const [n, r] of byPage) {
    if (kind === 'redactSel') {
      const xs = r.flatMap(box => [box.x1, box.x2]), ys = r.flatMap(box => [box.y1, box.y2]);
      addAnnotation({ type: 'redact', page: n, p1: { x: Math.min(...xs), y: Math.min(...ys) }, p2: { x: Math.max(...xs), y: Math.max(...ys) }, reason: state.pendingRedactReason || 'REDACTED', extractedText, color: '#000000', opacity: 1 });
    } else {
      addAnnotation({ type: kind, page: n, rects: r, extractedText, text: extractedText, color: state.color, opacity: state.opacity });
    }
  }
  sel.removeAllRanges(); return true;
}
document.addEventListener('mouseup', () => { if (['highlight', 'underline', 'strike', 'squiggly'].includes(state.tool)) setTimeout(() => { if (applyTextMarkup(state.tool)) afterTool(); }, 10); });

/* =================================================================
   Text-selection floating popup (Xodo-style, plus redaction & flashcard)
================================================================= */
function selectionInfo() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const text = sel.toString().trim(); if (!text) return null;
  const a = sel.anchorNode; const node = a && (a.nodeType === 3 ? a.parentNode : a);
  if (!node || !$('viewer').contains(node)) return null;
  return { text, rect: sel.getRangeAt(0).getBoundingClientRect() };
}
function showSelPopup() {
  const info = selectionInfo(); if (!info) { hideSelPopup(); return; }
  const pop = $('selPopup'); pop.classList.remove('hidden');
  $('selColorDot').style.background = state.color;
  const pr = pop.getBoundingClientRect();
  let left = Math.max(8, Math.min(info.rect.left + info.rect.width / 2 - pr.width / 2, window.innerWidth - pr.width - 8));
  let top = info.rect.top - pr.height - 10; const below = top < 44;
  if (below) top = info.rect.bottom + 10;
  pop.classList.toggle('below', below);
  pop.style.left = left + 'px'; pop.style.top = top + 'px';
}
function hideSelPopup() { $('selPopup').classList.add('hidden'); }
document.addEventListener('mouseup', (e) => {
  if (e.target.closest && e.target.closest('#selPopup')) return;
  if (state.tool === 'select' || state.tool === 'hand') setTimeout(showSelPopup, 10);
});
document.addEventListener('selectionchange', () => { const s = window.getSelection(); if (!s || s.isCollapsed) hideSelPopup(); });
$('selPopup').addEventListener('mousedown', e => e.preventDefault()); // keep selection while clicking
$('selPopup').addEventListener('click', (e) => {
  const b = e.target.closest('.sp-tool'); if (!b) return;
  const act = b.dataset.sel; const text = (window.getSelection() || '').toString().trim();
  if (act === 'copy') { if (navigator.clipboard) navigator.clipboard.writeText(text); toast('Copied to clipboard'); }
  else if (['highlight', 'underline', 'strike', 'squiggly', 'redactSel'].includes(act)) { applyTextMarkup(act); window.getSelection().removeAllRanges(); if (act === 'redactSel') toast('Marked for redaction — use Burn Redact to permanently strip'); }
  else if (act === 'flashcard') {
    if (typeof createFlashcardFromText === 'function') createFlashcardFromText(text, activeDoc() ? activeDoc().currentPage : 1);
    window.getSelection().removeAllRanges();
  }
  else if (act === 'speak') { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(text)); toast('Reading selection…'); }
  else if (act === 'search') { $('searchBar').classList.remove('hidden'); const q = text.slice(0, 80); $('searchInput').value = q; runSearch(q); }
  else if (act === 'web') { window.open('https://www.google.com/search?q=' + encodeURIComponent(text.slice(0, 200)), '_blank'); }
  hideSelPopup();
});

/* =================================================================
   Auto-hide floating pills (immersive)
================================================================= */
let pillTimer = null;
function showPills() { clearTimeout(pillTimer); $('workspace').classList.remove('pills-hidden'); pillTimer = setTimeout(() => { if (activeDoc()) $('workspace').classList.add('pills-hidden'); }, 2400); }
(function initPills() {
  const w = $('viewerWrap');
  ['mousemove', 'scroll', 'pointerdown'].forEach(ev => w.addEventListener(ev, showPills, { passive: true }));
  w.addEventListener('scroll', hideSelPopup, { passive: true });
  ['pagePill', 'zoomPill'].forEach(id => { $(id).addEventListener('mouseenter', () => clearTimeout(pillTimer)); $(id).addEventListener('mouseleave', showPills); });
})();

/* =================================================================
   Tools / ribbon
================================================================= */
function setTool(tool) {
  if (state.polyDraft) finishPolygon();
  if (tool !== 'stamp') state.pendingStamp = null;
  if (tool !== 'multiselect' && state.selected) { const pg = state.selected.page; state.selected = null; drawAnnotations(pg); }
  const sameTool = state.tool === tool;
  state.tool = tool;
  const btn = document.querySelector(`#ribbon .tool[data-tool="${tool}"]`);
  document.querySelectorAll('#ribbon .tool[data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === tool));
  document.body.className = document.body.className.replace(/tool-\S+/g, '').trim();
  document.body.classList.add('tool-' + tool);
  updateToolCursor();
  // Xodo behaviour: selecting a drawing tool shows its style popup; clicking the active one re-opens it
  if (typeof hideSelPopup === 'function') hideSelPopup();
  if (DRAW_TOOLS.includes(tool) && btn) openStylePop(btn); else closeStylePop();
  if (tool === 'signature' && !state.sigImage) openSigModal();
  if (tool === 'stamp') pickStamp();
}
function updateToolCursor() {
  const selectable = ['select', 'highlight', 'underline', 'strike', 'squiggly'].includes(state.tool);
  for (const p of state.pages) p.container.classList.toggle('tool-select', selectable);
}
/* ---- Xodo-style style-preset popup ---- */
const DRAW_TOOLS = ['ink', 'highlighter', 'line', 'arrow', 'rect', 'ellipse', 'polygon', 'cloud', 'text', 'callout', 'measure', 'highlight', 'underline', 'strike', 'squiggly'];
function syncStyleUI() {
  // reflect current state into hidden legacy inputs and inline ribbon selects
  $('colorPicker').value = /^#/.test(state.color) ? state.color : '#000000';
  $('strokeWidth').value = state.strokeWidth; $('opacity').value = Math.round(state.opacity * 100);
  if ($('ribbonStrokeWidth')) $('ribbonStrokeWidth').value = String(state.strokeWidth);
  if ($('ribbonOpacity')) $('ribbonOpacity').value = String(Math.round(state.opacity * 100));
}
function buildStylePop() {
  // Basic swatches
  const sw = $('spSwatches'); sw.innerHTML = '';
  SWATCH_COLORS.forEach(c => {
    const s = document.createElement('div'); s.className = 'sp-swatch' + (c === state.color ? ' active' : ''); s.style.background = c;
    s.addEventListener('click', () => setStyleColor(c));
    sw.appendChild(s);
  });
  // inline ribbon quick swatches
  const rsw = $('ribbonSwatches');
  if (rsw) {
    rsw.innerHTML = '';
    SWATCH_COLORS.slice(0, 7).forEach(c => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'rb-swatch' + (c === state.color ? ' active' : '');
      dot.style.background = c;
      dot.title = 'Set color ' + c;
      dot.addEventListener('click', (e) => { e.stopPropagation(); setStyleColor(c); });
      rsw.appendChild(dot);
    });
  }
  // thickness chips
  const tc = $('spThick'); tc.innerHTML = '';
  THICK_CHIPS.forEach(v => { const c = document.createElement('button'); c.className = 'sp-chip' + (v === state.strokeWidth ? ' active' : ''); c.textContent = v; c.addEventListener('click', () => setStyleThick(v)); tc.appendChild(c); });
  // opacity chips
  const oc = $('spOpacity'); oc.innerHTML = '';
  OPACITY_CHIPS.forEach(v => { const c = document.createElement('button'); c.className = 'sp-chip' + (v / 100 === state.opacity ? ' active' : ''); c.textContent = v + '%'; c.addEventListener('click', () => setStyleOpacity(v / 100)); oc.appendChild(c); });
  // advanced HSL grid (14 hues x 6 lightness)
  const hsl = $('spHsl'); hsl.innerHTML = '';
  for (let l = 90; l >= 20; l -= 14) for (let h = 0; h < 14; h++) {
    const col = h === 13 ? `hsl(0,0%,${l}%)` : `hsl(${h * 28},75%,${l}%)`;
    const d = document.createElement('div'); d.style.background = col;
    d.addEventListener('click', () => setStyleColor(hslToHex(col)));
    hsl.appendChild(d);
  }
  updateStylePreview();
}
function setStyleColor(c) { state.color = c; refreshStyleActive(); updateStylePreview(); syncStyleUI(); }
function setStyleThick(v) { state.strokeWidth = v; $('spThickSlider').value = v; refreshStyleActive(); updateStylePreview(); syncStyleUI(); }
function setStyleOpacity(o) { state.opacity = o; $('spOpSlider').value = Math.round(o * 100); refreshStyleActive(); updateStylePreview(); syncStyleUI(); }
function refreshStyleActive() {
  document.querySelectorAll('#spSwatches .sp-swatch').forEach((el, i) => el.classList.toggle('active', SWATCH_COLORS[i] === state.color));
  document.querySelectorAll('#ribbonSwatches .rb-swatch').forEach((el, i) => el.classList.toggle('active', SWATCH_COLORS[i] === state.color));
  document.querySelectorAll('#spThick .sp-chip').forEach((el, i) => el.classList.toggle('active', THICK_CHIPS[i] === state.strokeWidth));
  document.querySelectorAll('#spOpacity .sp-chip').forEach((el, i) => el.classList.toggle('active', OPACITY_CHIPS[i] / 100 === state.opacity));
}
function updateStylePreview() {
  const p = $('spPreview');
  p.innerHTML = `<svg width="120" height="20"><line x1="6" y1="10" x2="114" y2="10" stroke="${state.color}" stroke-width="${state.strokeWidth}" stroke-linecap="round" opacity="${state.opacity}"/></svg>`;
}
function hslToHex(hslStr) {
  const m = hslStr.match(/hsl\((\d+),\s*(\d+)%,\s*(\d+)%\)/); if (!m) return '#000000';
  let [h, s, l] = [+m[1], +m[2] / 100, +m[3] / 100];
  const k = n => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = n => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = x => Math.round(x * 255).toString(16).padStart(2, '0');
  return '#' + to(f(0)) + to(f(8)) + to(f(4));
}
let stylePopTool = null;
function openStylePop(anchorBtn) {
  buildStylePop();
  if ($('spMeasureOpts')) $('spMeasureOpts').classList.toggle('hidden', state.tool !== 'measure');
  const pop = $('stylePop'); pop.classList.remove('hidden');
  const r = anchorBtn.getBoundingClientRect();
  pop.style.left = Math.min(r.left, window.innerWidth - 300) + 'px';
  pop.style.top = (r.bottom + 4) + 'px';
}
function closeStylePop() { $('stylePop').classList.add('hidden'); }
document.querySelectorAll('#stylePop .sp-tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('#stylePop .sp-tab').forEach(x => x.classList.toggle('active', x === t));
  $('spBasic').classList.toggle('hidden', t.dataset.sptab !== 'basic');
  $('spAdvanced').classList.toggle('hidden', t.dataset.sptab !== 'advanced');
}));
$('spThickSlider').addEventListener('input', e => setStyleThick(+e.target.value));
$('spOpSlider').addEventListener('input', e => setStyleOpacity(+e.target.value / 100));
document.addEventListener('pointerdown', e => { if (!e.target.closest('#stylePop') && !e.target.closest('#ribbon .tool')) closeStylePop(); }, true);
function buildSwatches() { /* kept for init compatibility */ buildStylePop(); }

