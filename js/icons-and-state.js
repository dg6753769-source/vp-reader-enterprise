/* ===================================================================
   VP Reader — Xodo-style PDF reader & editor
   Rendering: PDF.js | Editing/saving: pdf-lib
   Annotations stored in PDF user-space coords (origin bottom-left).
=================================================================== */
'use strict';

if (typeof pdfjsLib !== 'undefined' && pdfjsLib.GlobalWorkerOptions && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
}

const $ = (id) => document.getElementById(id);

/* =====================================================================
   Line-icon set (Xodo-style, monochrome stroke, 24x24, currentColor)
===================================================================== */
const ICON_PATHS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v6h7"/><path d="M8 14h8v7H8z"/>',
  saveas: '<path d="M12 3v11"/><path d="M8 10l4 4 4-4"/><path d="M5 20h14"/>',
  actions: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  pro: '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12c.6.6 1 1.5 1 2h6c0-.5.4-1.4 1-2a7 7 0 0 0-4-12z"/>',
  compare: '<path d="M7 21V3"/><path d="M4 6l3-3 3 3"/><path d="M17 3v18"/><path d="M14 18l3 3 3-3"/>',
  edit: '<path d="M4 20h4L20 8l-4-4L4 16v4z"/><path d="M14 6l4 4"/>',
  outline: '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3.5 6h.01"/><path d="M3.5 12h.01"/><path d="M3.5 18h.01"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  viewmode: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><path d="M9 9v11"/>',
  print: '<path d="M6 9V3h12v6"/><path d="M6 18H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="7"/>',
  close: '<circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6"/><path d="M9 9l6 6"/>',
  sticky: '<path d="M4 4h16v11H9l-4 4v-4H4z"/>',
  highlight: '<path d="M4 20h6"/><path d="M8 15l8-9 4 4-8 9-4-1v-3z"/>',
  underline: '<path d="M7 4v7a5 5 0 0 0 10 0V4"/><path d="M6 20h12"/>',
  strike: '<path d="M7 5v6a5 5 0 0 0 10 0V5"/><path d="M4 12h16"/>',
  squiggly: '<path d="M7 4v7a5 5 0 0 0 10 0V4"/><path d="M5 19q1.5-2.5 3.5 0t3.5 0 3.5 0"/>',
  stamper: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.6"/><path d="M20 15l-5-5L5 20"/>',
  rubber: '<path d="M5 21h14"/><path d="M9 21v-3H6l2-4a4 4 0 1 1 8 0l2 4h-3v3"/>',
  signature: '<path d="M3 16c3 0 3-7 5.5-7S11 15 13 15s2.5-3 4-3 1.5 1.5 4 1"/><path d="M3 20h18"/>',
  ink: '<path d="M4 20l1-4L17 4l3 3L8 19l-4 1z"/><path d="M14 7l3 3"/>',
  eraser: '<path d="M16 4l4 4-9 9H7l-3-3 12-10z"/><path d="M8 21h12"/>',
  marker: '<path d="M9 12l6-8 4 3-6 8z"/><path d="M9 12l4 3"/><path d="M8 17l-3 4h5l1-2"/>',
  textbox: '<path d="M5 6V4h14v2"/><path d="M12 4v16"/><path d="M9 20h6"/>',
  square: '<rect x="4" y="5" width="16" height="14" rx="1"/>',
  oval: '<ellipse cx="12" cy="12" rx="9" ry="7"/>',
  line: '<path d="M5 19L19 5"/>',
  arrow: '<path d="M5 19L19 5"/><path d="M11 5h8v8"/>',
  measure: '<path d="M14 3l7 7L10 21l-7-7L14 3z"/><path d="M8 9l2 2"/><path d="M11 6l2 2"/><path d="M11 12l2 2"/>',
  polygon: '<path d="M12 3l9 6.6-3.5 10.4H6.5L3 9.6z"/>',
  cloud: '<path d="M7 18h10a4 4 0 0 0 .3-8A5.5 5.5 0 0 0 6.5 9 3.5 3.5 0 0 0 7 18z"/>',
  callout: '<path d="M4 4h16v11H9l-4 4v-4H4z"/>',
  redact: '<rect x="4" y="7" width="16" height="10" rx="1" fill="currentColor" stroke="none"/>',
  multiselect: '<rect x="4" y="4" width="16" height="16" rx="1" stroke-dasharray="3 3"/>',
  pan: '<path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11m0-.5V5a1.5 1.5 0 0 1 3 0v6m0-1a1.5 1.5 0 0 1 3 0v3c0 4-2.5 7-6 7s-5-2-6.2-4.2L6 15a1.5 1.5 0 0 1 2.4-1.7L10 15"/>',
  undo: '<path d="M9 14l-5-5 5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9a5 5 0 0 0 0 10h3"/>',
  more: '<circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/>',
  thumbs: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  fitwidth: '<path d="M3 12h18"/><path d="M7 8l-4 4 4 4"/><path d="M17 8l4 4-4 4"/>',
  rotate: '<path d="M4 12a8 8 0 1 1 2.3 5.6"/><path d="M4 20v-5h5"/>',
  tts: '<path d="M4 9v6h4l5 4V5L8 9H4z"/><path d="M16 9a4 4 0 0 1 0 6"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
  file: '<path d="M6 2h9l5 5v15H6z"/><path d="M14 2v6h6"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.3 9a2.7 2.7 0 1 1 3.9 2.5c-.9.5-1.2 1-1.2 1.8"/><path d="M12 17h.01"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 13c.04-.3.06-.6.06-1s-.02-.7-.06-1l2-1.5-2-3.5-2.4 1a7 7 0 0 0-1.7-1L15 3H9l-.36 2.5a7 7 0 0 0-1.7 1l-2.4-1-2 3.5 2 1.5c-.04.3-.06.6-.06 1s.02.7.06 1l-2 1.5 2 3.5 2.4-1a7 7 0 0 0 1.7 1L9 21h6l.36-2.5a7 7 0 0 0 1.7-1l2.4 1 2-3.5z"/>',
  viewer: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>',
  combine: '<path d="M4 4h9v9H4z"/><path d="M11 11h9v9h-9z"/>',
  compress: '<path d="M8 3v5H3"/><path d="M3 3l5 5"/><path d="M16 21v-5h5"/><path d="M21 21l-5-5"/>',
  images: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="M21 16l-5-5L6 19"/>',
  extract: '<path d="M6 3h7l5 5v3"/><path d="M13 3v5h5"/><path d="M14 18l3-3 3 3"/><path d="M17 21v-6"/>',
  present: '<path d="M8 3H4v4"/><path d="M16 3h4v4"/><path d="M8 21H4v-4"/><path d="M16 21h4v-4"/>',
  menu: '<path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h16"/>',
  check: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 12l3 3 5-6"/>',
  list: '<path d="M9 6h11"/><path d="M9 12h11"/><path d="M9 18h11"/><path d="M4 6h.01"/><path d="M4 12h.01"/><path d="M4 18h.01"/>',
  gridsmall: '<rect x="3" y="3" width="5" height="5"/><rect x="10" y="3" width="5" height="5"/><rect x="17" y="3" width="5" height="5"/><rect x="3" y="10" width="5" height="5"/><rect x="10" y="10" width="5" height="5"/><rect x="17" y="10" width="5" height="5"/><rect x="3" y="17" width="5" height="5"/><rect x="10" y="17" width="5" height="5"/><rect x="17" y="17" width="5" height="5"/>',
  covers: '<rect x="3" y="4" width="8" height="16" rx="1"/><path d="M14 6h7"/><path d="M14 10h7"/><path d="M14 14h5"/>',
  trash: '<path d="M4 7h16"/><path d="M9 7V4h6v3"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  share: '<path d="M7 18h10a4 4 0 0 0 .3-8A5.5 5.5 0 0 0 6.5 9 3.5 3.5 0 0 0 7 18z"/><path d="M12 15v-6"/><path d="M9.5 11L12 8.5 14.5 11"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.6-1.8"/><circle cx="12" cy="16" r="1"/>',
  gift: '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v9h14v-9"/><path d="M12 8v13"/><path d="M12 8S10.5 3 8 4.5 12 8 12 8zM12 8s1.5-5 4-3.5S12 8 12 8z"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M6 14h12"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  hscroll: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 12h10"/><path d="M9 9l-2 3 2 3"/><path d="M15 9l2 3-2 3"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z"/>',
};
function iconSvg(name) {
  const p = ICON_PATHS[name]; if (!p) return '';
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" width="1em" height="1em">${p}</svg>`;
}
function applyIcons(root) {
  (root || document).querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = iconSvg(el.dataset.icon); });
}
/* exact Xodo-style palette (2 rows of 5) */
const SWATCH_COLORS = ['#e53935', '#fb8c00', '#fdd835', '#43a047', '#1b5e20', '#00bcd4', '#1e88e5', '#d81b60', '#000000', '#ffffff'];
const THICK_CHIPS = [1, 3, 7, 12];        // Xodo thickness quick-values
const OPACITY_CHIPS = [25, 50, 75, 100];  // Xodo opacity quick-values
const RUBBER_STAMPS = ['APPROVED', 'REJECTED', 'DRAFT', 'CONFIDENTIAL', 'REVIEWED', 'SIGN HERE', 'VOID', 'COMPLETED'];
const STAMP_COLORS = { APPROVED: '#2e7d32', REVIEWED: '#2e7d32', COMPLETED: '#2e7d32', REJECTED: '#c62828', VOID: '#c62828', DRAFT: '#ef6c00', CONFIDENTIAL: '#c62828', 'SIGN HERE': '#1565c0' };

