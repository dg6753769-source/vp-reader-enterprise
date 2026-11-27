/* ===================================================================
   VP Reader — Xodo-style PDF reader & editor
   Rendering: PDF.js | Editing/saving: pdf-lib
   Annotations stored in PDF user-space coords (origin bottom-left).
=================================================================== */
'use strict';

if (typeof pdfjsLib !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
}
window.__vprRenderStats = window.__vprRenderStats || { started: 0, completed: 0, cancelled: 0 };


/* =================================================================
   Document loading & tabs
================================================================= */
async function loadDocData(bytes, name, password) {
  const stored = new Uint8Array(bytes).slice();       // independent copy for pdf-lib
  let pdf;
  try {
    pdf = await pdfjsLib.getDocument({
      data: stored.slice(),
      password,
      cMapUrl: 'vendor/cmaps/',
      cMapPacked: true
    }).promise; // pdf.js detaches its own copy
  } catch (e) {
    if (e && e.name === 'PasswordException') {
      const r = await askModal('Password required', `<p class="hint">This PDF is protected. Enter its password to open.</p><input name="pw" type="password" placeholder="Password">`);
      if (r && r.pw) return loadDocData(bytes, name, r.pw);
      throw e;
    }
    throw e;
  }
  const fp = pdf.fingerprints ? pdf.fingerprints[0] : pdf.fingerprint;
  let annotations = [];
  try { const raw = localStorage.getItem('vpr-annots-' + fp); if (raw) annotations = JSON.parse(raw); } catch (e) {}
  let storedRec = null;
  if (typeof VPCore !== 'undefined' && VPCore.Storage) {
    storedRec = await VPCore.Storage.loadDocumentRecord(fp) || await VPCore.Storage.loadDocumentRecord(name);
    if (storedRec && Array.isArray(storedRec.annotations) && storedRec.annotations.length >= annotations.length) {
      annotations = storedRec.annotations;
    }
  }
  let flashcards = [];
  try { const fcRaw = localStorage.getItem('vpr-fc-' + fp); if (fcRaw) flashcards = JSON.parse(fcRaw); } catch (e) {}
  return {
    bytes: stored, fileName: name || 'document.pdf', pdf, fingerprint: fp,
    annotations, undoStack: [], redoStack: [], tombstones: [],
    annotIdSeq: Math.max(0, ...annotations.map(a => a.id || 0)) + 1,
    currentPage: (storedRec && storedRec.currentPage) || 1,
    extraRotation: (storedRec && storedRec.extraRotation) || 0,
    bookmarks: (storedRec && storedRec.bookmarks) || JSON.parse(localStorage.getItem('vpr-bm-' + fp) || '[]'),
    formValues: (storedRec && storedRec.formValues) || {},
    reviewStatus: localStorage.getItem('vpr-rev-' + fp) || 'In Review',
    flashcards,
    ocrTexts: {},
    semanticIndex: null,
  };
}

async function openBytes(bytes, name, skipSessionSave) {
  const existingIdx = state.docs.findIndex(d => d.fileName === name);
  if (existingIdx !== -1) {
    await activateDoc(existingIdx);
    renderTabs();
    return;
  }
  const doc = await loadDocData(bytes, name);
  state.docs.push(doc);
  addRecent(name, doc.pdf ? doc.pdf.numPages : 0);
  if (typeof VPCore !== 'undefined' && VPCore.Storage) {
    VPCore.Storage.saveDocumentRecord({
      id: doc.fingerprint, fileName: doc.fileName, bytes: doc.bytes,
      annotations: doc.annotations.map(({ _img, ...r }) => r),
      bookmarks: doc.bookmarks, formValues: doc.formValues,
      currentPage: doc.currentPage, zoomMode: state.zoomMode, viewMode: state.viewMode
    });
  }
  await activateDoc(state.docs.length - 1);
  renderTabs();
  if (!skipSessionSave && typeof saveWorkspaceSessionState === 'function') saveWorkspaceSessionState();
}
async function openFile(file) {
  if (!file) return;
  if (file.type && file.type.startsWith('image/')) {
    if (typeof convertImagesToPdf === 'function') return convertImagesToPdf([file]);
  }
  if (file.type && file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) { toast('Please choose a PDF or image file'); return; }
  await openBytes(await file.arrayBuffer(), file.name);
}

async function activateDoc(i) {
  state.active = i;
  stopTTS();
  const doc = activeDoc();
  $('home').classList.add('hidden');
  $('workspace').classList.remove('hidden');
  $('pageInput').value = doc.currentPage;
  $('pageCount').textContent = '/ ' + doc.pdf.numPages;
  document.title = doc.fileName + ' — VP Reader Enterprise';
  if ($('docReviewBadge')) {
    $('docReviewBadge').textContent = 'Status: ' + (doc.reviewStatus || 'In Review');
    $('docReviewBadge').dataset.status = doc.reviewStatus || 'In Review';
  }
  if (state.compare) closeCompare();
  await buildViewer();
  if (settings.rememberPage) {
    const lp = +localStorage.getItem('vpr-lastpage-' + doc.fingerprint) || doc.currentPage;
    if (lp > 1 && lp <= doc.pdf.numPages) goToPage(lp);
  }
  buildThumbnails();
  buildOutline();
  refreshAnnotList();
  refreshBookmarks();
  if (typeof refreshStudyDeckUI === 'function') refreshStudyDeckUI();
  if (typeof refreshCryptoSigBadge === 'function') refreshCryptoSigBadge(doc);
  renderTabs();
  cacheHomeThumb(doc);
  showChrome(); scheduleHide(2200); showPills();
  if (typeof saveWorkspaceSessionState === 'function') saveWorkspaceSessionState();
}

function closeDoc(i) {
  const doc = state.docs[i];
  persistAnnotations(doc);
  state.docs.splice(i, 1);
  if (typeof saveWorkspaceSessionState === 'function') saveWorkspaceSessionState();
  if (!state.docs.length) { state.active = -1; goHome(); renderTabs(); return; }
  if (state.active >= state.docs.length) state.active = state.docs.length - 1;
  else if (i < state.active) state.active--;
  activateDoc(state.active);
}

function renderTabs() {
  const strip = $('tabsInner');
  if (!strip) return;
  strip.innerHTML = '';
  state.docs.forEach((d, i) => {
    const t = document.createElement('div');
    const isModified = (Array.isArray(d.annotations) && d.annotations.length > 0) || (Array.isArray(d.undoStack) && d.undoStack.length > 0);
    t.className = 'doctab' + (i === state.active ? ' active' : '') + (isModified ? ' modified' : '');
    t.title = d.fileName + (d.pdf ? ` (${d.pdf.numPages} pages)` : '');
    t.innerHTML = `<span class="dot" data-icon="file"></span><span class="tt">${esc(d.fileName)}</span><span class="unsaved-dot" title="Contains annotations / edits"></span><span class="tx" title="Close tab">✕</span>`;
    t.querySelector('.tt').addEventListener('click', () => { if (i !== state.active) activateDoc(i); });
    t.querySelector('.dot').addEventListener('click', () => { if (i !== state.active) activateDoc(i); });
    t.querySelector('.tx').addEventListener('click', (e) => { e.stopPropagation(); closeDoc(i); });
    strip.appendChild(t);
  });
  applyIcons(strip);
}

function goHome() {
  $('workspace').classList.add('hidden');
  $('home').classList.remove('hidden');
  renderRecent();
}

/* recents (names + metadata + pins + IndexedDB thumbnail cache) */
let _thumbCache = {};
function getRecent() { return JSON.parse(localStorage.getItem('vpr-recent') || '[]'); }
function getThumbs() { return _thumbCache; }
async function hydrateThumbsFromStorage() {
  let legacy = {};
  try {
    const raw = localStorage.getItem('vpr-thumbs');
    if (raw) { legacy = JSON.parse(raw); localStorage.removeItem('vpr-thumbs'); }
  } catch (_) {}
  if (typeof VPCore !== 'undefined' && VPCore.Storage && VPCore.Storage.loadAllThumbnails) {
    const idbThumbs = await VPCore.Storage.loadAllThumbnails();
    _thumbCache = { ...legacy, ...idbThumbs };
    if (Object.keys(legacy).length) await VPCore.Storage.saveThumbnailsMap(_thumbCache);
  } else {
    _thumbCache = legacy;
  }
  if ($('home') && !$('home').classList.contains('hidden')) renderRecent();
}
function getRecentMeta() { try { return JSON.parse(localStorage.getItem('vpr-recent-meta') || '{}'); } catch (e) { return {}; } }
function getPinnedRecents() { try { return JSON.parse(localStorage.getItem('vpr-pinned') || '[]'); } catch (e) { return []; } }
function togglePinRecent(name) {
  const pins = new Set(getPinnedRecents());
  if (pins.has(name)) pins.delete(name); else pins.add(name);
  localStorage.setItem('vpr-pinned', JSON.stringify([...pins]));
  renderRecent();
}
function addRecent(name, pagesCount) {
  let r = [name, ...getRecent().filter(x => x !== name)].slice(0, 24);
  localStorage.setItem('vpr-recent', JSON.stringify(r));
  const meta = getRecentMeta();
  meta[name] = {
    pages: pagesCount || (meta[name] && meta[name].pages) || 0,
    openedAt: Date.now()
  };
  try { localStorage.setItem('vpr-recent-meta', JSON.stringify(meta)); } catch (_) {}
}
/* render first page → cache thumbnail in IndexedDB via VPCore.Storage */
async function cacheHomeThumb(doc) {
  try {
    const page = await doc.pdf.getPage(1);
    const vp = page.getViewport({ scale: 220 / page.getViewport({ scale: 1 }).width });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    const dataUrl = c.toDataURL('image/jpeg', 0.55);
    _thumbCache[doc.fileName] = dataUrl;
    const recent = getRecent();
    Object.keys(_thumbCache).forEach(k => { if (!recent.includes(k)) delete _thumbCache[k]; });
    if (typeof VPCore !== 'undefined' && VPCore.Storage && VPCore.Storage.saveThumbnailsMap) {
      await VPCore.Storage.saveThumbnailsMap(_thumbCache);
    }
  } catch (e) {}
}

let homeSelecting = false; const homeSel = new Set();
let homeView = localStorage.getItem('vpr-homeview') || 'small';

function formatRecentDate(ts) {
  if (!ts) return 'Local';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function renderRecent() {
  const grid = $('recentGrid');
  if (!grid) return;
  grid.className = homeView;
  const filterQ = ($('homeRecentFilter') && $('homeRecentFilter').value || '').toLowerCase().trim();
  const rawList = getRecent();
  const thumbs = getThumbs();
  const metaMap = getRecentMeta();
  const pinnedSet = new Set(getPinnedRecents());

  if (!rawList.length) {
    grid.innerHTML = '<div class="recent-empty">No recent documents yet. Drag &amp; drop a PDF above, click <b>Open PDF</b>, or select <b>Load Sample PDF</b> in the sidebar to begin.</div>';
    return;
  }

  const sorted = [...rawList].sort((a, b) => (pinnedSet.has(b) ? 1 : 0) - (pinnedSet.has(a) ? 1 : 0));
  const filtered = filterQ ? sorted.filter(n => n.toLowerCase().includes(filterQ)) : sorted;

  if (!filtered.length) {
    grid.innerHTML = `<div class="recent-empty">No recent documents matching "<b>${esc(filterQ)}</b>".</div>`;
    return;
  }

  grid.innerHTML = '';
  filtered.forEach(name => {
    const isPinned = pinnedSet.has(name);
    const m = metaMap[name] || {};
    const c = document.createElement('div');
    c.className = 'recent-card' + (homeSel.has(name) ? ' selected' : '') + (isPinned ? ' pinned' : '');
    c.title = name;
    const t = thumbs[name];
    const pagesLabel = m.pages ? `${m.pages} pg${m.pages > 1 ? 's' : ''}` : 'PDF';
    const timeLabel = formatRecentDate(m.openedAt);
    c.innerHTML = `
      <div class="recent-thumb">
        ${t ? `<img src="${t}" alt="">` : '<span class="ph" data-icon="file"></span>'}
        <div class="card-actions">
          <button class="card-act-btn pin-btn ${isPinned ? 'pinned' : ''}" data-cardact="pin" title="${isPinned ? 'Unpin document' : 'Pin to top'}">📌</button>
          <button class="card-act-btn" data-cardact="remove" title="Remove from recent list">✕</button>
        </div>
        <span class="badge"><span data-icon="save" style="font-size:9px"></span>${isPinned ? 'Pinned · ' : ''}OPFS/IDB</span>
      </div>
      <div class="recent-info">
        <div class="recent-name" title="${esc(name)}">${esc(name)}</div>
        <div class="recent-meta"><span>${esc(pagesLabel)}</span><span>${esc(timeLabel)}</span></div>
      </div>
      <span class="sel-check" data-icon="check"></span>`;
    c.addEventListener('click', async (ev) => {
      const actBtn = ev.target.closest && ev.target.closest('[data-cardact]');
      if (actBtn) {
        ev.stopPropagation();
        const act = actBtn.dataset.cardact;
        if (act === 'pin') { togglePinRecent(name); toast(isPinned ? `Unpinned "${name}"` : `Pinned "${name}" to top`); }
        else if (act === 'remove') { removeFromRecent([name]); renderRecent(); toast(`Removed "${name}" from recents`); }
        return;
      }
      if (homeSelecting) { const on = homeSel.has(name); on ? homeSel.delete(name) : homeSel.add(name); c.classList.toggle('selected', !on); updateSelCount(); return; }
      const openIdx = state.docs.findIndex(d => d.fileName === name);
      if (openIdx !== -1) { await activateDoc(openIdx); return; }
      if (typeof VPCore !== 'undefined' && VPCore.Storage) {
        const rec = await VPCore.Storage.loadDocumentRecord(name);
        if (rec && rec.bytes && rec.bytes.byteLength) {
          toast('Restoring "' + name + '" from local OPFS/IndexedDB…');
          await openBytes(rec.bytes, rec.fileName || name);
          return;
        }
      }
      if (name === 'sample.pdf') {
        try { const res = await fetch('sample.pdf'); if (res.ok) { await openBytes(await res.arrayBuffer(), 'sample.pdf'); return; } } catch (_) {}
      }
      toast('Cached binary not found for "' + name + '" — select file to open');
      $('fileInput').click();
    });
    grid.appendChild(c);
  });
  applyIcons(grid);
}
function updateSelCount() { $('selCount').textContent = homeSel.size + ' selected'; }
function enterSelect() { homeSelecting = true; homeSel.clear(); $('home').classList.add('selecting'); $('homeTools').classList.add('hidden'); $('homeSelTools').classList.remove('hidden'); updateSelCount(); renderRecent(); }
function exitSelect() { homeSelecting = false; homeSel.clear(); $('home').classList.remove('selecting'); $('homeTools').classList.remove('hidden'); $('homeSelTools').classList.add('hidden'); renderRecent(); }
function removeFromRecent(names) {
  const set = new Set(names);
  localStorage.setItem('vpr-recent', JSON.stringify(getRecent().filter(n => !set.has(n))));
  localStorage.setItem('vpr-pinned', JSON.stringify(getPinnedRecents().filter(n => !set.has(n))));
  names.forEach(n => delete _thumbCache[n]);
  if (typeof VPCore !== 'undefined' && VPCore.Storage && VPCore.Storage.saveThumbnailsMap) {
    VPCore.Storage.saveThumbnailsMap(_thumbCache);
  }
  const meta = getRecentMeta(); names.forEach(n => delete meta[n]); localStorage.setItem('vpr-recent-meta', JSON.stringify(meta));
}
function homeMoreAction(act) {
  if (act === 'removeAll') {
    if (getRecent().length && confirm('Remove all recent documents from the list?')) {
      localStorage.setItem('vpr-recent', '[]');
      _thumbCache = {};
      if (typeof VPCore !== 'undefined' && VPCore.Storage && VPCore.Storage.saveThumbnailsMap) VPCore.Storage.saveThumbnailsMap({});
      exitSelect();
      toast('Recent list cleared');
    }
  }
  else if (act === 'clear') { homeSel.clear(); document.querySelectorAll('.recent-card.selected').forEach(c => c.classList.remove('selected')); updateSelCount(); }
  else if (act === 'info') { const names = homeSel.size ? [...homeSel] : getRecent(); toast(names.length + ' document(s) · ' + (homeSel.size ? [...homeSel][0] : 'recent list')); }
  closeMenus();
}

/* =================================================================
   Viewer build & rendering
================================================================= */
async function computeScale() {
  const doc = activeDoc();
  const zm = state.zoomMode;
  if (zm !== 'fit-width' && zm !== 'fit-page') { state.scale = parseFloat(zm); return; }
  const page = await doc.pdf.getPage(doc.currentPage);
  const vp = page.getViewport({ scale: 1, rotation: (page.rotate + doc.extraRotation) % 360 });
  const wrap = $('viewerWrap');
  const availW = wrap.clientWidth - 44, availH = wrap.clientHeight - 60;
  state.scale = zm === 'fit-width' ? availW / vp.width : Math.min(availW / vp.width, availH / vp.height);
}

async function buildViewer() {
  const doc = activeDoc();
  if (!doc) return;
  await computeScale();
  updateZoomLabel();
  const viewer = $('viewer');
  // Cancel any in-flight render tasks before rebuilding
  if (state.pages && state.pages.length) {
    state.pages.forEach(p => {
      if (p.renderTask && p.renderTask.cancel) {
        try { p.renderTask.cancel(); window.__vprRenderStats.cancelled++; } catch (_) {}
      }
    });
  }
  viewer.innerHTML = '';
  const horiz = state.viewMode === 'horizontal';
  viewer.classList.toggle('facing', state.viewMode === 'facing');
  viewer.classList.toggle('book', state.viewMode === 'book');
  viewer.classList.toggle('horizontal', horiz);
  $('viewerWrap').classList.toggle('horizontal', horiz);
  if (io) io.disconnect();
  state.pages = [];
  io = new IntersectionObserver(onIntersect, { root: $('viewerWrap'), rootMargin: horiz ? '0px 1000px' : '900px 0px' });

  // Enterprise virtualization: obtain page 1 geometry once so 500+ page docs mount instantaneously
  const firstPage = await doc.pdf.getPage(1);
  const defaultVp = firstPage.getViewport({ scale: state.scale, rotation: (firstPage.rotate + doc.extraRotation) % 360 });
  const isDark = document.body.classList.contains('dark');
  const frag = document.createDocumentFragment();

  for (let i = 1; i <= doc.pdf.numPages; i++) {
    const pageObj = i === 1 ? firstPage : null;
    const viewport = defaultVp;
    const container = document.createElement('div');
    container.className = 'page-container tool-select'
      + (isDark ? ' invert' : '')
      + (state.grid ? ' show-grid' : '')
      + (settings.paperTint && settings.paperTint !== '#ffffff' ? ' custom-tinted' : '');
    container.dataset.page = i;
    container.style.width = viewport.width + 'px';
    container.style.height = viewport.height + 'px';
    const canvas = document.createElement('canvas'); canvas.className = 'pdf-canvas';
    const textDiv = document.createElement('div'); textDiv.className = 'textLayer';
    const annotCanvas = document.createElement('canvas'); annotCanvas.className = 'annot-canvas';
    container.append(canvas, textDiv, annotCanvas);
    frag.appendChild(container);
    const pEntry = { page: pageObj, pageNum: i, container, canvas, textDiv, annotCanvas, viewport, rendered: false, rendering: false, renderTask: null, textItems: null };
    state.pages.push(pEntry);
    bindPageEvents(pEntry, i);
  }
  viewer.appendChild(frag);
  state.pages.forEach(p => io.observe(p.container));
  applyViewMode();
  updateToolCursor();
}

function onIntersect(entries) {
  for (const e of entries) {
    const n = parseInt(e.target.dataset.page, 10);
    if (e.isIntersecting) {
      renderPage(n);
    }
  }
  recycleDistantCanvases();
}

function recycleDistantCanvases() {
  const doc = activeDoc();
  if (!doc || state.pages.length <= 24) return;
  const cur = doc.currentPage;
  for (let i = 0; i < state.pages.length; i++) {
    const p = state.pages[i];
    if (p.rendered && Math.abs((i + 1) - cur) > 15) {
      p.canvas.width = 1; p.canvas.height = 1;
      p.rendered = false;
    }
  }
}

async function renderPage(n) {
  const doc = activeDoc();
  const p = state.pages[n - 1];
  if (!doc || !p || p.rendered || p.rendering) return;
  p.rendering = true;
  try {
    if (!p.page) p.page = await doc.pdf.getPage(n);
    p.viewport = p.page.getViewport({ scale: state.scale, rotation: (p.page.rotate + doc.extraRotation) % 360 });
    const dpr = window.devicePixelRatio || 1, vp = p.viewport;
    p.container.style.width = vp.width + 'px';
    p.container.style.height = vp.height + 'px';
    p.canvas.width = Math.floor(vp.width * dpr); p.canvas.height = Math.floor(vp.height * dpr);
    p.canvas.style.width = vp.width + 'px'; p.canvas.style.height = vp.height + 'px';
    window.__vprRenderStats.started++;
    p.renderTask = p.page.render({ canvasContext: p.canvas.getContext('2d'), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null });
    await p.renderTask.promise;
    window.__vprRenderStats.completed++;
    p.renderTask = null;
    await renderTextLayer(p, n);
    drawAnnotations(n); renderNotePins(n);
    await renderFormLayer(p);
    p.rendered = true; p.rendering = false;
    if (state.search.query) highlightSearchOnPage(n);
  } catch (err) {
    p.rendering = false;
    p.renderTask = null;
  }
}

const measureCtx = document.createElement('canvas').getContext('2d');
async function renderTextLayer(p, pageNum) {
  const doc = activeDoc();
  const tc = await p.page.getTextContent();
  let items = tc.items || [];
  // Merge OCR text layer items if On-Device OCR was executed on this page
  if (doc && doc.ocrTexts && Array.isArray(doc.ocrTexts[pageNum]) && doc.ocrTexts[pageNum].length) {
    items = [...items, ...doc.ocrTexts[pageNum]];
  }
  p.textItems = items;
  const frag = document.createDocumentFragment();
  items.forEach((item, idx) => {
    if (!item.str) return;
    const tx = pdfjsLib.Util.transform(p.viewport.transform, item.transform);
    const fh = Math.hypot(tx[2], tx[3]); if (fh <= 0) return;
    const span = document.createElement('span');
    span.textContent = item.str; span.dataset.idx = idx;
    const angle = Math.atan2(tx[1], tx[0]);
    span.style.left = tx[4] + 'px'; span.style.top = (tx[5] - fh) + 'px';
    span.style.fontSize = fh + 'px'; span.style.fontFamily = 'sans-serif';
    measureCtx.font = fh + 'px sans-serif';
    const measured = measureCtx.measureText(item.str).width, target = (item.width || (item.str.length * fh * 0.5)) * p.viewport.scale;
    let t = ''; if (angle) t += `rotate(${angle}rad) `;
    if (measured > 0 && target > 0) t += `scaleX(${target / measured})`;
    if (t) span.style.transform = t;
    span.addEventListener('click', (ev) => {
      if (state.tool !== 'nativeEdit') return;
      ev.stopPropagation();
      openNativeTextRunEditor(p, pageNum, item, idx, span);
    });
    frag.appendChild(span);
  });
  p.textDiv.innerHTML = ''; p.textDiv.appendChild(frag);
}

/* --- interactive AcroForm fields --- */
async function renderFormLayer(p) {
  const doc = activeDoc();
  let layer = p.container.querySelector('.form-layer'); if (layer) layer.remove();
  let anns; try { anns = await p.page.getAnnotations(); } catch (e) { return; }
  const widgets = anns.filter(a => a.subtype === 'Widget' && a.fieldType);
  if (!widgets.length) return;
  layer = document.createElement('div'); layer.className = 'form-layer';
  widgets.forEach(a => {
    const r = a.rect;
    const v1 = p.viewport.convertToViewportPoint(r[0], r[1]), v2 = p.viewport.convertToViewportPoint(r[2], r[3]);
    const x = Math.min(v1[0], v2[0]), y = Math.min(v1[1], v2[1]), w = Math.abs(v2[0] - v1[0]), h = Math.abs(v2[1] - v1[1]);
    let el;
    const stored = doc.formValues[a.fieldName];
    if (a.fieldType === 'Tx') { el = document.createElement(a.multiLine ? 'textarea' : 'input'); el.value = stored != null ? stored : (a.fieldValue || ''); }
    else if (a.fieldType === 'Btn' && a.checkBox) { el = document.createElement('input'); el.type = 'checkbox'; el.checked = stored != null ? stored : (!!a.fieldValue && a.fieldValue !== 'Off'); }
    else if (a.fieldType === 'Ch') { el = document.createElement('select'); (a.options || []).forEach(o => { const op = document.createElement('option'); op.value = o.exportValue != null ? o.exportValue : o.displayValue; op.textContent = o.displayValue; el.appendChild(op); }); el.value = stored != null ? stored : (a.fieldValue || ''); }
    else return;
    el.className = 'form-field'; el.dataset.field = a.fieldName;
    Object.assign(el.style, { position: 'absolute', left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px', fontSize: Math.min(h * 0.7, 14) + 'px' });
    const upd = () => { doc.formValues[a.fieldName] = el.type === 'checkbox' ? el.checked : el.value; };
    el.addEventListener('input', upd); el.addEventListener('change', upd);
    layer.appendChild(el);
  });
  p.container.appendChild(layer);
  if (!doc._hasForms) { doc._hasForms = true; toast('This PDF has fillable form fields — type into them, then Actions ▸ Fill & save'); }
}
async function saveWithForms() {
  const doc = activeDoc(); const { PDFDocument } = PDFLib;
  const out = await PDFDocument.load(doc.bytes, { ignoreEncryption: true });
  let form; try { form = out.getForm(); } catch (e) { toast('No form in this PDF'); return; }
  Object.entries(doc.formValues).forEach(([name, val]) => {
    try {
      if (typeof val === 'boolean') { const f = form.getCheckBox(name); val ? f.check() : f.uncheck(); }
      else { try { form.getTextField(name).setText(String(val)); } catch (e) { try { form.getDropdown(name).select(String(val)); } catch (_) { try { form.getRadioGroup(name).select(String(val)); } catch (__) {} } } }
    } catch (e) {}
  });
  downloadBytes(await out.save(), doc.fileName.replace(/\.pdf$/i, '') + '-filled.pdf');
  toast('Form filled & saved ✔');
}

/* view modes */
function applyViewMode() {
  const doc = activeDoc();
  if (!doc) return;
  const single = state.viewMode === 'single';
  state.pages.forEach((p, i) => {
    p.container.style.display = single && (i + 1) !== doc.currentPage ? 'none' : '';
    p.container.classList.toggle('show-grid', !!state.grid);
  });
  $('viewer').classList.toggle('facing', state.viewMode === 'facing');
  $('viewer').classList.toggle('book', state.viewMode === 'book');
  $('viewer').classList.toggle('horizontal', state.viewMode === 'horizontal');
  $('viewerWrap').classList.toggle('horizontal', state.viewMode === 'horizontal');
  if ($('rulerTop')) $('rulerTop').classList.toggle('hidden', !state.rulers);
  if ($('rulerLeft')) $('rulerLeft').classList.toggle('hidden', !state.rulers);
}

/* coordinate conversion */
function clientToPdf(p, cx, cy) { const r = p.container.getBoundingClientRect(); const [x, y] = p.viewport.convertToPdfPoint(cx - r.left, cy - r.top); return { x, y }; }
function pdfToView(p, x, y) { const [vx, vy] = p.viewport.convertToViewportPoint(x, y); return { x: vx, y: vy }; }

/* =================================================================
   Navigation / zoom / rotation
================================================================= */
function goToPage(n) {
  const doc = activeDoc(); if (!doc) return;
  n = Math.max(1, Math.min(doc.pdf.numPages, n));
  doc.currentPage = n; $('pageInput').value = n;
  if (settings.rememberPage) localStorage.setItem('vpr-lastpage-' + doc.fingerprint, n);
  $('btnBookmark').classList.toggle('active', doc.bookmarks.includes(n));
  if (state.viewMode === 'single') { applyViewMode(); renderPage(n); $('viewerWrap').scrollTop = 0; }
  else { const p = state.pages[n - 1]; if (p) p.container.scrollIntoView(state.viewMode === 'horizontal' ? { inline: 'center', block: 'nearest', behavior: 'auto' } : { block: 'start', behavior: 'auto' }); }
  markCurrentThumb();
  recycleDistantCanvases();
  if (typeof isMobile === 'function' && isMobile() && $('sidebar').classList.contains('open')) { $('sidebar').classList.remove('open'); $('sidebarBackdrop').classList.remove('show'); }
}
function updateZoomLabel() {
  const txt = Math.round(state.scale * 100) + '%';
  $('zoomLabel').textContent = txt;
  if ($('cmdZoomLabel')) $('cmdZoomLabel').textContent = txt;
}
async function setZoom(mode) {
  if (!activeDoc()) return;
  state.zoomMode = mode;
  const keep = activeDoc().currentPage;
  await buildViewer(); goToPage(keep);
}

/* =================================================================
   Sidebar (Virtualized Thumbnails + Outline + Auto-Outline Generator)
================================================================= */
async function buildThumbnails() {
  const box = $('thumbs'); box.innerHTML = ''; const doc = activeDoc();
  if (!doc) return;
  if (thumbIo) thumbIo.disconnect();
  thumbIo = new IntersectionObserver(async (entries) => {
    for (const ent of entries) {
      if (!ent.isIntersecting) continue;
      const d = ent.target;
      if (d.dataset.rendered) continue;
      d.dataset.rendered = '1';
      const pageNum = parseInt(d.dataset.page, 10);
      try {
        const page = await doc.pdf.getPage(pageNum);
        const vp = page.getViewport({ scale: 150 / page.getViewport({ scale: 1 }).width, rotation: (page.rotate + doc.extraRotation) % 360 });
        const c = d.querySelector('canvas');
        c.width = vp.width; c.height = vp.height;
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      } catch (_) {}
    }
  }, { root: box, rootMargin: '250px 0px' });

  const frag = document.createDocumentFragment();
  for (let i = 1; i <= doc.pdf.numPages; i++) {
    const d = document.createElement('div'); d.className = 'thumb'; d.dataset.page = i;
    const c = document.createElement('canvas'); c.width = 150; c.height = 200;
    d.append(c);
    const l = document.createElement('div'); l.className = 'tlabel'; l.textContent = i; d.append(l);
    d.addEventListener('click', () => goToPage(i));
    frag.appendChild(d);
  }
  box.appendChild(frag);
  box.querySelectorAll('.thumb').forEach(d => thumbIo.observe(d));
  markCurrentThumb();
}
function markCurrentThumb() { if (!activeDoc()) return; document.querySelectorAll('.thumb').forEach(t => t.classList.toggle('current', parseInt(t.dataset.page, 10) === activeDoc().currentPage)); }

async function buildOutline() {
  const box = $('outline'); box.innerHTML = ''; const doc = activeDoc();
  if (!doc) return;
  const outline = await doc.pdf.getOutline();
  if (!outline || !outline.length) {
    box.innerHTML = `<div class="panel-empty">No embedded outline in this PDF.<br><button id="btnAutoOutline" class="primary-sm" style="margin-top:8px">✨ Auto-Generate Outline from Headings</button></div>`;
    const btn = $('btnAutoOutline');
    if (btn) btn.addEventListener('click', generateAutoOutlineUI);
    return;
  }
  const add = (items, depth) => { for (const it of items) {
    const d = document.createElement('div'); d.className = 'ol-item'; d.style.paddingLeft = (6 + depth * 14) + 'px'; d.textContent = it.title;
    d.addEventListener('click', async () => { try { let dest = it.dest; if (typeof dest === 'string') dest = await doc.pdf.getDestination(dest); if (dest) goToPage(await doc.pdf.getPageIndex(dest[0]) + 1); } catch (e) {} });
    box.appendChild(d); if (it.items && it.items.length) add(it.items, depth + 1);
  } };
  add(outline, 0);
}

async function generateAutoOutlineUI() {
  const doc = activeDoc(); if (!doc) return;
  const box = $('outline');
  box.innerHTML = '<div class="panel-empty">Scanning typography for headings…</div>';
  const pagesItems = await collectDocumentTextItems(doc);
  const headings = (typeof VPCore !== 'undefined' && VPCore.Search)
    ? VPCore.Search.generateAutoOutline(pagesItems)
    : [];
  if (!headings.length) {
    box.innerHTML = '<div class="panel-empty">No distinct typographic headings found. Run On-Device OCR first if scanned.</div>';
    return;
  }
  box.innerHTML = '';
  headings.forEach(h => {
    const d = document.createElement('div'); d.className = 'ol-item';
    d.style.paddingLeft = (6 + (h.level - 1) * 12) + 'px';
    d.innerHTML = `<span>${esc(h.title)}</span> <span style="float:right;color:var(--muted);font-size:11px">p.${h.page}</span>`;
    d.addEventListener('click', () => goToPage(h.page));
    box.appendChild(d);
  });
  toast(`Auto-generated ${headings.length} outline heading(s) ✔`);
}

async function collectDocumentTextItems(doc) {
  doc = doc || activeDoc(); if (!doc) return [];
  const out = [];
  for (let n = 1; n <= doc.pdf.numPages; n++) {
    const p = (doc === activeDoc() && state.pages[n - 1]) ? state.pages[n - 1] : null;
    let items = p && p.textItems;
    if (!items) {
      const page = (p && p.page) ? p.page : await doc.pdf.getPage(n);
      items = (await page.getTextContent()).items || [];
      if (doc.ocrTexts && doc.ocrTexts[n]) items = [...items, ...doc.ocrTexts[n]];
      if (p) p.textItems = items;
    }
    out.push({ pageNumber: n, items });
  }
  return out;
}

function refreshBookmarks() {
  const box = $('bookmarks'); const doc = activeDoc();
  if (!box || !doc) return;
  if (!doc.bookmarks.length) {
    box.innerHTML = `<div class="panel-empty">No saved bookmarks in this document.<br><button id="btnEmptyAddBookmark" class="primary-sm" style="margin-top:8px">🔖 Bookmark Page ${doc.currentPage}</button></div>`;
    const btn = $('btnEmptyAddBookmark');
    if (btn) btn.addEventListener('click', () => $('btnBookmark') && $('btnBookmark').click());
    return;
  }
  box.innerHTML = '';
  doc.bookmarks.sort((a, b) => a - b).forEach(pg => {
    const d = document.createElement('div'); d.className = 'ol-item'; d.textContent = '🔖 Page ' + pg;
    d.addEventListener('click', () => goToPage(pg));
    box.appendChild(d);
  });
}

/* =================================================================
   Search (Regex, Case Sensitive, Whole Word, Multi-Doc & Snippet Previews)
================================================================= */
async function runSearch(query) {
  clearSearchHighlights();
  const opts = {
    caseSensitive: !!state.search.caseSensitive,
    wholeWord: !!state.search.wholeWord,
    regex: !!state.search.regex,
    allDocs: !!state.search.allDocs
  };
  state.search = { ...opts, query, matches: [], index: -1 };
  const doc = activeDoc();
  const snipBox = $('searchSnippets');
  if (!query || !doc) {
    $('searchStatus').textContent = '';
    if (snipBox) { snipBox.innerHTML = ''; snipBox.classList.add('hidden'); }
    return;
  }

  const docsToSearch = opts.allDocs ? state.docs : [doc];
  for (let di = 0; di < docsToSearch.length; di++) {
    const d = docsToSearch[di];
    const docIdx = state.docs.indexOf(d);
    const pagesItems = await collectDocumentTextItems(d);
    if (typeof VPCore !== 'undefined' && VPCore.Search) {
      const mList = VPCore.Search.searchDocumentPages(pagesItems, query, opts, d.fileName);
      mList.forEach(m => state.search.matches.push({ ...m, docIndex: docIdx }));
    }
  }

  $('searchStatus').textContent = state.search.matches.length ? `0/${state.search.matches.length}` : 'No matches';
  for (let n = 1; n <= doc.pdf.numPages; n++) if (state.pages[n - 1] && state.pages[n - 1].rendered) highlightSearchOnPage(n);
  renderSearchSnippets();
  if (state.search.matches.length) gotoMatch(0);
}

function renderSearchSnippets() {
  const snipBox = $('searchSnippets');
  if (!snipBox) return;
  const M = state.search.matches;
  if (!M.length) { snipBox.innerHTML = ''; snipBox.classList.add('hidden'); return; }
  snipBox.classList.remove('hidden');
  snipBox.innerHTML = '';
  M.slice(0, 60).forEach((m, idx) => {
    const item = document.createElement('div');
    item.className = 'snip-item' + (idx === state.search.index ? ' active' : '');
    const docPrefix = state.search.allDocs ? `${esc(m.docName)} · ` : '';
    item.innerHTML = `<span>${esc(m.snippet || m.matchText || '')}</span><span class="snip-meta">${docPrefix}p.${m.page}</span>`;
    item.addEventListener('click', () => gotoMatch(idx));
    snipBox.appendChild(item);
  });
}

function highlightSearchOnPage(n) {
  const p = state.pages[n - 1];
  if (!p || !p.textItems) return;
  const matches = state.search.matches.filter(m => m.page === n && (m.docIndex == null || m.docIndex === state.active));
  p.textDiv.querySelectorAll('span[data-idx]').forEach(span => {
    const idx = parseInt(span.dataset.idx, 10);
    const ms = matches.filter(m => m.itemIdx === idx);
    const str = p.textItems[idx] ? p.textItems[idx].str : '';
    if (!ms.length) { if (span.querySelector('.search-hl')) span.textContent = str; return; }
    let html = '', last = 0;
    for (const m of ms.sort((a, b) => a.start - b.start)) { const gi = state.search.matches.indexOf(m); html += esc(str.slice(last, m.start)) + `<span class="search-hl" data-mi="${gi}">${esc(str.slice(m.start, m.start + m.len))}</span>`; last = m.start + m.len; }
    html += esc(str.slice(last)); span.innerHTML = html;
  });
  markCurrentMatch();
}
function clearSearchHighlights() { for (const p of state.pages) { if (!p.textDiv || !p.textItems) continue; p.textDiv.querySelectorAll('span[data-idx]').forEach(span => { if (span.querySelector('.search-hl')) span.textContent = p.textItems[parseInt(span.dataset.idx, 10)].str; }); } }
function markCurrentMatch() {
  document.querySelectorAll('.search-hl').forEach(el => el.classList.toggle('current', parseInt(el.dataset.mi, 10) === state.search.index));
  document.querySelectorAll('#searchSnippets .snip-item').forEach((el, idx) => el.classList.toggle('active', idx === state.search.index));
}
async function gotoMatch(i) {
  const M = state.search.matches; if (!M.length) return;
  state.search.index = ((i % M.length) + M.length) % M.length;
  const m = M[state.search.index];
  $('searchStatus').textContent = `${state.search.index + 1}/${M.length}`;
  if (m.docIndex != null && m.docIndex !== state.active) {
    await activateDoc(m.docIndex);
  }
  goToPage(m.page); await renderPage(m.page); highlightSearchOnPage(m.page); markCurrentMatch();
  const el = document.querySelector(`.search-hl[data-mi="${state.search.index}"]`); if (el) el.scrollIntoView({ block: 'center' });
}

/* =================================================================
   Signature
================================================================= */
let sigMode = 'draw', sigUploaded = null;
function openSigModal() {
  const modal = $('sigModal'); modal.classList.remove('hidden');
  const c = $('sigCanvas'), ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height); ctx.lineWidth = 2.5; ctx.lineCap = ctx.lineJoin = 'round'; ctx.strokeStyle = '#12245e';
  let down = false, drew = false;
  const pos = e => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]; };
  c.onpointerdown = e => { down = true; drew = true; ctx.beginPath(); ctx.moveTo(...pos(e)); c.setPointerCapture(e.pointerId); };
  c.onpointermove = e => { if (down) { ctx.lineTo(...pos(e)); ctx.stroke(); } };
  c.onpointerup = () => down = false;
  $('sigClear').onclick = () => { ctx.clearRect(0, 0, c.width, c.height); drew = false; $('sigTypeInput').value = ''; $('sigTypePreview').textContent = ''; sigUploaded = null; $('sigUploadPreview').src = ''; };
  $('sigCancel').onclick = () => modal.classList.add('hidden');
  $('sigTypeInput').oninput = e => $('sigTypePreview').textContent = e.target.value;
  $('sigUploadBtn').onclick = () => $('sigUploadInput').click();
  $('sigDone').onclick = () => {
    let img = null;
    if (sigMode === 'draw') { if (!drew) { toast('Draw something first'); return; } img = { data: c.toDataURL('image/png'), w: c.width, h: c.height }; }
    else if (sigMode === 'type') { const txt = $('sigTypeInput').value.trim(); if (!txt) { toast('Type your name first'); return; } img = typeSignatureToImage(txt); }
    else if (sigMode === 'upload') { if (!sigUploaded) { toast('Choose an image first'); return; } img = sigUploaded; }
    state.sigImage = img; modal.classList.add('hidden'); toast('Signature ready — click a page to place it'); setTool('signature');
  };
}
function typeSignatureToImage(txt) {
  const c = document.createElement('canvas'); c.width = 500; c.height = 160; const ctx = c.getContext('2d');
  ctx.fillStyle = '#12245e'; ctx.font = '64px "Segoe Script","Brush Script MT",cursive'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
  ctx.fillText(txt, c.width / 2, c.height / 2);
  return { data: c.toDataURL('image/png'), w: c.width, h: c.height };
}
document.querySelectorAll('#sigModal .sp-tab').forEach(t => t.addEventListener('click', () => {
  sigMode = t.dataset.sigtab;
  document.querySelectorAll('#sigModal .sp-tab').forEach(x => x.classList.toggle('active', x === t));
  $('sigDraw').classList.toggle('hidden', sigMode !== 'draw');
  $('sigType').classList.toggle('hidden', sigMode !== 'type');
  $('sigUpload').classList.toggle('hidden', sigMode !== 'upload');
}));
$('sigUploadInput').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  const data = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
  const im = new Image(); im.onload = () => { sigUploaded = { data, w: im.width, h: im.height }; $('sigUploadPreview').src = data; }; im.src = data;
});