/* ---------------- global state ---------------- */
const state = {
  docs: [],            // persistent per-doc data
  active: -1,
  scale: 1,
  zoomMode: '1',
  viewMode: 'continuous',
  tool: 'select',
  color: '#ffd400',
  strokeWidth: 3,
  opacity: 1,
  fontSize: 14,
  continuousEdit: false,
  pages: [],           // render objects for active doc
  search: { query: '', matches: [], index: -1, caseSensitive: false, wholeWord: false, regex: false, allDocs: false },
  sigImage: null,
  ttsActive: false,
  compare: false,
  polyDraft: null,     // in-progress polygon
  measureMode: 'distance', // distance | perimeter | area
  measureScale: { ppu: 72, unit: 'in' },  // pdf-points per unit {ppu, unit}
  pendingStamp: null,  // rubber-stamp text awaiting placement
  pendingRedactReason: 'CONFIDENTIAL / PII',
  selected: null,      // currently selected annotation (multiselect)
  rulers: false,
  grid: false,
};
let io = null;
let thumbIo = null;
const collabChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('vp_reader_collab_v2') : null;

const activeDoc = () => state.docs[state.active] || null;

/* ---------------- helpers ---------------- */
function toast(msg, ms = 2600, kind = '') {
  const t = $('toast');
  if (t) {
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.add('hidden'), ms);
  }
  const host = $('toastHost');
  if (!host) return;
  let type = kind;
  if (!type) {
    if (/✔|saved|complete|exported|restored|applied|ready/i.test(msg)) type = 'success';
    else if (/failed|error|cannot|invalid/i.test(msg)) type = 'error';
    else if (/redact|clear|removed|delete/i.test(msg)) type = 'warning';
    else type = 'info';
  }
  const card = document.createElement('div');
  card.className = 'toast-card ' + type;
  const iconChar = type === 'success' ? '✔' : (type === 'error' ? '✕' : (type === 'warning' ? '⚠' : '●'));
  card.innerHTML = `<span class="tc-ic">${iconChar}</span><span>${esc(String(msg))}</span>`;
  host.appendChild(card);
  while (host.children.length > 4) host.firstElementChild.remove();
  setTimeout(() => { if (card.parentNode) card.remove(); }, ms);
}
function hexToRgb(hex) {
  hex = hex || '#000000';
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16 & 255) / 255, g: (n >> 8 & 255) / 255, b: (n & 255) / 255 };
}
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/* simple promise-based prompt modal */
function askModal(title, fieldsHtml) {
  return new Promise(resolve => {
    $('promptTitle').textContent = title;
    $('promptBody').innerHTML = fieldsHtml;
    const modal = $('promptModal');
    modal.classList.remove('hidden');
    const done = (val) => { modal.classList.add('hidden'); $('promptOk').onclick = $('promptCancel').onclick = null; resolve(val); };
    $('promptOk').onclick = () => {
      const data = {};
      modal.querySelectorAll('[name]').forEach(el => data[el.name] = el.type === 'checkbox' ? el.checked : el.value);
      done(data);
    };
    $('promptCancel').onclick = () => done(null);
    const first = modal.querySelector('input,select,textarea'); if (first) first.focus();
  });
}