/* =================================================================
   Save / print (bake annotations)
================================================================= */
async function buildAnnotatedPdf(doc) {
  doc = doc || activeDoc();
  const { PDFDocument, rgb, StandardFonts, PDFName, PDFString } = PDFLib;
  const out = await PDFDocument.load(doc.bytes, { ignoreEncryption: true });
  const font = await out.embedFont(StandardFonts.Helvetica);
  const timesFont = await out.embedFont(StandardFonts.TimesRoman);
  const courierFont = await out.embedFont(StandardFonts.Courier);
  const pages = out.getPages(); const sigCache = new Map();
  for (const a of doc.annotations) {
    const page = pages[a.page - 1]; if (!page) continue;
    const col = hexToRgb(a.color); const color = rgb(col.r, col.g, col.b); const lw = a.strokeWidth || 2; const op = a.opacity != null ? a.opacity : 1;
    switch (a.type) {
      case 'ink': case 'highlighter': for (let i = 1; i < a.points.length; i++) page.drawLine({ start: a.points[i - 1], end: a.points[i], thickness: lw, color, lineCap: 1, opacity: a.type === 'highlighter' ? 0.35 : op }); break;
      case 'polygon': { const pts = a.points; for (let i = 1; i < pts.length; i++) page.drawLine({ start: pts[i - 1], end: pts[i], thickness: lw, color, opacity: op }); if (a.closed && pts.length > 2) page.drawLine({ start: pts[pts.length - 1], end: pts[0], thickness: lw, color, opacity: op }); break; }
      case 'line': page.drawLine({ start: a.p1, end: a.p2, thickness: lw, color, opacity: op }); break;
      case 'arrow': { page.drawLine({ start: a.p1, end: a.p2, thickness: lw, color, opacity: op }); const ang = Math.atan2(a.p2.y - a.p1.y, a.p2.x - a.p1.x), len = 10 + lw * 2; for (const off of [-.45, .45]) page.drawLine({ start: a.p2, end: { x: a.p2.x - len * Math.cos(ang + off), y: a.p2.y - len * Math.sin(ang + off) }, thickness: lw, color, opacity: op }); break; }
      case 'rect': page.drawRectangle({ x: Math.min(a.p1.x, a.p2.x), y: Math.min(a.p1.y, a.p2.y), width: Math.abs(a.p2.x - a.p1.x), height: Math.abs(a.p2.y - a.p1.y), borderColor: color, borderWidth: lw, opacity: 0, borderOpacity: op }); break;
      case 'redact': page.drawRectangle({ x: Math.min(a.p1.x, a.p2.x), y: Math.min(a.p1.y, a.p2.y), width: Math.abs(a.p2.x - a.p1.x), height: Math.abs(a.p2.y - a.p1.y), color: rgb(0, 0, 0) }); break;
      case 'ellipse': page.drawEllipse({ x: (a.p1.x + a.p2.x) / 2, y: (a.p1.y + a.p2.y) / 2, xScale: Math.abs(a.p2.x - a.p1.x) / 2, yScale: Math.abs(a.p2.y - a.p1.y) / 2, borderColor: color, borderWidth: lw, borderOpacity: op }); break;
      case 'cloud': { const x = Math.min(a.p1.x, a.p2.x), y = Math.min(a.p1.y, a.p2.y), w = Math.abs(a.p2.x - a.p1.x), h = Math.abs(a.p2.y - a.p1.y); page.drawRectangle({ x, y, width: w, height: h, borderColor: color, borderWidth: lw, borderDashArray: [6, 4], borderOpacity: op }); break; }
      case 'highlight': for (const r of a.rects) page.drawRectangle({ x: Math.min(r.x1, r.x2), y: Math.min(r.y1, r.y2), width: Math.abs(r.x2 - r.x1), height: Math.abs(r.y2 - r.y1), color, opacity: 0.4 * op }); break;
      case 'underline': case 'strike': case 'squiggly': for (const r of a.rects) { const y = a.type === 'strike' ? (r.y1 + r.y2) / 2 : Math.min(r.y1, r.y2); page.drawLine({ start: { x: Math.min(r.x1, r.x2), y }, end: { x: Math.max(r.x1, r.x2), y }, thickness: 1.5, color, opacity: op }); } break;
      case 'text': case 'callout': { const size = a.fontSize || 14; if (a.type === 'callout' && a.tail) page.drawLine({ start: a.tail, end: a.pos, thickness: lw, color }); a.text.split('\n').forEach((line, i) => page.drawText(line, { x: a.pos.x, y: a.pos.y - size - i * size * 1.25, size, font, color })); break; }
      case 'note': { const rect = [a.pos.x - 10, a.pos.y - 10, a.pos.x + 10, a.pos.y + 10]; const annot = out.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: rect, Contents: PDFString.of(a.text || ''), Name: 'Comment', C: [col.r, col.g, col.b], T: PDFString.of('VP Reader') }); const ref = out.context.register(annot); let annots = page.node.lookup(PDFName.of('Annots')); if (!annots) { annots = out.context.obj([]); page.node.set(PDFName.of('Annots'), annots); } annots.push(ref); break; }
      case 'signature': { if (!sigCache.has(a.data)) sigCache.set(a.data, /^data:image\/jpe?g/i.test(a.data) ? await out.embedJpg(a.data) : await out.embedPng(a.data)); page.drawImage(sigCache.get(a.data), { x: Math.min(a.p1.x, a.p2.x), y: Math.min(a.p1.y, a.p2.y), width: Math.abs(a.p2.x - a.p1.x), height: Math.abs(a.p2.y - a.p1.y) }); break; }
      case 'measure': {
        let mx = 0, my = 0;
        if (Array.isArray(a.points) && a.points.length >= 2) {
          for (let i = 1; i < a.points.length; i++) page.drawLine({ start: a.points[i - 1], end: a.points[i], thickness: lw, color });
          if (a.measureMode === 'area' && a.points.length > 2) page.drawLine({ start: a.points[a.points.length - 1], end: a.points[0], thickness: lw, color });
          a.points.forEach(pt => { mx += pt.x; my += pt.y; });
          mx /= a.points.length; my /= a.points.length;
        } else if (a.p1 && a.p2) {
          page.drawLine({ start: a.p1, end: a.p2, thickness: lw, color });
          mx = (a.p1.x + a.p2.x) / 2; my = (a.p1.y + a.p2.y) / 2;
        }
        const label = measureLabel(a);
        page.drawText(label, { x: mx, y: my + 3, size: 10, font, color });
        break;
      }
      case 'rubberstamp': { const x = Math.min(a.p1.x, a.p2.x), y = Math.min(a.p1.y, a.p2.y), w = Math.abs(a.p2.x - a.p1.x), h = Math.abs(a.p2.y - a.p1.y); page.drawRectangle({ x, y, width: w, height: h, borderColor: color, borderWidth: 2 }); const fs = Math.min(h * 0.5, 18); const tw = font.widthOfTextAtSize(a.text, fs); page.drawText(a.text, { x: x + w / 2 - tw / 2, y: y + h / 2 - fs / 2, size: fs, font, color }); break; }
      case 'nativeTextEdit': {
        const x = Math.min(a.p1.x, a.p2.x), y = Math.min(a.p1.y, a.p2.y);
        const w = Math.max(24, Math.abs(a.p2.x - a.p1.x)), h = Math.max(12, Math.abs(a.p2.y - a.p1.y));
        const bg = hexToRgb(a.bgColor || '#ffffff');
        page.drawRectangle({ x: x - 2, y: y - 2, width: w + 4, height: h + 4, color: rgb(bg.r, bg.g, bg.b) });
        const fObj = a.fontFamily === 'Times' ? timesFont : (a.fontFamily === 'Courier' ? courierFont : font);
        const fs = a.fontSize || 12;
        const lines = (a.reflowedLines && a.reflowedLines.length) ? a.reflowedLines : String(a.text || '').split('\n');
        const topY = Math.max(a.p1.y, a.p2.y);
        lines.forEach((ln, idx) => {
          page.drawText(ln, { x, y: topY - fs - idx * fs * 1.24, size: fs, font: fObj, color });
        });
        break;
      }
    }
  }
  return out.save({ useObjectStreams: false });
}
async function savePdf() {
  if (!activeDoc()) return;
  try { toast('Saving…'); const bytes = await buildAnnotatedPdf(); downloadBytes(bytes, activeDoc().fileName.replace(/\.pdf$/i, '') + '-annotated.pdf'); toast('Saved ✔'); }
  catch (e) { console.error(e); toast('Save failed: ' + e.message, 4000); }
}
function downloadBytes(bytes, name, mime = 'application/pdf') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: mime })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function printDoc() {
  if (!activeDoc()) return; toast('Preparing print…');
  try {
    const url = URL.createObjectURL(new Blob([await buildAnnotatedPdf()], { type: 'application/pdf' }));
    let f = $('printFrame'); if (f) f.remove();
    f = document.createElement('iframe'); f.id = 'printFrame'; f.style.display = 'none'; f.src = url;
    f.onload = () => { try { f.contentWindow.print(); } catch (e) { window.open(url); } };
    document.body.appendChild(f);
  } catch (e) { toast('Print failed: ' + e.message, 4000); }
}

/* =================================================================
   Actions menu (Enterprise Suite Dispatcher)
================================================================= */
async function doAction(act) {
  const doc = activeDoc();
  closeMenus();
  if (act === 'img2pdf') { $('img2pdfInput').click(); return; }
  if (!doc) { toast('Open a PDF first'); return; }
  switch (act) {
    case 'editNativeText':
      enterEditMode();
      setTool('nativeEdit');
      toast('Native PDF Text Edit active — click any paragraph or text run on the page to edit in place');
      return;
    case 'officeConvert': return openOfficeConverterModal();
    case 'cryptoSign': return openCryptoSignatureModal();
    case 'pdfaConvert': return openPdfAAndOptimizeModal();
    case 'images': return exportImages();
    case 'combine': $('mergeInput').click(); return;
    case 'extract': return openOrganizer();
    case 'split': return splitPdf();
    case 'bates': return openBatesAndHeadersModal();
    case 'burnRedactions': return burnRedactionsPermanently();
    case 'metadata': return openMetadataSecurityModal();
    case 'formBuilder': return openFormBuilderModal();
    case 'fillForms': return saveWithForms();
    case 'flatten':
    case 'flattenForms': return flattenAllFormsAndAnnots();
    case 'ocr': return runOnDeviceOCR();
    case 'exportMarkdown': return exportDocumentMarkdownOrText();
    case 'exportAnnots':
    case 'exportXFDF': return exportAnnotsModal();
    case 'importAnnots': $('annotsImportInput').click(); return;
    case 'crop': return openPageBoxesModal();
    case 'compress': return compressPdf();
    case 'removeAnnots': { if (!doc.annotations.length) { toast('No annotations to remove'); return; } doc.annotations = []; doc.undoStack = []; doc.redoStack = []; persistAnnotations(); state.pages.forEach((p, i) => { drawAnnotations(i + 1); renderNotePins(i + 1); }); refreshAnnotList(); toast('All annotations removed'); return; }
    case 'textstamp': return textStamp();
    case 'imagestamp': $('stampImageInput').click(); return;
    case 'pagenums': return addPageNumbers();
  }
}

async function replaceActive(bytes, name) {
  const idx = state.active;
  const newDoc = await loadDocData(bytes, name);
  state.docs[idx] = newDoc;
  await activateDoc(idx);
}

async function exportImages() {
  const doc = activeDoc();
  const r = await askModal('Export pages as images', `<label>Pages (e.g. 1-3,5 or "all")</label><input name="range" value="all"><label>Scale</label><select name="scale"><option value="1">1×</option><option value="2" selected>2× (sharp)</option><option value="3">3×</option></select>`);
  if (!r) return;
  const pages = parseRange(r.range, doc.pdf.numPages);
  toast(`Rendering ${pages.length} image(s)…`);
  for (const n of pages) {
    const page = await doc.pdf.getPage(n);
    const vp = page.getViewport({ scale: parseFloat(r.scale) });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    await new Promise(res => c.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `${doc.fileName.replace(/\.pdf$/i, '')}-p${n}.png`; a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); res(); }, 300); }, 'image/png'));
  }
  toast(`Exported ${pages.length} image(s) ✔`);
}
function parseRange(str, max) {
  if (!str || /all/i.test(str)) return Array.from({ length: max }, (_, i) => i + 1);
  const out = new Set();
  str.split(',').forEach(part => { const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/); if (!m) return; const a = +m[1], b = m[2] ? +m[2] : a; for (let i = a; i <= b; i++) if (i >= 1 && i <= max) out.add(i); });
  return [...out].sort((a, b) => a - b);
}

async function cropToView() {
  const { PDFDocument } = PDFLib; const doc = activeDoc();
  const out = await PDFDocument.load(doc.bytes, { ignoreEncryption: true });
  out.getPages().forEach(p => { const { width, height } = p.getSize(); const m = Math.min(width, height) * 0.04; p.setMediaBox(m, m, width - 2 * m, height - 2 * m); });
  await replaceActive(await out.save(), doc.fileName.replace(/\.pdf$/i, '') + '-cropped.pdf');
  toast('Cropped margins ✔');
}
async function compressPdf() {
  const doc = activeDoc(); toast('Compressing (rasterizing at reduced scale)…');
  const { PDFDocument } = PDFLib; const out = await PDFDocument.create();
  for (let n = 1; n <= doc.pdf.numPages; n++) {
    const page = await doc.pdf.getPage(n); const vp = page.getViewport({ scale: 1.1 });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    const jpg = await new Promise(res => c.toBlob(b => b.arrayBuffer().then(res), 'image/jpeg', 0.6));
    const img = await out.embedJpg(jpg); const pg = out.addPage([vp.width, vp.height]); pg.drawImage(img, { x: 0, y: 0, width: vp.width, height: vp.height });
  }
  const bytes = await out.save();
  toast(`Compressed: ${(doc.bytes.length / 1024 | 0)}KB → ${(bytes.length / 1024 | 0)}KB`);
  downloadBytes(bytes, doc.fileName.replace(/\.pdf$/i, '') + '-compressed.pdf');
}
async function textStamp() {
  const doc = activeDoc();
  const r = await askModal('Text stamp / watermark', `<label>Text</label><input name="text" value="CONFIDENTIAL"><label>Pages</label><input name="range" value="all"><label>Size</label><input name="size" type="number" value="48"><label>Opacity %</label><input name="op" type="number" value="20"><label><input type="checkbox" name="diag" checked> Diagonal</label>`);
  if (!r || !r.text) return;
  const { PDFDocument, StandardFonts, rgb, degrees } = PDFLib;
  const out = await PDFDocument.load(doc.bytes, { ignoreEncryption: true }); const font = await out.embedFont(StandardFonts.HelveticaBold);
  const pages = out.getPages(); const sel = parseRange(r.range, pages.length);
  for (const n of sel) { const p = pages[n - 1]; const { width, height } = p.getSize(); const size = +r.size; const w = font.widthOfTextAtSize(r.text, size); p.drawText(r.text, { x: width / 2 - w / 2 * (r.diag ? 0.7 : 1), y: height / 2, size, font, color: rgb(0.8, 0.1, 0.1), opacity: (+r.op) / 100, rotate: r.diag ? degrees(45) : degrees(0) }); }
  downloadBytes(await out.save(), doc.fileName.replace(/\.pdf$/i, '') + '-stamped.pdf');
  toast('Text stamp applied ✔ (downloaded)');
}
async function addPageNumbers() {
  const doc = activeDoc(); const { PDFDocument, StandardFonts, rgb, degrees } = PDFLib;
  const out = await PDFDocument.load(doc.bytes, { ignoreEncryption: true }); const font = await out.embedFont(StandardFonts.Helvetica);
  out.getPages().forEach((p, i) => {
    const t = `${i + 1} / ${out.getPageCount()}`;
    const tw = font.widthOfTextAtSize(t, 10);
    const place = (typeof VPCore !== 'undefined' && VPCore.Assembly && VPCore.Assembly.computeStampPlacement)
      ? VPCore.Assembly.computeStampPlacement(p, tw, 10, 'bottom-center', 18)
      : { x: p.getSize().width / 2 - tw / 2, y: 18, rotateDegrees: 0 };
    p.drawText(t, { x: place.x, y: place.y, size: 10, font, color: rgb(0.3, 0.3, 0.3), rotate: degrees(place.rotateDegrees || 0) });
  });
  downloadBytes(await out.save(), doc.fileName.replace(/\.pdf$/i, '') + '-numbered.pdf');
  toast('Page numbers added ✔ (downloaded)');
}
$('stampImageInput').addEventListener('change', async (e) => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  const doc = activeDoc(); const buf = await file.arrayBuffer();
  const { PDFDocument } = PDFLib; const out = await PDFDocument.load(doc.bytes, { ignoreEncryption: true });
  const img = /png/i.test(file.type) ? await out.embedPng(buf) : await out.embedJpg(buf);
  const p = out.getPages()[doc.currentPage - 1]; const { width } = p.getSize(); const w = Math.min(200, width / 3); const h = w * img.height / img.width;
  p.drawImage(img, { x: 30, y: 30, width: w, height: h });
  downloadBytes(await out.save(), doc.fileName.replace(/\.pdf$/i, '') + '-stamped.pdf');
  toast('Image stamp added to page ' + doc.currentPage + ' ✔ (downloaded)');
});

/* =================================================================
   Document Assembly Studio (Drag & Drop, Multi-Select, Page Templates)
================================================================= */
let orgState = null;
let dragSrcPos = null;
async function openOrganizer() {
  const doc = activeDoc(); if (!doc) return;
  orgState = []; $('orgModal').classList.remove('hidden');
  for (let i = 1; i <= doc.pdf.numPages; i++) orgState.push({ srcIndex: i - 1, rot: 0, deleted: false, selected: false, template: null });
  renderOrgGrid();
}
async function renderOrgGrid() {
  const grid = $('orgGrid'); grid.innerHTML = ''; const doc = activeDoc();
  for (let pos = 0; pos < orgState.length; pos++) {
    const st = orgState[pos];
    const cell = document.createElement('div');
    cell.className = 'org-cell' + (st.deleted ? ' deleted' : '') + (st.selected ? ' selected' : '');
    cell.draggable = true;
    cell.dataset.pos = pos;

    cell.addEventListener('dragstart', (e) => {
      dragSrcPos = pos;
      cell.classList.add('dragging');
      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
    });
    cell.addEventListener('dragend', () => {
      dragSrcPos = null;
      cell.classList.remove('dragging');
      grid.querySelectorAll('.org-cell').forEach(c => c.classList.remove('drag-over'));
    });
    cell.addEventListener('dragover', (e) => { e.preventDefault(); cell.classList.add('drag-over'); });
    cell.addEventListener('dragleave', () => cell.classList.remove('drag-over'));
    cell.addEventListener('drop', (e) => {
      e.preventDefault();
      cell.classList.remove('drag-over');
      if (dragSrcPos != null && dragSrcPos !== pos) {
        const [moved] = orgState.splice(dragSrcPos, 1);
        orgState.splice(pos, 0, moved);
        dragSrcPos = null;
        renderOrgGrid();
      }
    });

    const c = document.createElement('canvas');
    if (st.blank || st.template) {
      c.width = 110; c.height = 150;
      drawTemplatePreviewCanvas(c, st.template || 'blank');
    } else {
      const page = await doc.pdf.getPage(st.srcIndex + 1);
      const vp = page.getViewport({ scale: 110 / page.getViewport({ scale: 1 }).width, rotation: (page.rotate + st.rot) % 360 });
      c.width = vp.width; c.height = vp.height;
      page.render({ canvasContext: c.getContext('2d'), viewport: vp });
    }
    cell.appendChild(c);
    const label = document.createElement('div'); label.className = 'org-label';
    label.textContent = (st.blank || st.template) ? `Template (${st.template || 'blank'})` : `Page ${st.srcIndex + 1}${st.rot ? ` (${st.rot}°)` : ''}`;
    cell.appendChild(label);
    const btns = document.createElement('div'); btns.className = 'org-btns';
    btns.innerHTML = `<button data-a="left" title="Move Left">◀</button><button data-a="rot" title="Rotate 90°">⟳</button><button data-a="dup" title="Duplicate">⧉</button><button data-a="del" title="Delete">🗑</button><button data-a="right" title="Move Right">▶</button>`;
    btns.addEventListener('click', e => {
      const act = e.target.dataset.a; if (!act) return; e.stopPropagation();
      if (act === 'rot') st.rot = (st.rot + 90) % 360;
      if (act === 'del') st.deleted = !st.deleted;
      if (act === 'dup') orgState.splice(pos + 1, 0, { ...st, selected: false });
      if (act === 'left' && pos > 0) [orgState[pos - 1], orgState[pos]] = [orgState[pos], orgState[pos - 1]];
      if (act === 'right' && pos < orgState.length - 1) [orgState[pos + 1], orgState[pos]] = [orgState[pos], orgState[pos + 1]];
      renderOrgGrid();
    });
    cell.appendChild(btns);
    cell.addEventListener('click', () => { st.selected = !st.selected; cell.classList.toggle('selected', st.selected); });
    grid.appendChild(cell);
  }
}

function drawTemplatePreviewCanvas(c, tpl) {
  const cx = c.getContext('2d');
  cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height);
  cx.strokeStyle = '#c5d2e0'; cx.lineWidth = 1;
  if (tpl === 'ruled') {
    for (let y = 20; y < c.height - 10; y += 10) { cx.beginPath(); cx.moveTo(8, y); cx.lineTo(c.width - 8, y); cx.stroke(); }
  } else if (tpl === 'grid') {
    for (let x = 10; x < c.width; x += 10) { cx.beginPath(); cx.moveTo(x, 8); cx.lineTo(x, c.height - 8); cx.stroke(); }
    for (let y = 10; y < c.height; y += 10) { cx.beginPath(); cx.moveTo(8, y); cx.lineTo(c.width - 8, y); cx.stroke(); }
  } else if (tpl === 'dotted') {
    cx.fillStyle = '#90a4ae';
    for (let x = 12; x < c.width - 8; x += 10) for (let y = 12; y < c.height - 8; y += 10) cx.fillRect(x, y, 1.5, 1.5);
  } else if (tpl === 'cornell') {
    cx.beginPath(); cx.moveTo(32, 22); cx.lineTo(32, c.height - 28); cx.moveTo(6, 22); cx.lineTo(c.width - 6, 22); cx.moveTo(6, c.height - 28); cx.lineTo(c.width - 6, c.height - 28); cx.stroke();
  }
  cx.strokeStyle = '#bbb'; cx.strokeRect(1, 1, c.width - 2, c.height - 2);
}

function drawTemplateOnPdfPage(pg, tpl, rgb) {
  const { width, height } = pg.getSize();
  const lineCol = rgb(0.78, 0.84, 0.9);
  if (tpl === 'ruled') {
    for (let y = 50; y < height - 50; y += 24) pg.drawLine({ start: { x: 40, y }, end: { x: width - 40, y }, thickness: 0.7, color: lineCol });
    pg.drawLine({ start: { x: 72, y: 40 }, end: { x: 72, y: height - 40 }, thickness: 1, color: rgb(0.92, 0.55, 0.55) });
  } else if (tpl === 'grid') {
    const step = 18;
    for (let x = 36; x <= width - 36; x += step) pg.drawLine({ start: { x, y: 36 }, end: { x, y: height - 36 }, thickness: 0.5, color: lineCol });
    for (let y = 36; y <= height - 36; y += step) pg.drawLine({ start: { x: 36, y }, end: { x: width - 36, y }, thickness: 0.5, color: lineCol });
  } else if (tpl === 'dotted') {
    const step = 18;
    for (let x = 40; x <= width - 40; x += step) {
      for (let y = 40; y <= height - 40; y += step) {
        pg.drawCircle({ x, y, size: 0.9, color: rgb(0.65, 0.72, 0.78) });
      }
    }
  } else if (tpl === 'cornell') {
    pg.drawLine({ start: { x: 40, y: height - 70 }, end: { x: width - 40, y: height - 70 }, thickness: 1.2, color: lineCol });
    pg.drawLine({ start: { x: 175, y: 120 }, end: { x: 175, y: height - 70 }, thickness: 1.2, color: lineCol });
    pg.drawLine({ start: { x: 40, y: 120 }, end: { x: width - 40, y: 120 }, thickness: 1.2, color: lineCol });
    for (let y = 144; y < height - 80; y += 22) pg.drawLine({ start: { x: 185, y }, end: { x: width - 40, y }, thickness: 0.5, color: lineCol });
  }
}

async function applyOrganizer() {
  const { PDFDocument, degrees, rgb } = PDFLib; const doc = activeDoc();
  const keep = orgState.filter(s => !s.deleted); if (!keep.length) { toast('Cannot delete every page'); return; }
  const src = await PDFDocument.load(doc.bytes, { ignoreEncryption: true }); const out = await PDFDocument.create();
  const realIdx = keep.filter(s => !s.blank && !s.template).map(s => s.srcIndex);
  const copiedMap = new Map();
  const copied = realIdx.length ? await out.copyPages(src, realIdx) : [];
  realIdx.forEach((si, i) => { if (!copiedMap.has(si)) copiedMap.set(si, []); copiedMap.get(si).push(copied[i]); });
  const firstSize = src.getPageCount() ? src.getPage(0).getSize() : { width: 595, height: 842 };
  for (const s of keep) {
    if (s.blank || s.template) {
      const pg = out.addPage([firstSize.width, firstSize.height]);
      if (s.template && s.template !== 'blank') drawTemplateOnPdfPage(pg, s.template, rgb);
      continue;
    }
    const pg = copiedMap.get(s.srcIndex).shift();
    if (s.rot) pg.setRotation(degrees((pg.getRotation().angle + s.rot) % 360));
    out.addPage(pg);
  }
  const bytes = await out.save();
  $('orgModal').classList.add('hidden');
  localStorage.removeItem('vpr-annots-' + doc.fingerprint);
  await replaceActive(bytes, doc.fileName);
  toast('Document assembly changes applied ✔');
}
async function extractSelected() {
  const doc = activeDoc(); const sel = orgState.filter(s => s.selected && !s.deleted && !s.blank && !s.template);
  if (!sel.length) { toast('Click pages to select them first'); return; }
  const { PDFDocument } = PDFLib; const src = await PDFDocument.load(doc.bytes, { ignoreEncryption: true }); const out = await PDFDocument.create();
  (await out.copyPages(src, sel.map(s => s.srcIndex))).forEach(pg => out.addPage(pg));
  downloadBytes(await out.save(), doc.fileName.replace(/\.pdf$/i, '') + '-extract.pdf');
  toast(`Extracted ${sel.length} page(s) ✔`);
}

/* --- Split PDF by Page Range, Bookmarks, or Chunk Size --- */
async function splitPdf() {
  const doc = activeDoc(); const { PDFDocument } = PDFLib;
  const r = await askModal('Split PDF Document', `
    <label>Split Method</label>
    <select name="mode">
      <option value="range">By Custom Page Range Groups (e.g. 1-2, 3-5)</option>
      <option value="chunk">By Fixed Pages per File (Max Size / Chunk)</option>
      <option value="bookmarks">By Bookmarked Pages (${doc.bookmarks.length} bookmarks)</option>
      <option value="single">Into Single-Page PDFs</option>
    </select>
    <label>Page Ranges or Pages-per-Chunk</label>
    <input name="val" value="1-${Math.min(2, doc.pdf.numPages)}">
  `);
  if (!r) return;
  const src = await PDFDocument.load(doc.bytes, { ignoreEncryption: true });
  const total = src.getPageCount();
  const base = doc.fileName.replace(/\.pdf$/i, '');
  let groups = [];

  if (r.mode === 'single') {
    for (let i = 1; i <= total; i++) groups.push([i]);
  } else if (r.mode === 'chunk') {
    const chunk = Math.max(1, parseInt(r.val, 10) || 2);
    for (let i = 1; i <= total; i += chunk) {
      const g = [];
      for (let j = i; j < i + chunk && j <= total; j++) g.push(j);
      groups.push(g);
    }
  } else if (r.mode === 'bookmarks' && doc.bookmarks.length) {
    const sorted = [...new Set([1, ...doc.bookmarks])].sort((a, b) => a - b);
    for (let i = 0; i < sorted.length; i++) {
      const start = sorted[i], end = (i + 1 < sorted.length) ? sorted[i + 1] - 1 : total;
      const g = []; for (let p = start; p <= end; p++) g.push(p);
      if (g.length) groups.push(g);
    }
  } else {
    const parts = (r.val || 'all').split(';').map(s => s.trim()).filter(Boolean);
    for (const part of parts) {
      const pages = parseRange(part, total);
      if (pages.length) groups.push(pages);
    }
  }

  if (!groups.length) { toast('No valid page groups to split'); return; }
  toast(`Splitting into ${groups.length} file(s)…`);
  for (let gi = 0; gi < groups.length; gi++) {
    const out = await PDFDocument.create();
    const zeroIdx = groups[gi].map(p => p - 1);
    (await out.copyPages(src, zeroIdx)).forEach(pg => out.addPage(pg));
    downloadBytes(await out.save(), `${base}-part-${gi + 1}.pdf`);
    await new Promise(res => setTimeout(res, 150));
  }
  toast(`Split into ${groups.length} PDF file(s) ✔`);
}

/* --- Export / Import Annotations (XFDF ISO 19444-1 & JSON) --- */
async function exportAnnotsModal() {
  const doc = activeDoc();
  if (!doc || !doc.annotations.length) { toast('No annotations to export'); return; }
  const r = await askModal('Export Annotation Layer', `
    <label>Format</label>
    <select name="fmt">
      <option value="xfdf">XFDF (ISO 19444-1 XML — Adobe Acrobat &amp; Xodo compatible)</option>
      <option value="json">VP Reader Portable JSON (.json)</option>
    </select>
  `);
  if (!r) return;
  if (r.fmt === 'xfdf' && typeof VPCore !== 'undefined' && VPCore.XFDF) {
    const xml = VPCore.XFDF.exportToXFDF(doc.annotations, doc.fileName);
    downloadBytes(new TextEncoder().encode(xml), doc.fileName.replace(/\.pdf$/i, '') + '-annotations.xfdf', 'application/vnd.adobe.xfdf');
    toast(`Exported ${doc.annotations.length} annotation(s) as XFDF ✔`);
  } else {
    exportAnnots();
  }
}

function exportAnnots() {
  const doc = activeDoc();
  if (!doc.annotations.length) { toast('No annotations to export'); return; }
  const payload = { app: 'VP Reader', file: doc.fileName, annotations: doc.annotations.map(({ _img, ...r }) => r) };
  downloadBytes(new TextEncoder().encode(JSON.stringify(payload, null, 2)), doc.fileName.replace(/\.pdf$/i, '') + '-annotations.json', 'application/json');
  toast('Exported ' + doc.annotations.length + ' annotation(s) ✔');
}
$('annotsImportInput').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const rawText = await f.text();
    let list = null;
    if (rawText.trim().startsWith('<') && typeof VPCore !== 'undefined' && VPCore.XFDF) {
      list = VPCore.XFDF.importFromXFDF(rawText);
    } else {
      const data = JSON.parse(rawText);
      list = Array.isArray(data) ? data : data.annotations;
    }
    if (!Array.isArray(list)) { toast('Not a valid XFDF or JSON annotations file'); return; }
    const doc = activeDoc();
    list.forEach(a => { a.id = doc.annotIdSeq++; doc.annotations.push(a); });
    persistAnnotations(); state.pages.forEach((p, i) => { drawAnnotations(i + 1); renderNotePins(i + 1); }); refreshAnnotList();
    toast('Imported ' + list.length + ' annotation(s) ✔');
  } catch (err) { toast('Import failed: ' + err.message, 4000); }
});

/* =================================================================
   Merge
================================================================= */
$('mergeInput').addEventListener('change', async (e) => {
  const files = Array.from(e.target.files); e.target.value = ''; if (!files.length) return;
  const doc = activeDoc();
  try {
    toast('Merging…');
    const { PDFDocument } = PDFLib;
    const out = doc ? await PDFDocument.load(doc.bytes, { ignoreEncryption: true }) : await PDFDocument.create();
    for (const f of files) { const add = await PDFDocument.load(await f.arrayBuffer(), { ignoreEncryption: true }); (await out.copyPages(add, add.getPageIndices())).forEach(pg => out.addPage(pg)); }
    const baseName = doc ? doc.fileName.replace(/\.pdf$/i, '') : (files[0].name.replace(/\.pdf$/i, '') || 'document');
    if (doc) await replaceActive(await out.save(), baseName + '-merged.pdf');
    else await openBytes(await out.save(), baseName + '-merged.pdf');
    toast('Merged ✔ — use Save to download');
  } catch (err) { toast('Merge failed: ' + err.message, 4000); }
});

/* =================================================================
   Compare (Side-by-Side Sync Scroll & Cross-Document Diff Report)
================================================================= */
async function toggleCompare() {
  if (state.compare) { closeCompare(); return; }
  if (state.docs.length < 2) { toast('Open a second PDF (＋ tab) to compare side-by-side'); return; }
  state.compare = true;
  $('compareWrap').classList.remove('hidden');
  if ($('compareBanner')) $('compareBanner').classList.remove('hidden');
  $('btnCompare').classList.add('active');
  const other = state.docs[(state.active + 1) % state.docs.length];
  if ($('compareTitle')) $('compareTitle').textContent = `Comparing "${activeDoc().fileName}" ⇋ "${other.fileName}"`;
  const viewer2 = $('viewer2'); viewer2.innerHTML = '';
  for (let i = 1; i <= other.pdf.numPages; i++) {
    const page = await other.pdf.getPage(i);
    const vp = page.getViewport({ scale: state.scale });
    const container = document.createElement('div'); container.className = 'page-container' + (document.body.classList.contains('dark') ? ' invert' : '');
    container.style.width = vp.width + 'px'; container.style.height = vp.height + 'px';
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; container.appendChild(c);
    page.render({ canvasContext: c.getContext('2d'), viewport: vp });
    viewer2.appendChild(container);
  }
  toast('Comparing "' + activeDoc().fileName + '" ⇋ "' + other.fileName + '"');
}
function closeCompare() {
  state.compare = false;
  $('compareWrap').classList.add('hidden');
  if ($('compareBanner')) $('compareBanner').classList.add('hidden');
  if ($('diffReportDrawer')) $('diffReportDrawer').classList.add('hidden');
  $('btnCompare').classList.remove('active');
}

async function runCrossPdfDiffReport() {
  if (state.docs.length < 2) { toast('Open at least two PDFs in tabs to run a version diff'); return; }
  const docA = activeDoc();
  const docB = state.docs[(state.active + 1) % state.docs.length];
  if (!state.compare) await toggleCompare();
  const drawer = $('diffReportDrawer');
  if (!drawer) return;
  drawer.classList.remove('hidden');
  drawer.innerHTML = '<div>Computing page-by-page text &amp; layout diff…</div>';

  const getPagesPlain = async (d) => {
    const pItems = await collectDocumentTextItems(d);
    return pItems.map(p => ({ pageNumber: p.pageNumber, text: p.items.map(i => i.str).join(' ') }));
  };
  const [pagesA, pagesB] = await Promise.all([getPagesPlain(docA), getPagesPlain(docB)]);
  const diff = (typeof VPCore !== 'undefined' && VPCore.Diff)
    ? VPCore.Diff.compareDocuments(pagesA, pagesB)
    : { summary: { pagesCompared: 0, modifiedPages: 0, addedPassages: 0, removedPassages: 0 }, pages: [] };

  let html = `<div><b>Diff Summary (${esc(docA.fileName)} → ${esc(docB.fileName)}):</b> ${diff.summary.modifiedPages} modified page(s) · <span style="color:#2e9e5b">+${diff.summary.addedPassages} added</span> · <span style="color:#e5533c">-${diff.summary.removedPassages} removed</span></div>`;
  diff.pages.filter(p => p.status !== 'identical').forEach(p => {
    html += `<div style="margin-top:8px;border-top:1px solid var(--border);padding-top:6px"><b>Page ${p.page} (${p.status})</b>`;
    p.removed.slice(0, 6).forEach(r => { html += `<div class="diff-rem">− ${esc(r)}</div>`; });
    p.added.slice(0, 6).forEach(a => { html += `<div class="diff-add">＋ ${esc(a)}</div>`; });
    html += `</div>`;
  });
  if (diff.summary.modifiedPages === 0 && diff.summary.addedPassages === 0 && diff.summary.removedPassages === 0) {
    html += `<div style="margin-top:6px;color:#2e9e5b">✔ Both documents have identical text content across all ${diff.summary.pagesCompared} page(s).</div>`;
  }
  drawer.innerHTML = html;
}

// Synchronized scrolling between viewerWrap and compareWrap
(function initSyncScroll() {
  let syncing = false;
  const w1 = $('viewerWrap'), w2 = $('compareWrap');
  if (!w1 || !w2) return;
  w1.addEventListener('scroll', () => {
    if (!state.compare || syncing || ($('chkSyncScroll') && !$('chkSyncScroll').checked)) return;
    syncing = true; w2.scrollTop = w1.scrollTop; w2.scrollLeft = w1.scrollLeft;
    setTimeout(() => { syncing = false; }, 20);
  }, { passive: true });
  w2.addEventListener('scroll', () => {
    if (!state.compare || syncing || ($('chkSyncScroll') && !$('chkSyncScroll').checked)) return;
    syncing = true; w1.scrollTop = w2.scrollTop; w1.scrollLeft = w2.scrollLeft;
    setTimeout(() => { syncing = false; }, 20);
  }, { passive: true });
})();

/* =================================================================
   TTS
================================================================= */
function stopTTS() { if (state.ttsActive) { speechSynthesis.cancel(); state.ttsActive = false; $('btnTTS').classList.remove('active'); } }
$('btnTTS').addEventListener('click', async () => {
  const doc = activeDoc(); if (!doc) return;
  if (state.ttsActive) { stopTTS(); return; }
  const p = state.pages[doc.currentPage - 1];
  if (!p.textItems) p.textItems = (await p.page.getTextContent()).items;
  const text = p.textItems.map(i => i.str).join(' ').trim();
  if (!text) { toast('No readable text on this page'); return; }
  const u = new SpeechSynthesisUtterance(text);
  u.onend = u.onerror = () => { state.ttsActive = false; $('btnTTS').classList.remove('active'); };
  speechSynthesis.speak(u); state.ttsActive = true; $('btnTTS').classList.add('active');
});

/* =================================================================
   Menus / toolbar wiring
================================================================= */
function closeMenus() { document.querySelectorAll('.dropdown.open').forEach(d => d.classList.remove('open')); }
document.querySelectorAll('.dropdown').forEach(dd => {
  dd.addEventListener('click', (e) => { if (e.target.closest('.menu')) return; const open = dd.classList.contains('open'); closeMenus(); if (!open) dd.classList.add('open'); e.stopPropagation(); });
});
document.addEventListener('click', () => closeMenus());
$('actionsMenu').addEventListener('click', e => { const mi = e.target.closest('.mi'); if (mi) doAction(mi.dataset.act); });
$('viewModeMenu').addEventListener('click', async e => {
  const mi = e.target.closest('.mi'); if (!mi) return;
  if (mi.dataset.view) {
    const keep = activeDoc() ? activeDoc().currentPage : 1;
    state.viewMode = mi.dataset.view;
    if (activeDoc()) await buildViewer().then(() => goToPage(keep));
    toast('View: ' + mi.dataset.view);
  }
  if (mi.dataset.toggle === 'rulers') { state.rulers = !state.rulers; mi.classList.toggle('on', state.rulers); applyViewMode(); toast('Ruler & snap guides ' + (state.rulers ? 'enabled (hold Shift to snap)' : 'disabled')); }
  if (mi.dataset.toggle === 'grid') { state.grid = !state.grid; mi.classList.toggle('on', state.grid); applyViewMode(); toast('Alignment grid ' + (state.grid ? 'on' : 'off')); }
  if (mi.dataset.toggle === 'pinChrome') { settings.pinChrome = !settings.pinChrome; saveSettings(); mi.classList.toggle('on', settings.pinChrome); if (settings.pinChrome) showChrome(); else scheduleHide(600); toast('Toolbar ' + (settings.pinChrome ? 'pinned' : 'auto-hides now')); }
  if (mi.dataset.toggle === 'continuousEdit') { state.continuousEdit = !state.continuousEdit; mi.classList.toggle('on', state.continuousEdit); toast('Continuous annotation edit ' + (state.continuousEdit ? 'on' : 'off')); }
  if (mi.dataset.toggle === 'theme') toggleTheme();
  if (mi.dataset.toggle === 'sepia') { const on = document.body.classList.toggle('sepia'); document.body.classList.remove('high-contrast'); mi.classList.toggle('on', on); toast('Sepia reading mode ' + (on ? 'on' : 'off')); }
  if (mi.dataset.toggle === 'highContrast') { const on = document.body.classList.toggle('high-contrast'); document.body.classList.remove('sepia'); mi.classList.toggle('on', on); toast('High-contrast mode ' + (on ? 'on' : 'off')); }
  if (mi.dataset.toggle === 'nightEye') { const on = document.body.classList.toggle('night-eye'); mi.classList.toggle('on', on); toast('Night-eye warm filter ' + (on ? 'on' : 'off')); }
  if (mi.dataset.toggle === 'customTint') {
    closeMenus();
    const r = await askModal('Custom Paper Tint', `<label>Choose background paper tint color</label><input name="tint" type="color" value="${settings.paperTint || '#fdf6e3'}"><p class="hint">Use #ffffff to reset to pure white.</p>`);
    if (r && r.tint) { applyPaperTint(r.tint); toast('Custom paper tint applied'); }
    return;
  }
  if (mi.dataset.toggle === 'present') togglePresentation();
  closeMenus();
});

function togglePresentation() {
  if (!document.fullscreenElement) {
    $('workspace').requestFullscreen && $('workspace').requestFullscreen();
    document.body.classList.add('presenting'); state.viewMode = 'single'; applyViewMode(); goToPage(activeDoc().currentPage);
    toast('Presentation mode — Esc to exit');
  } else { document.exitFullscreen(); }
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) document.body.classList.remove('presenting'); });

/* bookmarks */
$('btnBookmark').addEventListener('click', () => {
  const doc = activeDoc(); if (!doc) return;
  const pg = doc.currentPage; const i = doc.bookmarks.indexOf(pg);
  if (i >= 0) { doc.bookmarks.splice(i, 1); $('btnBookmark').classList.remove('active'); toast('Bookmark removed'); }
  else { doc.bookmarks.push(pg); $('btnBookmark').classList.add('active'); toast('Bookmarked page ' + pg); }
  localStorage.setItem('vpr-bm-' + doc.fingerprint, JSON.stringify(doc.bookmarks));
  refreshBookmarks();
});

/* ---- immersive auto-hide toolbar (Xodo-style max document space) ---- */
let chromeTimer = null;
function editing() { return !$('ribbon').classList.contains('hidden'); }
function showChrome() { clearTimeout(chromeTimer); $('workspace').classList.remove('chrome-hidden'); }
function hideChrome() { if (settings.pinChrome || editing() || !activeDoc()) return; if (document.querySelector('.dropdown.open')) return; $('workspace').classList.add('chrome-hidden'); }
function scheduleHide(delay = 2000) { clearTimeout(chromeTimer); if (settings.pinChrome) return; chromeTimer = setTimeout(hideChrome, delay); }
(function initAutoHide() {
  const ws = $('workspace');
  ws.addEventListener('mousemove', (e) => {
    const y = e.clientY - ws.getBoundingClientRect().top;
    if (y <= 14) { showChrome(); }
    else if (!ws.classList.contains('chrome-hidden') && y > 130) scheduleHide(1600);
  });
  $('chromeReveal').addEventListener('mouseenter', showChrome);
  $('cmdbar').addEventListener('mouseenter', () => clearTimeout(chromeTimer));
  $('tabstrip').addEventListener('mouseenter', () => clearTimeout(chromeTimer));
  $('cmdbar').addEventListener('mouseleave', () => scheduleHide(1400));
  $('viewerWrap').addEventListener('scroll', () => { if (!editing()) hideChrome(); }, { passive: true });
})();

function enterEditMode() { showChrome(); $('ribbon').classList.remove('hidden'); $('cmdbar').classList.add('hidden'); setTool('select'); }
function exitEditMode() { $('ribbon').classList.add('hidden'); $('cmdbar').classList.remove('hidden'); closeStylePop(); setTool('select'); scheduleHide(1600); }
$('btnEditMode').addEventListener('click', enterEditMode);
$('ribbonClose').addEventListener('click', exitEditMode);
$('btnSaveAs').addEventListener('click', savePdf);
function isMobile() { return window.matchMedia('(max-width:720px)').matches; }
$('btnOutline').addEventListener('click', () => {
  if (isMobile()) {
    const open = $('sidebar').classList.toggle('open');
    $('sidebarBackdrop').classList.toggle('show', open);
    $('btnOutline').classList.toggle('active', open);
  } else { $('sidebar').classList.toggle('hidden'); $('btnOutline').classList.toggle('active'); }
});
$('sidebarBackdrop').addEventListener('click', () => { $('sidebar').classList.remove('open'); $('sidebarBackdrop').classList.remove('show'); $('btnOutline').classList.remove('active'); });
$('btnSearchToggle').addEventListener('click', () => { $('searchBar').classList.toggle('hidden'); if (!$('searchBar').classList.contains('hidden')) $('searchInput').focus(); });
$('btnSearchClose').addEventListener('click', () => { $('searchBar').classList.add('hidden'); runSearch(''); });
$('btnCompare').addEventListener('click', toggleCompare);
$('btnPrint').addEventListener('click', printDoc);
$('btnSave').addEventListener('click', savePdf);
$('btnHome').addEventListener('click', goHome);
$('btnUndo').addEventListener('click', undo);
$('btnRedo').addEventListener('click', redo);

document.querySelectorAll('#ribbon .tool[data-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
document.querySelectorAll('#sidebarTabs button').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('#sidebarTabs button').forEach(x => x.classList.remove('active'));
  document.querySelectorAll('.sidebar-panel').forEach(x => x.classList.remove('active'));
  b.classList.add('active'); $(b.dataset.tab).classList.add('active');
}));

$('colorPicker').addEventListener('input', e => { state.color = e.target.value; document.querySelectorAll('.swatch').forEach(x => x.classList.remove('active')); });
$('strokeWidth').addEventListener('input', e => state.strokeWidth = +e.target.value);
$('opacity').addEventListener('input', e => state.opacity = +e.target.value / 100);
$('fontSize').addEventListener('input', e => state.fontSize = +e.target.value);

/* page pill / zoom pill */
$('btnPrev') && 0;
if ($('btnPagePrev')) $('btnPagePrev').addEventListener('click', () => { if (activeDoc()) goToPage(activeDoc().currentPage - 1); });
if ($('btnPageNext')) $('btnPageNext').addEventListener('click', () => { if (activeDoc()) goToPage(activeDoc().currentPage + 1); });
if ($('btnPresentHud')) $('btnPresentHud').addEventListener('click', togglePresentation);
$('pageInput').addEventListener('change', e => goToPage(parseInt(e.target.value, 10) || 1));
$('btnZoomIn').addEventListener('click', () => setZoom(String(Math.min(5, state.scale * 1.2).toFixed(2))));
$('btnZoomOut').addEventListener('click', () => setZoom(String(Math.max(0.2, state.scale / 1.2).toFixed(2))));
$('btnFitWidth').addEventListener('click', () => setZoom(state.zoomMode === 'fit-width' ? '1' : 'fit-width'));
if ($('zoomLabel')) $('zoomLabel').addEventListener('click', () => setZoom(state.zoomMode === 'fit-width' ? '1' : 'fit-width'));
if ($('btnCmdZoomIn')) $('btnCmdZoomIn').addEventListener('click', () => $('btnZoomIn').click());
if ($('btnCmdZoomOut')) $('btnCmdZoomOut').addEventListener('click', () => $('btnZoomOut').click());
if ($('btnCmdFitWidth')) $('btnCmdFitWidth').addEventListener('click', () => $('btnFitWidth').click());
if ($('cmdZoomLabel')) $('cmdZoomLabel').addEventListener('click', () => $('btnFitWidth').click());
if ($('btnCmdSettings')) $('btnCmdSettings').addEventListener('click', () => openSettings('general'));
if ($('ribbonStrokeWidth')) $('ribbonStrokeWidth').addEventListener('change', e => setStyleThick(+e.target.value || 3));
if ($('ribbonOpacity')) $('ribbonOpacity').addEventListener('change', e => setStyleOpacity((+e.target.value || 100) / 100));
$('btnRotate').addEventListener('click', async () => { const doc = activeDoc(); if (!doc) return; doc.extraRotation = (doc.extraRotation + 90) % 360; const keep = doc.currentPage; await buildViewer(); goToPage(keep); });

$('viewerWrap').addEventListener('scroll', debounce(() => {
  const doc = activeDoc(); if (!doc || state.viewMode === 'single') return;
  const wrap = $('viewerWrap'); const wr = wrap.getBoundingClientRect();
  const horiz = state.viewMode === 'horizontal';
  const mid = horiz ? wr.left + wrap.clientWidth * 0.5 : wr.top + wrap.clientHeight * 0.35;
  for (const p of state.pages) { const r = p.container.getBoundingClientRect(); const inView = horiz ? (r.left <= mid && r.right >= mid) : (r.top <= mid && r.bottom >= mid); if (inView) { const n = parseInt(p.container.dataset.page, 10); if (n !== doc.currentPage) { doc.currentPage = n; $('pageInput').value = n; if (settings.rememberPage) localStorage.setItem('vpr-lastpage-' + doc.fingerprint, n); markCurrentThumb(); } break; } }
}, 120));

/* search inputs */
$('searchInput').addEventListener('input', debounce(e => runSearch(e.target.value), 350));
$('searchInput').addEventListener('keydown', e => { if (e.key === 'Enter') gotoMatch(state.search.index + 1); });
$('btnSearchNext').addEventListener('click', () => gotoMatch(state.search.index + 1));
$('btnSearchPrev').addEventListener('click', () => gotoMatch(state.search.index - 1));

/* organizer buttons */
$('btnHome') && 0;
$('orgCancel').addEventListener('click', () => $('orgModal').classList.add('hidden'));
$('orgApply').addEventListener('click', applyOrganizer);
$('orgExtract').addEventListener('click', extractSelected);
$('orgInsert').addEventListener('click', () => { orgState.push({ blank: true, srcIndex: -1, rot: 0, deleted: false, selected: false }); renderOrgGrid(); });

/* pro modal */
/* ---- home toolbar: nav toggle, select mode, view modes, more ---- */
$('navToggle').addEventListener('click', () => $('home').classList.toggle('nav-collapsed'));
$('homeSelect').addEventListener('click', enterSelect);
$('selCancel').addEventListener('click', exitSelect);
$('selRemove').addEventListener('click', () => { if (!homeSel.size) { toast('Select documents first'); return; } removeFromRecent([...homeSel]); exitSelect(); toast('Removed from recents'); });
$('selShare').addEventListener('click', async () => {
  if (!homeSel.size) { toast('Select documents first'); return; }
  const text = 'Documents: ' + [...homeSel].join(', ');
  if (navigator.share) { try { await navigator.share({ title: 'VP Reader', text }); } catch (e) {} }
  else toast('Sharing needs a supported browser — copied names to clipboard'), navigator.clipboard && navigator.clipboard.writeText(text);
});
function setHomeView(v) { homeView = v; localStorage.setItem('vpr-homeview', v); document.querySelectorAll('#homeViewMenu .mi').forEach(m => m.classList.toggle('on', m.dataset.vmode === v)); renderRecent(); }
$('homeViewMenu').addEventListener('click', e => { const mi = e.target.closest('.mi'); if (mi) { setHomeView(mi.dataset.vmode); closeMenus(); } });
$('homeMoreMenu').addEventListener('click', e => { const mi = e.target.closest('.mi'); if (mi) homeMoreAction(mi.dataset.more); });
$('selMoreMenu').addEventListener('click', e => { const mi = e.target.closest('.mi'); if (mi) homeMoreAction(mi.dataset.more); });

const showPro = () => { applyIcons($('proModal')); $('proModal').classList.remove('hidden'); };
$('btnProTop').addEventListener('click', showPro);
const navFree = $('navFree'); if (navFree) navFree.addEventListener('click', showPro);
$('proClose').addEventListener('click', () => $('proModal').classList.add('hidden'));

/* --- 9. Command Palette (Ctrl/Cmd + K) & Customizable Keyboard Shortcuts --- */
const COMMAND_REGISTRY = [
  { id: 'nativeEdit', cat: 'Edit', title: 'Edit Native PDF Text & Paragraphs In-Place (Font Match & Reflow)', key: '', run: () => doAction('editNativeText') },
  { id: 'officeConvert', cat: 'Export', title: 'Convert PDF to Word (.docx), Excel (.xlsx), or PowerPoint (.pptx)…', key: '', run: () => openOfficeConverterModal() },
  { id: 'cryptoSign', cat: 'Security', title: 'Cryptographic Digital Signature (X.509 / ECDSA-P256-SHA256)…', key: '', run: () => openCryptoSignatureModal() },
  { id: 'pdfaConvert', cat: 'Archival', title: 'Convert to PDF/A-2b (ISO 19005-2) & Smart Stream Compression…', key: '', run: () => openPdfAAndOptimizeModal() },
  { id: 'open', cat: 'File', title: 'Open PDF or Image File…', key: 'Ctrl+O', run: () => $('fileInput').click() },
  { id: 'save', cat: 'File', title: 'Save Annotated PDF', key: 'Ctrl+S', run: () => savePdf() },
  { id: 'print', cat: 'File', title: 'Print Document with Annotations', key: 'Ctrl+P', run: () => printDoc() },
  { id: 'sample', cat: 'File', title: 'Load Sample PDF Document', key: '', run: () => loadSamplePdf() },
  { id: 'assembly', cat: 'Assembly', title: 'Open Document Assembly Studio (Reorder/Rotate/Templates)', key: '', run: () => doAction('extract') },
  { id: 'bates', cat: 'Assembly', title: 'Apply Legal Bates Numbering & Headers/Footers…', key: '', run: () => doAction('bates') },
  { id: 'boxes', cat: 'Assembly', title: 'Edit CropBox / TrimBox / BleedBox Margins…', key: '', run: () => doAction('crop') },
  { id: 'split', cat: 'Assembly', title: 'Split PDF by Range, Bookmarks, or Chunk Size…', key: '', run: () => doAction('split') },
  { id: 'merge', cat: 'Assembly', title: 'Combine / Merge Multiple PDFs…', key: '', run: () => doAction('combine') },
  { id: 'redact', cat: 'Security', title: 'Permanently Burn & Strip Marked Redactions…', key: '', run: () => burnRedactionsPermanently() },
  { id: 'metadata', cat: 'Security', title: 'Inspect & Edit PDF Metadata, XMP & Permissions…', key: '', run: () => openMetadataSecurityModal() },
  { id: 'formBuilder', cat: 'Forms', title: 'Add Interactive AcroForm Text/Checkbox Field…', key: '', run: () => openFormBuilderModal() },
  { id: 'flatten', cat: 'Forms', title: 'Flatten All Forms & Annotations Permanently', key: '', run: () => flattenAllFormsAndAnnots() },
  { id: 'ocr', cat: 'OCR & Search', title: 'Run On-Device Client-Side OCR on Scanned Pages…', key: '', run: () => runOnDeviceOCR() },
  { id: 'search', cat: 'OCR & Search', title: 'Find in Document (Regex / Case / All Tabs)', key: 'Ctrl+F', run: () => { $('searchBar').classList.remove('hidden'); $('searchInput').focus(); } },
  { id: 'autoOutline', cat: 'Navigation', title: 'Auto-Generate Document Outline from Headings', key: '', run: () => { $('sidebar').classList.remove('hidden'); document.querySelector('#sidebarTabs [data-tab="outline"]').click(); generateAutoOutlineUI(); } },
  { id: 'aiQA', cat: 'AI & Study', title: 'Open Semantic Document Q&A (Verifiable BBox Citations)', key: '', run: () => openAIPanelTab('qa') },
  { id: 'aiSummary', cat: 'AI & Study', title: 'Generate Executive Summary & Terminology Glossary', key: '', run: () => { openAIPanelTab('summary'); runExecutiveSummaryUI(); } },
  { id: 'flashcards', cat: 'AI & Study', title: 'Build Spaced-Repetition (SM-2) Flashcards from Notes', key: '', run: () => { openAIPanelTab('cards'); buildFlashcardsFromDoc(); } },
  { id: 'citations', cat: 'AI & Study', title: 'Export Citations (BibTeX, APA, MLA, Chicago) & Obsidian MD', key: '', run: () => { openAIPanelTab('cite'); refreshCitationsUI(); } },
  { id: 'diff', cat: 'Compare', title: 'Run Cross-PDF Version Comparison & Diff Report', key: '', run: () => runCrossPdfDiffReport() },
  { id: 'xfdf', cat: 'Annotations', title: 'Export Annotations Layer (XFDF ISO 19444-1 / JSON)…', key: '', run: () => exportAnnotsModal() },
  { id: 'calibrate', cat: 'Annotations', title: 'Calibrate Measurement Scale (Distance / Perimeter / Area)…', key: '', run: () => calibrateMeasure() },
  { id: 'viewBook', cat: 'View', title: 'Switch to Book Spread View (Cover + Facing Pages)', key: '', run: () => { state.viewMode = 'book'; if (activeDoc()) buildViewer(); } },
  { id: 'rulers', cat: 'View', title: 'Toggle Ruler & Snap Alignment Guides', key: '', run: () => { state.rulers = !state.rulers; applyViewMode(); } },
  { id: 'grid', cat: 'View', title: 'Toggle Alignment Grid Overlay', key: '', run: () => { state.grid = !state.grid; applyViewMode(); } },
  { id: 'nightEye', cat: 'View', title: 'Toggle Night-Eye Warm Color Temperature Filter', key: '', run: () => document.body.classList.toggle('night-eye') },
  { id: 'highContrast', cat: 'View', title: 'Toggle High-Contrast Accessibility Mode', key: '', run: () => document.body.classList.toggle('high-contrast') },
  { id: 'collab', cat: 'Review', title: 'Share Collaborative Review Snapshot / Approval Status…', key: '', run: () => openCollabReviewModal() },
  { id: 'settings', cat: 'App', title: 'Open Settings & Keyboard Shortcuts', key: '', run: () => openSettings('general') },
];

let cpSelectedIdx = 0;
let cpFiltered = [...COMMAND_REGISTRY];

function openCommandPalette() {
  const modal = $('cmdPaletteModal');
  if (!modal) return;
  modal.classList.remove('hidden');
  const inp = $('cmdPaletteInput');
  inp.value = '';
  cpSelectedIdx = 0;
  renderCommandPaletteList('');
  inp.focus();
}
function closeCommandPalette() {
  if ($('cmdPaletteModal')) $('cmdPaletteModal').classList.add('hidden');
}
function renderCommandPaletteList(filter) {
  const q = (filter || '').toLowerCase().trim();
  cpFiltered = COMMAND_REGISTRY.filter(c => !q || c.title.toLowerCase().includes(q) || c.cat.toLowerCase().includes(q));
  cpSelectedIdx = Math.max(0, Math.min(cpSelectedIdx, cpFiltered.length - 1));
  const list = $('cmdPaletteList');
  if (!list) return;
  if (!cpFiltered.length) { list.innerHTML = '<div class="panel-empty">No matching commands</div>'; return; }
  list.innerHTML = '';
  cpFiltered.forEach((cmd, idx) => {
    const d = document.createElement('div');
    d.className = 'cp-item' + (idx === cpSelectedIdx ? ' active' : '');
    d.innerHTML = `<div><span class="cp-cat">[${esc(cmd.cat)}]</span><span>${esc(cmd.title)}</span></div>${cmd.key ? `<kbd>${esc(cmd.key)}</kbd>` : ''}`;
    d.addEventListener('click', () => { closeCommandPalette(); cmd.run(); });
    list.appendChild(d);
  });
}

function openAIPanelTab(tabName) {
  $('sidebar').classList.remove('hidden');
  $('btnOutline').classList.add('active');
  const tabBtn = document.querySelector('#sidebarTabs [data-tab="aiPanel"]');
  if (tabBtn) tabBtn.click();
  document.querySelectorAll('.ai-subtab').forEach(b => b.classList.toggle('active', b.dataset.aitab === tabName));
  document.querySelectorAll('.ai-tab-body').forEach(b => b.classList.toggle('hidden', b.dataset.aitab !== tabName));
  if (tabName === 'cards') refreshStudyDeckUI();
  if (tabName === 'cite') refreshCitationsUI();
}

/* --- 10. CRDT Collaborative Review & Webhook Layer --- */
if (collabChannel) {
  collabChannel.onmessage = (ev) => {
    const msg = ev.data;
    if (!msg || msg.type !== 'sync-annots') return;
    const targetDoc = state.docs.find(d => d.fingerprint === msg.fp || d.fileName === msg.fileName);
    if (!targetDoc) return;
    if (typeof VPCore !== 'undefined' && VPCore.Collab) {
      targetDoc.annotations = VPCore.Collab.mergeAnnotationSets(targetDoc.annotations, msg.annotations, msg.tombstones || []);
      if (msg.reviewStatus) targetDoc.reviewStatus = msg.reviewStatus;
      if (targetDoc === activeDoc()) {
        state.pages.forEach((_, idx) => { drawAnnotations(idx + 1); renderNotePins(idx + 1); });
        refreshAnnotList();
        if ($('docReviewBadge')) {
          $('docReviewBadge').textContent = 'Status: ' + targetDoc.reviewStatus;
          $('docReviewBadge').dataset.status = targetDoc.reviewStatus;
        }
      }
    }
  };
}

async function openCollabReviewModal() {
  const doc = activeDoc(); if (!doc) { toast('Open a PDF first'); return; }
  const snapshotCode = (typeof VPCore !== 'undefined' && VPCore.Collab) ? VPCore.Collab.encodeShareSnapshot(doc) : '';
  const r = await askModal('Collaborative Review & CRDT State Sync', `
    <p class="hint">Real-time multi-tab CRDT sync is active via BroadcastChannel. You can also change the document approval state or share/merge a portable CRDT review snapshot.</p>
    <label>Document Approval Status</label>
    <select name="status">
      ${['In Review', 'Approved', 'Rejected', 'Completed'].map(s => `<option ${doc.reviewStatus === s ? 'selected' : ''}>${s}</option>`).join('')}
    </select>
    <label>Shareable CRDT Review Snapshot Code (Copy to share)</label>
    <textarea name="snapOut" rows="3" readonly>${esc(snapshotCode)}</textarea>
    <label>Merge Remote Reviewer Snapshot Code (Optional — paste here to CRDT-merge)</label>
    <textarea name="snapIn" rows="2" placeholder="Paste remote snapshot code to merge without losing local edits…"></textarea>
  `);
  if (!r) return;
  if (r.status && r.status !== doc.reviewStatus) {
    doc.reviewStatus = r.status;
    localStorage.setItem('vpr-rev-' + doc.fingerprint, doc.reviewStatus);
    if ($('docReviewBadge')) {
      $('docReviewBadge').textContent = 'Status: ' + doc.reviewStatus;
      $('docReviewBadge').dataset.status = doc.reviewStatus;
    }
    dispatchReviewWebhook('document_review_status', { fileName: doc.fileName, status: doc.reviewStatus });
  }
  if (r.snapIn && r.snapIn.trim() && typeof VPCore !== 'undefined' && VPCore.Collab) {
    const decoded = VPCore.Collab.decodeShareSnapshot(r.snapIn.trim());
    if (decoded && Array.isArray(decoded.annotations)) {
      doc.annotations = VPCore.Collab.mergeAnnotationSets(doc.annotations, decoded.annotations, decoded.tombstones || []);
      persistAnnotations(doc);
      state.pages.forEach((_, i) => { drawAnnotations(i + 1); renderNotePins(i + 1); });
      refreshAnnotList();
      toast(`CRDT-merged remote snapshot (${doc.annotations.length} total annotations) ✔`);
      return;
    }
  }
  persistAnnotations(doc);
  toast(`Review status: ${doc.reviewStatus} ✔`);
}

async function dispatchReviewWebhook(eventType, payload) {
  if (!settings.webhookUrl) return;
  try {
    await fetch(settings.webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event: eventType, timestamp: new Date().toISOString(), author: settings.author || 'Reviewer', payload })
    });
  } catch (_) {}
}

/* --- 11. Workspace Session Persistence & Sample Loader --- */
async function saveWorkspaceSessionState() {
  if (typeof VPCore === 'undefined' || !VPCore.Storage) return;
  await VPCore.Storage.saveWorkspaceSession({
    openDocNames: state.docs.map(d => d.fileName),
    activeIndex: state.active,
    viewMode: state.viewMode,
    zoomMode: state.zoomMode
  });
}

async function restoreWorkspaceSessionState() {
  if (typeof VPCore === 'undefined' || !VPCore.Storage || !settings.rememberPage) return;
  try {
    const sess = await VPCore.Storage.loadWorkspaceSession();
    if (!sess || !Array.isArray(sess.openDocNames) || !sess.openDocNames.length) return;
    for (const name of sess.openDocNames) {
      const rec = await VPCore.Storage.loadDocumentRecord(name);
      if (rec && rec.bytes && rec.bytes.byteLength) {
        await openBytes(rec.bytes, rec.fileName || name, true);
      }
    }
    if (state.docs.length && sess.activeIndex >= 0 && sess.activeIndex < state.docs.length) {
      await activateDoc(sess.activeIndex);
    }
  } catch (_) {}
}

async function loadSamplePdf() {
  try {
    const res = await fetch('sample.pdf');
    if (res.ok) {
      await openBytes(await res.arrayBuffer(), 'sample.pdf');
      toast('Loaded sample.pdf ✔');
      return;
    }
  } catch (_) {}
  await createBlank();
}

/* --- 12. Settings, Themes, Paper Tint, Night-Eye & Shortcuts Wiring --- */
const DEFAULT_SETTINGS = {
  theme: 'dark', language: 'en', defaultZoom: 'fit-width', rememberPage: true,
  maintainZoom: true, keepAwake: false, defaultView: 'continuous', rtl: false,
  continuousEdit: false, smoothInk: true, color: '#e53935', author: 'Reviewer',
  pinChrome: false, autoHideSidebar: true, nightTemp: 0, paperTint: '#ffffff',
  aiEndpoint: '', aiKey: '', aiModel: '', webhookUrl: ''
};
let settings = { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem('vpr-settings') || '{}')) };
if (localStorage.getItem('vpr-theme') && !localStorage.getItem('vpr-settings')) settings.theme = localStorage.getItem('vpr-theme');
function saveSettings() { localStorage.setItem('vpr-settings', JSON.stringify(settings)); }

function resolveTheme(mode) { return mode === 'auto' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : mode; }
function applyTheme(mode) {
  const t = resolveTheme(mode);
  document.body.classList.toggle('dark', t === 'dark' || t === 'high-contrast');
  document.body.classList.toggle('light', t === 'light' || t === 'sepia');
  document.body.classList.toggle('sepia', t === 'sepia');
  document.body.classList.toggle('high-contrast', t === 'high-contrast');
  document.querySelectorAll('.page-container').forEach(c => c.classList.toggle('invert', t === 'dark'));
}
function toggleTheme() { settings.theme = resolveTheme(settings.theme) === 'dark' ? 'light' : 'dark'; saveSettings(); applyTheme(settings.theme); }
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (settings.theme === 'auto') applyTheme('auto'); });

function applyPaperTint(hex) {
  settings.paperTint = hex || '#ffffff';
  saveSettings();
  document.documentElement.style.setProperty('--paper-tint', settings.paperTint);
  document.querySelectorAll('.page-container').forEach(c => c.classList.toggle('custom-tinted', settings.paperTint !== '#ffffff'));
}
function applyNightTemp(val) {
  settings.nightTemp = +val || 0;
  saveSettings();
  document.body.classList.toggle('night-eye', settings.nightTemp > 15);
}

let wakeLock = null;
async function applyKeepAwake() {
  try {
    if (settings.keepAwake && 'wakeLock' in navigator && document.visibilityState === 'visible') { if (!wakeLock) wakeLock = await navigator.wakeLock.request('screen'); }
    else if (wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') applyKeepAwake(); });

function applySettings() {
  applyTheme(settings.theme);
  applyPaperTint(settings.paperTint || '#ffffff');
  applyNightTemp(settings.nightTemp || 0);
  state.zoomMode = settings.defaultZoom; state.viewMode = settings.defaultView;
  state.continuousEdit = settings.continuousEdit; state.color = settings.color;
  if ($('colorPicker')) $('colorPicker').value = /^#/.test(settings.color) ? settings.color : '#000000';
  document.documentElement.dir = settings.rtl ? 'rtl' : 'ltr';
  applyKeepAwake();
}

function smoothPoints(pts) {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    out.push({
      x: (pts[i - 1].x + pts[i].x + pts[i + 1].x) / 3,
      y: (pts[i - 1].y + pts[i].y + pts[i + 1].y) / 3,
      p: pts[i].p || 0.5
    });
  }
  out.push(pts[pts.length - 1]); return out;
}

const DEFAULT_SHORTCUTS = [
  ['Command Palette', 'Ctrl+K'],
  ['Open PDF', 'Ctrl+O'],
  ['Save annotated PDF', 'Ctrl+S'],
  ['Print', 'Ctrl+P'],
  ['Find in document', 'Ctrl+F'],
  ['Undo', 'Ctrl+Z'],
  ['Redo', 'Ctrl+Y'],
  ['Zoom in', 'Ctrl +'],
  ['Zoom out', 'Ctrl −'],
  ['Toggle Panels Sidebar', 'F4'],
  ['Next page', 'Page Down / →'],
  ['Previous page', 'Page Up / ←'],
  ['First page', 'Home'],
  ['Last page', 'End'],
  ['Close popups / menus', 'Esc']
];
let customShortcuts = JSON.parse(localStorage.getItem('vpr-shortcuts') || 'null') || DEFAULT_SHORTCUTS;
function buildShortcutList() {
  const box = $('ksList'); if (!box) return;
  box.innerHTML = customShortcuts.map(([k, v], idx) => `<div class="k">${esc(k)}</div><div class="v"><kbd data-ksidx="${idx}" style="cursor:pointer" title="Click to customize shortcut">${esc(v)}</kbd></div>`).join('');
  box.querySelectorAll('[data-ksidx]').forEach(kbd => {
    kbd.addEventListener('click', () => {
      const idx = +kbd.dataset.ksidx;
      kbd.textContent = 'Press key…';
      const onKey = (ev) => {
        ev.preventDefault(); ev.stopPropagation();
        if (['Control', 'Shift', 'Alt', 'Meta'].includes(ev.key)) return;
        const mods = [];
        if (ev.ctrlKey || ev.metaKey) mods.push('Ctrl');
        if (ev.shiftKey) mods.push('Shift');
        if (ev.altKey) mods.push('Alt');
        mods.push(ev.key.length === 1 ? ev.key.toUpperCase() : ev.key);
        customShortcuts[idx][1] = mods.join('+');
        localStorage.setItem('vpr-shortcuts', JSON.stringify(customShortcuts));
        window.removeEventListener('keydown', onKey, true);
        buildShortcutList();
        toast(`Rebound "${customShortcuts[idx][0]}" to ${customShortcuts[idx][1]}`);
      };
      window.addEventListener('keydown', onKey, true);
    });
  });
}
if ($('btnResetShortcuts')) {
  $('btnResetShortcuts').addEventListener('click', () => {
    customShortcuts = DEFAULT_SHORTCUTS.map(x => [...x]);
    localStorage.removeItem('vpr-shortcuts');
    buildShortcutList();
    toast('Default keyboard shortcuts restored');
  });
}

function syncSettingsUI() {
  $('setTheme').value = settings.theme; $('setLang').value = settings.language; $('setZoom').value = settings.defaultZoom;
  if ($('setNightTemp')) $('setNightTemp').value = settings.nightTemp || 0;
  if ($('setPaperTint')) $('setPaperTint').value = settings.paperTint || '#ffffff';
  $('setRememberPage').checked = settings.rememberPage; $('setMaintainZoom').checked = settings.maintainZoom; $('setKeepAwake').checked = settings.keepAwake;
  $('setViewMode').value = settings.defaultView; $('setRtl').checked = settings.rtl;
  $('setContEdit').checked = settings.continuousEdit; $('setSmoothInk').checked = settings.smoothInk;
  $('setColor').value = /^#/.test(settings.color) ? settings.color : '#e53935'; $('setAuthor').value = settings.author || '';
  if ($('setAiEndpoint')) $('setAiEndpoint').value = settings.aiEndpoint || '';
  if ($('setAiKey')) $('setAiKey').value = settings.aiKey || '';
  if ($('setAiModel')) $('setAiModel').value = settings.aiModel || '';
  if ($('setWebhookUrl')) $('setWebhookUrl').value = settings.webhookUrl || '';
}
function openSettings(cat) { syncSettingsUI(); buildShortcutList(); $('settingsModal').classList.remove('hidden'); applyIcons($('settingsModal')); selectScat(cat || 'general'); }
function selectScat(cat) {
  document.querySelectorAll('#settingsModal .sn-item').forEach(i => i.classList.toggle('active', i.dataset.scat === cat));
  document.querySelectorAll('#settingsModal .scat').forEach(s => s.classList.toggle('hidden', s.dataset.scat !== cat));
}
document.querySelectorAll('#settingsModal .sn-item').forEach(i => i.addEventListener('click', () => { if (i.dataset.scat === 'reset' || document.querySelector('.scat[data-scat="' + i.dataset.scat + '"]')) selectScat(i.dataset.scat); }));
$('settingsClose').addEventListener('click', () => $('settingsModal').classList.add('hidden'));

/* wire controls */
$('setTheme').addEventListener('change', e => { settings.theme = e.target.value; saveSettings(); applyTheme(settings.theme); });
if ($('setNightTemp')) $('setNightTemp').addEventListener('input', e => applyNightTemp(e.target.value));
if ($('setPaperTint')) $('setPaperTint').addEventListener('input', e => applyPaperTint(e.target.value));
$('setLang').addEventListener('change', e => { settings.language = e.target.value; saveSettings(); if (e.target.value !== 'en' && e.target.value !== 'auto') toast('UI language packs are in progress — English is active'); });
$('setZoom').addEventListener('change', e => { settings.defaultZoom = e.target.value; saveSettings(); if (activeDoc()) setZoom(e.target.value); });
$('setRememberPage').addEventListener('change', e => { settings.rememberPage = e.target.checked; saveSettings(); });
$('setMaintainZoom').addEventListener('change', e => { settings.maintainZoom = e.target.checked; saveSettings(); });
$('setKeepAwake').addEventListener('change', e => { settings.keepAwake = e.target.checked; saveSettings(); applyKeepAwake(); });
$('setViewMode').addEventListener('change', e => { settings.defaultView = e.target.value; saveSettings(); state.viewMode = e.target.value; if (activeDoc()) { applyViewMode(); if (e.target.value === 'single') goToPage(activeDoc().currentPage); } });
$('setRtl').addEventListener('change', e => { settings.rtl = e.target.checked; saveSettings(); document.documentElement.dir = e.target.checked ? 'rtl' : 'ltr'; });
$('setContEdit').addEventListener('change', e => { settings.continuousEdit = state.continuousEdit = e.target.checked; saveSettings(); });
$('setSmoothInk').addEventListener('change', e => { settings.smoothInk = e.target.checked; saveSettings(); });
$('setColor').addEventListener('input', e => { settings.color = state.color = e.target.value; saveSettings(); if ($('colorPicker')) $('colorPicker').value = e.target.value; });
$('setAuthor').addEventListener('input', e => { settings.author = e.target.value; saveSettings(); });
if ($('setAiEndpoint')) $('setAiEndpoint').addEventListener('input', e => { settings.aiEndpoint = e.target.value.trim(); saveSettings(); });
if ($('setAiKey')) $('setAiKey').addEventListener('input', e => { settings.aiKey = e.target.value.trim(); saveSettings(); });
if ($('setAiModel')) $('setAiModel').addEventListener('input', e => { settings.aiModel = e.target.value.trim(); saveSettings(); });
if ($('setWebhookUrl')) $('setWebhookUrl').addEventListener('input', e => { settings.webhookUrl = e.target.value.trim(); saveSettings(); });

/* reset actions */
function clearByPrefix(prefixes) { Object.keys(localStorage).forEach(k => { if (prefixes.some(p => k.startsWith(p))) localStorage.removeItem(k); }); }
$('resetRecents').addEventListener('click', () => { localStorage.setItem('vpr-recent', '[]'); localStorage.removeItem('vpr-thumbs'); _thumbCache = {}; if (typeof VPCore !== 'undefined' && VPCore.Storage && VPCore.Storage.saveThumbnailsMap) VPCore.Storage.saveThumbnailsMap({}); localStorage.setItem('vpr-recent-meta', '{}'); localStorage.setItem('vpr-pinned', '[]'); renderRecent(); toast('Recent list cleared'); });
$('resetAnnots').addEventListener('click', () => { if (!confirm('Delete all saved annotations & bookmarks?')) return; clearByPrefix(['vpr-annots-', 'vpr-bm-', 'vpr-lastpage-', 'vpr-fc-']); state.docs.forEach(d => { d.annotations = []; d.bookmarks = []; d.flashcards = []; }); if (activeDoc()) state.pages.forEach((p, i) => { drawAnnotations(i + 1); renderNotePins(i + 1); }), refreshAnnotList(); toast('Annotations deleted'); });
$('resetAll').addEventListener('click', () => { if (!confirm('Reset VP Reader completely? This clears settings, recents and annotations.')) return; localStorage.clear(); location.reload(); });

/* =================================================================
   File open / drag & drop / new UI buttons wiring
================================================================= */
$('tabAdd').addEventListener('click', () => $('fileInput').click());
$('homeOpenBtn').addEventListener('click', () => $('fileInput').click());
document.querySelectorAll('[data-nav="open"]').forEach(el => el.addEventListener('click', () => $('fileInput').click()));
document.querySelector('[data-nav="create"]').addEventListener('click', createBlank);
document.querySelectorAll('[data-nav="sample"]').forEach(el => el.addEventListener('click', loadSamplePdf));
document.querySelectorAll('[data-nav="pro"]').forEach(el => el.addEventListener('click', () => $('proModal').classList.remove('hidden')));
$('fileInput').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) openFile(f); });
document.querySelectorAll('#homeNav [data-act]').forEach(el => el.addEventListener('click', () => {
  if (el.dataset.act === 'img2pdf') { $('img2pdfInput').click(); return; }
  if (activeDoc()) doAction(el.dataset.act); else toast('Open a PDF first');
}));

if ($('homeActionSearch')) {
  $('homeActionSearch').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); openCommandPalette(); $('cmdPaletteInput').value = e.target.value; renderCommandPaletteList(e.target.value); }
  });
}
if ($('homeRecentFilter')) {
  $('homeRecentFilter').addEventListener('input', () => renderRecent());
}
if ($('btnHomeQuickImages')) {
  $('btnHomeQuickImages').addEventListener('click', () => $('img2pdfInput').click());
}
if ($('btnHomeQuickMerge')) {
  $('btnHomeQuickMerge').addEventListener('click', () => {
    if (activeDoc()) $('mergeInput').click();
    else { toast('Open a primary PDF first, or select multiple PDFs to merge'); $('mergeInput').click(); }
  });
}

// Command Palette triggers
if ($('btnCmdPaletteTop')) $('btnCmdPaletteTop').addEventListener('click', openCommandPalette);
if ($('btnCmdPalette')) $('btnCmdPalette').addEventListener('click', openCommandPalette);
if ($('cmdPaletteInput')) {
  $('cmdPaletteInput').addEventListener('input', e => { cpSelectedIdx = 0; renderCommandPaletteList(e.target.value); });
  $('cmdPaletteInput').addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { e.preventDefault(); cpSelectedIdx = Math.min(cpFiltered.length - 1, cpSelectedIdx + 1); renderCommandPaletteList(e.target.value); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); cpSelectedIdx = Math.max(0, cpSelectedIdx - 1); renderCommandPaletteList(e.target.value); }
    else if (e.key === 'Enter' && cpFiltered[cpSelectedIdx]) { e.preventDefault(); const cmd = cpFiltered[cpSelectedIdx]; closeCommandPalette(); cmd.run(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeCommandPalette(); }
  });
}

// Search bar options (Case, Whole-Word, Regex, All Tabs, OCR)
['btnSearchCase', 'btnSearchWord', 'btnSearchRegex', 'btnSearchAllDocs'].forEach(id => {
  const el = $(id); if (!el) return;
  el.addEventListener('click', () => {
    const map = { btnSearchCase: 'caseSensitive', btnSearchWord: 'wholeWord', btnSearchRegex: 'regex', btnSearchAllDocs: 'allDocs' };
    const k = map[id];
    state.search[k] = !state.search[k];
    el.classList.toggle('active', state.search[k]);
    runSearch($('searchInput').value);
  });
});
if ($('btnSearchOCR')) $('btnSearchOCR').addEventListener('click', runOnDeviceOCR);

// Compare & Diff buttons
if ($('btnRunDiffReport')) $('btnRunDiffReport').addEventListener('click', runCrossPdfDiffReport);
if ($('btnCloseCompare')) $('btnCloseCompare').addEventListener('click', closeCompare);

// AI & Study Panel buttons
if ($('btnAIDrawer')) $('btnAIDrawer').addEventListener('click', () => openAIPanelTab('qa'));
document.querySelectorAll('.ai-subtab').forEach(btn => btn.addEventListener('click', () => openAIPanelTab(btn.dataset.aitab)));
if ($('btnAskAI')) $('btnAskAI').addEventListener('click', runSemanticQA);
if ($('aiQuestionInput')) $('aiQuestionInput').addEventListener('keydown', e => { if (e.key === 'Enter') runSemanticQA(); });
if ($('btnGenSummary')) $('btnGenSummary').addEventListener('click', runExecutiveSummaryUI);
if ($('btnGenCards')) $('btnGenCards').addEventListener('click', buildFlashcardsFromDoc);
if ($('btnAddCustomCard')) {
  $('btnAddCustomCard').addEventListener('click', async () => {
    if (!activeDoc()) return;
    const r = await askModal('New Spaced-Repetition Flashcard', `<label>Front (Question / Prompt)</label><input name="q" placeholder="Question…"><label>Back (Answer)</label><textarea name="a" rows="3" placeholder="Answer…"></textarea>`);
    if (r && r.q && r.a) {
      activeDoc().flashcards.push({ id: 'fc_' + Date.now(), page: activeDoc().currentPage, front: r.q, back: r.a, interval: 1, repetition: 0, efactor: 2.5, dueDate: new Date().toISOString().slice(0, 10) });
      saveDocFlashcards(activeDoc()); refreshStudyDeckUI();
    }
  });
}
if ($('btnExportAnki')) {
  $('btnExportAnki').addEventListener('click', () => {
    const doc = activeDoc(); if (!doc || !doc.flashcards || !doc.flashcards.length) { toast('No flashcards to export'); return; }
    const csv = doc.flashcards.map(c => `"${c.front.replace(/"/g, '""')}","${c.back.replace(/"/g, '""')}","page-${c.page}"`).join('\n');
    downloadBytes(new TextEncoder().encode(csv), doc.fileName.replace(/\.pdf$/i, '') + '-anki-cards.csv', 'text/csv');
    toast('Exported Anki CSV deck ✔');
  });
}
if ($('btnRefreshCitations')) $('btnRefreshCitations').addEventListener('click', refreshCitationsUI);

// Measurement popup mode chips & calibration
document.querySelectorAll('#spMeasureOpts [data-mmode]').forEach(btn => {
  btn.addEventListener('click', () => {
    state.measureMode = btn.dataset.mmode;
    document.querySelectorAll('#spMeasureOpts [data-mmode]').forEach(b => b.classList.toggle('active', b === btn));
    toast(`Measurement mode: ${state.measureMode}`);
  });
});
if ($('btnCalibrateScale')) $('btnCalibrateScale').addEventListener('click', calibrateMeasure);
if ($('btnBurnRedactRibbon')) $('btnBurnRedactRibbon').addEventListener('click', burnRedactionsPermanently);

// Review & Collaboration buttons
if ($('btnCollabShare')) $('btnCollabShare').addEventListener('click', openCollabReviewModal);
if ($('docReviewBadge')) $('docReviewBadge').addEventListener('click', openCollabReviewModal);
if ($('collabStatusPill')) $('collabStatusPill').addEventListener('click', openCollabReviewModal);

// Assembly Studio batch buttons
if ($('orgSelectAll')) $('orgSelectAll').addEventListener('click', () => { if (!orgState) return; orgState.forEach(s => s.selected = true); renderOrgGrid(); });
if ($('orgSelectNone')) $('orgSelectNone').addEventListener('click', () => { if (!orgState) return; orgState.forEach(s => s.selected = false); renderOrgGrid(); });
if ($('orgRotateSel')) $('orgRotateSel').addEventListener('click', () => { if (!orgState) return; orgState.filter(s => s.selected).forEach(s => s.rot = (s.rot + 90) % 360); renderOrgGrid(); });
if ($('orgDeleteSel')) $('orgDeleteSel').addEventListener('click', () => { if (!orgState) return; orgState.filter(s => s.selected).forEach(s => s.deleted = !s.deleted); renderOrgGrid(); });
$('orgInsert').onclick = () => {
  const tpl = ($('orgTemplateSelect') && $('orgTemplateSelect').value) || 'blank';
  orgState.push({ blank: tpl === 'blank', template: tpl, srcIndex: -1, rot: 0, deleted: false, selected: false });
  renderOrgGrid();
};

async function createBlank() {
  const r = await askModal('Create New PDF Document', `
    <label>Page Template</label>
    <select name="tpl">
      <option value="blank">Blank White Page (A4)</option>
      <option value="ruled">Ruled Lined Notebook</option>
      <option value="grid">Engineering Graph Grid (5mm)</option>
      <option value="dotted">Dot Matrix Journal</option>
      <option value="cornell">Cornell Study Notes</option>
    </select>
    <label>Number of Pages</label>
    <input name="count" type="number" min="1" max="100" value="1">
  `);
  if (!r) return;
  const { PDFDocument, rgb } = PDFLib;
  const out = await PDFDocument.create();
  const count = Math.max(1, Math.min(100, parseInt(r.count, 10) || 1));
  for (let i = 0; i < count; i++) {
    const pg = out.addPage([595, 842]);
    if (r.tpl && r.tpl !== 'blank') drawTemplateOnPdfPage(pg, r.tpl, rgb);
  }
  const name = r.tpl === 'blank' ? 'Blank.pdf' : `Template-${r.tpl}.pdf`;
  await openBytes(await out.save(), name);
}

const homeDrop = $('homeDrop');
['dragover'].forEach(ev => homeDrop.addEventListener(ev, e => { e.preventDefault(); homeDrop.classList.add('dragover'); }));
homeDrop.addEventListener('dragleave', () => homeDrop.classList.remove('dragover'));
homeDrop.addEventListener('drop', e => { e.preventDefault(); homeDrop.classList.remove('dragover'); const f = e.dataTransfer.files[0]; if (f) openFile(f); });
const vwrap = $('viewerWrap');
vwrap.addEventListener('dragover', e => e.preventDefault());
vwrap.addEventListener('drop', e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) openFile(f); });

/* keyboard (with Command Palette Ctrl/Cmd+K, F4 Sidebar toggle & Modal Focus Trapping) */
document.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') {
    const activeModal = document.querySelector('.modal:not(.hidden)');
    if (activeModal) {
      const focusables = Array.from(activeModal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(el => el.offsetParent !== null);
      if (focusables.length) {
        const first = focusables[0], last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); return; }
        if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); return; }
      }
    }
  }
  const inField = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName);
  if (e.ctrlKey || e.metaKey) {
    const k = e.key.toLowerCase();
    if (k === 'k') { e.preventDefault(); openCommandPalette(); return; }
    if (k === 'o') { e.preventDefault(); $('fileInput').click(); }
    else if (k === 's') { e.preventDefault(); savePdf(); }
    else if (k === 'p') { e.preventDefault(); printDoc(); }
    else if (k === 'f') { e.preventDefault(); $('searchBar').classList.remove('hidden'); $('searchInput').focus(); }
    else if (k === 'z' && !inField) { e.preventDefault(); undo(); }
    else if (k === 'y' && !inField) { e.preventDefault(); redo(); }
    else if (k === '=' || k === '+') { e.preventDefault(); $('btnZoomIn').click(); }
    else if (k === '-') { e.preventDefault(); $('btnZoomOut').click(); }
    return;
  }
  if (e.key === 'F4') { e.preventDefault(); $('btnOutline').click(); return; }
  if (e.key === 'Escape') {
    closeNotePopups(); closeMenus(); closeCommandPalette();
    if (state.polyDraft) finishPolygon();
    if (state.selected) { const pg = state.selected.page; state.selected = null; drawAnnotations(pg); }
    document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
    return;
  }
  if (inField) return;
  if (!activeDoc()) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && state.selected) { const a = state.selected; state.selected = null; removeAnnotation(a); return; }
  if (e.key === 'PageDown' || e.key === 'ArrowRight') goToPage(activeDoc().currentPage + 1);
  else if (e.key === 'PageUp' || e.key === 'ArrowLeft') goToPage(activeDoc().currentPage - 1);
  else if (e.key === 'Home') goToPage(1);
  else if (e.key === 'End') goToPage(activeDoc().pdf.numPages);
});

window.addEventListener('resize', debounce(() => { if (activeDoc() && (state.zoomMode === 'fit-width' || state.zoomMode === 'fit-page')) setZoom(state.zoomMode); }, 300));

/* Sidebar drag resizer + automatic viewport ResizeObserver reflow */
(function initSidebarResizerAndReflow() {
  const resizer = $('sidebarResizer');
  const sidebar = $('sidebar');
  if (resizer && sidebar) {
    let dragging = false;
    resizer.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      dragging = true;
      resizer.classList.add('dragging');
      resizer.setPointerCapture(e.pointerId);
    });
    resizer.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const rect = sidebar.getBoundingClientRect();
      const newW = Math.max(210, Math.min(480, e.clientX - rect.left));
      document.documentElement.style.setProperty('--sidebar-width', newW + 'px');
    });
    const stopDrag = () => {
      if (!dragging) return;
      dragging = false;
      resizer.classList.remove('dragging');
      if (activeDoc() && (state.zoomMode === 'fit-width' || state.zoomMode === 'fit-page')) {
        setZoom(state.zoomMode);
      }
    };
    resizer.addEventListener('pointerup', stopDrag);
    resizer.addEventListener('pointercancel', stopDrag);
  }

  if (typeof ResizeObserver !== 'undefined' && $('viewerWrap')) {
    let lastWrapW = 0;
    const ro = new ResizeObserver(debounce((entries) => {
      if (!activeDoc()) return;
      const w = entries[0] && entries[0].contentRect ? Math.round(entries[0].contentRect.width) : 0;
      if (w > 0 && Math.abs(w - lastWrapW) > 6) {
        lastWrapW = w;
        if (state.zoomMode === 'fit-width' || state.zoomMode === 'fit-page') {
          setZoom(state.zoomMode);
        }
      }
    }, 180));
    ro.observe($('viewerWrap'));
  }
})();

/* Mobile / Tablet Two-Finger Pinch-to-Zoom & Crypto Badge Click + PWA Service Worker */
(function initMobileGesturesAndPWA() {
  if ($('cryptoSigBadge')) {
    $('cryptoSigBadge').addEventListener('click', () => openCryptoSignatureModal());
  }
  const wrap = $('viewerWrap');
  if (wrap) {
    let pinchStartDist = 0;
    let pinchStartScale = 1;
    let pendingPinchScale = null;
    wrap.addEventListener('touchstart', (e) => {
      if (e.touches && e.touches.length === 2 && activeDoc()) {
        pinchStartDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        pinchStartScale = state.scale || 1;
        pendingPinchScale = null;
      }
    }, { passive: true });
    wrap.addEventListener('touchmove', (e) => {
      if (e.touches && e.touches.length === 2 && pinchStartDist > 20 && activeDoc()) {
        const curDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        const ratio = curDist / pinchStartDist;
        pendingPinchScale = Math.max(0.25, Math.min(4.0, pinchStartScale * ratio));
        if ($('zoomLabel')) $('zoomLabel').textContent = Math.round(pendingPinchScale * 100) + '%';
        if ($('cmdZoomLabel')) $('cmdZoomLabel').textContent = Math.round(pendingPinchScale * 100) + '%';
      }
    }, { passive: true });
    wrap.addEventListener('touchend', () => {
      if (pendingPinchScale != null && activeDoc()) {
        const target = pendingPinchScale.toFixed(2);
        pendingPinchScale = null;
        pinchStartDist = 0;
        setZoom(String(target));
      }
    }, { passive: true });
  }

  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof location !== 'undefined' && /^https?:$/i.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  if (typeof window !== 'undefined' && window.vpDesktop) {
    window.vpDesktop.onOpenPdfBuffer(({ fileName, bytes }) => {
      if (bytes) openBytes(bytes, fileName || 'document.pdf');
    });
    window.vpDesktop.onMenuCommand((cmd) => {
      if (cmd === 'save') savePdf();
      else if (cmd === 'print') printDoc();
    });
  }
  if (typeof location !== 'undefined' && location.search) {
    const fileParam = new URLSearchParams(location.search).get('file');
    if (fileParam) {
      fetch(fileParam).then(r => r.ok ? r.arrayBuffer() : null).then(buf => {
        if (buf) openBytes(buf, fileParam.split('/').pop() || 'document.pdf');
      }).catch(() => {});
    }
  }
})();

$('navSettings').addEventListener('click', () => openSettings('general'));

/* init */
applyIcons();
applySettings();
buildSwatches();
hydrateThumbsFromStorage().catch(() => {});
setHomeView(homeView);
setTool('select');
restoreWorkspaceSessionState();
