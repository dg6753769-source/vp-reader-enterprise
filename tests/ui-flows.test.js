'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createMockDOM } = require('./dom-harness.js');

const corePath = path.join(__dirname, '..', 'src', 'core-engine.js');
const VPCore = fs.existsSync(corePath) ? require(corePath) : null;

let pdfLib = null;
try { pdfLib = require('pdf-lib'); } catch (_) { /* optional */ }

/* ---------------- DOM harness behaviour ---------------- */

test('harness: elements, ids, classList and attributes', () => {
  const { document } = createMockDOM();
  const el = document.register('searchBar', 'div', { class: 'bar hidden' });
  assert.equal(document.getElementById('searchBar'), el);
  assert.ok(el.classList.contains('hidden'));
  assert.equal(el.classList.toggle('hidden'), false);
  assert.equal(el.classList.contains('hidden'), false);
  el.classList.toggle('hidden', true);
  assert.equal(el.className, 'bar hidden');

  el.setAttribute('data-page-num', '4');
  assert.equal(el.getAttribute('data-page-num'), '4');
  assert.equal(el.dataset.pageNum, '4');
  assert.equal(el.getAttribute('missing'), null);

  const child = document.createElement('span');
  child.id = 'late';
  el.appendChild(child);
  assert.equal(document.getElementById('late'), child, 'ids assigned before append are indexed');
  assert.equal(el.children.length, 1);
  assert.ok(document.body.contains(child));
});

test('harness: events bubble, stop, once, and removeEventListener', () => {
  const { document, Event } = createMockDOM();
  const parent = document.register('menu');
  const btn = document.createElement('button');
  parent.appendChild(btn);
  const log = [];
  const onParent = () => log.push('parent');
  parent.addEventListener('click', onParent);
  btn.addEventListener('click', () => log.push('btn'), { once: true });

  btn.click();
  btn.click();
  assert.deepEqual(log, ['btn', 'parent', 'parent']);

  parent.removeEventListener('click', onParent);
  btn.click();
  assert.equal(log.length, 3);

  const ev = new Event('custom', { bubbles: true });
  btn.addEventListener('custom', e => { e.stopPropagation(); e.preventDefault(); });
  parent.addEventListener('custom', () => log.push('should-not-run'));
  assert.equal(btn.dispatchEvent(ev), false, 'defaultPrevented => false');
  assert.equal(log.includes('should-not-run'), false);
});

test('harness: checkbox click toggles checked and fires change', () => {
  const { document } = createMockDOM();
  const cb = document.register('chkSyncScroll', 'input', { type: 'checkbox' });
  let changes = 0;
  cb.addEventListener('change', () => changes++);
  cb.click();
  assert.equal(cb.checked, true);
  cb.click();
  assert.equal(cb.checked, false);
  assert.equal(changes, 2);
});

test('harness: textContent / innerHTML / value', () => {
  const { document } = createMockDOM();
  const el = document.createElement('div');
  el.innerHTML = '<b>3</b>/10';
  assert.equal(el.textContent, '3/10');
  el.textContent = 'No matches';
  assert.equal(el.innerHTML, 'No matches');
  const input = document.createElement('input');
  input.value = 'regex';
  assert.equal(input.value, 'regex');
});

/* ---------------- UI flows (mirroring app.js patterns) ---------------- */

test('UI flow: search option toggles flip state and active class', () => {
  const { document } = createMockDOM();
  const search = { caseSensitive: false, wholeWord: false, regex: false, allDocs: false };
  const map = { btnSearchCase: 'caseSensitive', btnSearchWord: 'wholeWord', btnSearchRegex: 'regex', btnSearchAllDocs: 'allDocs' };
  for (const [id, key] of Object.entries(map)) {
    const btn = document.register(id, 'button');
    btn.addEventListener('click', () => { search[key] = !search[key]; btn.classList.toggle('active', search[key]); });
  }
  document.getElementById('btnSearchRegex').click();
  document.getElementById('btnSearchCase').click();
  document.getElementById('btnSearchCase').click();
  assert.deepEqual(search, { caseSensitive: false, wholeWord: false, regex: true, allDocs: false });
  assert.ok(document.getElementById('btnSearchRegex').classList.contains('active'));
  assert.ok(!document.getElementById('btnSearchCase').classList.contains('active'));
});

test('UI flow: edit-mode ribbon swap and modal close via Escape', () => {
  const { document, window, Event } = createMockDOM();
  const ribbon = document.register('ribbon', 'div', { class: 'hidden' });
  const cmdbar = document.register('cmdbar');
  const modal = document.register('cmdPaletteModal', 'div', { class: 'modal' });
  document.register('btnEditMode', 'button').addEventListener('click', () => { ribbon.classList.remove('hidden'); cmdbar.classList.add('hidden'); });
  document.register('ribbonClose', 'button').addEventListener('click', () => { ribbon.classList.add('hidden'); cmdbar.classList.remove('hidden'); });
  window.addEventListener('keydown', e => { if (e.key === 'Escape') modal.classList.add('hidden'); });

  document.getElementById('btnEditMode').click();
  assert.ok(!ribbon.classList.contains('hidden'));
  assert.ok(cmdbar.classList.contains('hidden'));
  document.getElementById('ribbonClose').click();
  assert.ok(ribbon.classList.contains('hidden'));

  window.dispatchEvent(new Event('keydown', { key: 'Escape' }));
  assert.ok(modal.classList.contains('hidden'));
});

/* ---------------- persistence ---------------- */

test('persistence: settings and annotations survive a simulated reload', () => {
  const { localStorage } = createMockDOM();
  const DEFAULTS = { theme: 'dark', rememberPage: true, color: '#e53935' };
  const load = () => ({ ...DEFAULTS, ...JSON.parse(localStorage.getItem('vpr-settings') || '{}') });

  assert.deepEqual(load(), DEFAULTS);
  const s = load(); s.theme = 'sepia';
  localStorage.setItem('vpr-settings', JSON.stringify(s));
  localStorage.setItem('vpr-annots-fp1', JSON.stringify([{ id: 1, type: 'note', page: 2, text: 'x' }]));

  assert.equal(load().theme, 'sepia', 'reload reads persisted value');
  assert.equal(JSON.parse(localStorage.getItem('vpr-annots-fp1'))[0].page, 2);
  assert.equal(localStorage.length, 2);

  localStorage.removeItem('vpr-annots-fp1');
  assert.equal(localStorage.getItem('vpr-annots-fp1'), null);
  localStorage.setItem('n', 5);
  assert.equal(localStorage.getItem('n'), '5', 'values are stringified like real Storage');
  localStorage.clear();
  assert.equal(localStorage.length, 0);
  assert.deepEqual(load(), DEFAULTS);
});

test('persistence: core StorageEngine falls back to memory without indexedDB', { skip: !VPCore }, async () => {
  const storage = new VPCore.StorageEngine();
  await storage.saveDocumentRecord({ id: 'fp-x', fileName: 'a.pdf', bytes: new Uint8Array([1, 2, 3]), currentPage: 7 });
  const rec = await storage.loadDocumentRecord('a.pdf');
  assert.equal(rec.currentPage, 7);
  assert.deepEqual([...rec.bytes], [1, 2, 3]);
  await storage.deleteDocumentRecord('fp-x');
  assert.equal(await storage.loadDocumentRecord('fp-x'), null);
});

/* ---------------- core engine round-trips ---------------- */

test('core: XFDF round-trip preserves special characters', { skip: !VPCore }, () => {
  const src = [{ id: 7, type: 'callout', page: 3, pos: { x: 10, y: 20 }, color: '#000000', text: 'A & B < C > "D"' }];
  const xml = VPCore.XFDF.exportToXFDF(src, 'x&y.pdf');
  assert.ok(xml.includes('x&amp;y.pdf'));
  const back = VPCore.XFDF.importFromXFDF(xml);
  assert.equal(back[0].text, 'A & B < C > "D"');
  assert.equal(back[0].page, 3);
});

test('core: XFDF import of foreign (non-VP) Acrobat-style markup', { skip: !VPCore }, () => {
  const xml = '<xfdf><annots><highlight page="0" rect="10,20,110,34" color="#FFFF00" title="Ann"><contents>hi</contents></highlight></annots></xfdf>';
  const [a] = VPCore.XFDF.importFromXFDF(xml);
  assert.equal(a.type, 'highlight');
  assert.equal(a.page, 1);
  assert.deepEqual(a.rects[0], { x1: 10, y1: 20, x2: 110, y2: 34 });
  assert.equal(a.author, 'Ann');
});

test('core: search options and invalid regex handling', { skip: !VPCore }, () => {
  const pages = [{ pageNumber: 1, items: [{ str: 'Total TOTAL total' }] }];
  assert.equal(VPCore.Search.searchDocumentPages(pages, 'total').length, 3);
  assert.equal(VPCore.Search.searchDocumentPages(pages, 'total', { caseSensitive: true }).length, 1);
  assert.deepEqual(VPCore.Search.searchDocumentPages(pages, '(', { regex: true }), [], 'invalid regex yields no matches, not a throw');
});

test('core: measurement with metric calibration', { skip: !VPCore }, () => {
  const scale = { ppu: 72 / 2.54, unit: 'cm' }; // 1 cm in points
  const label = VPCore.Measure.formatMeasurement({ p1: { x: 0, y: 0 }, p2: { x: 72, y: 0 } }, scale);
  assert.equal(label, '2.54 cm');
  assert.equal(VPCore.Measure.polygonAreaPoints([{ x: 0, y: 0 }, { x: 1, y: 0 }]), 0, 'degenerate polygon');
});

/* ---------------- batch redaction tool ---------------- */

test('tool: batchRedactAndExport scrubs content stream, normalizes CropBox/rotation, scrubs metadata, writes manifest', { skip: !pdfLib && 'pdf-lib not installed' }, async () => {
  const zlib = require('node:zlib');
  const { batchRedactAndExport, normalizeRedactionBox } = require('../tools/batch-redact-export.js');
  const { PDFDocument, StandardFonts, degrees } = pdfLib;
  const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'vpr-redact-'));
  const inDir = path.join(tmp, 'in'); const outDir = path.join(tmp, 'out');
  await fsp.mkdir(inDir);

  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage([612, 792]);
  p1.drawText('SSN 123-45-6789', { x: 72, y: 700, size: 12, font });
  p1.drawText('PUBLIC SAFE LINE', { x: 72, y: 480, size: 12, font });
  const p2 = doc.addPage([612, 792]);
  p2.setCropBox(36, 48, 540, 696);
  p2.setRotation(degrees(90));
  doc.setTitle('Secret Title'); doc.setAuthor('Jane Doe');
  await fsp.writeFile(path.join(inDir, 'case.pdf'), await doc.save());
  await fsp.writeFile(path.join(inDir, 'broken.pdf'), 'not a pdf');
  await fsp.writeFile(path.join(inDir, 'notes.txt'), 'ignore me');

  // Verify CropBox + 90-deg rotation coordinate normalization directly
  const norm90 = normalizeRedactionBox({ x: 10, y: 20, width: 100, height: 30 }, p2);
  assert.equal(norm90.angle, 90);
  assert.equal(norm90.x, 36 + (540 - 20 - 30));
  assert.equal(norm90.y, 48 + 10);
  assert.equal(norm90.width, 30);
  assert.equal(norm90.height, 100);

  // Also test 180 and 270 rotation normalization
  p2.setRotation(degrees(180));
  const norm180 = normalizeRedactionBox({ x: 10, y: 20, width: 100, height: 30 }, p2);
  assert.equal(norm180.x, 36 + (540 - 10 - 100));
  assert.equal(norm180.y, 48 + (696 - 20 - 30));

  p2.setRotation(degrees(270));
  const norm270 = normalizeRedactionBox({ x: 10, y: 20, width: 100, height: 30 }, p2);
  assert.equal(norm270.x, 36 + 20);
  assert.equal(norm270.y, 48 + (696 - 10 - 100));

  const { manifest } = await batchRedactAndExport({
    inputDir: inDir, outputDir: outDir,
    redactions: [
      { page: 1, x: 70, y: 695, width: 160, height: 18, reason: 'PII' },
      { page: 9, x: 0, y: 0, width: 10, height: 10 },
      { page: 'all', x: 500, y: 20, width: 20, height: 8, reason: 'too small for label' },
    ],
  });

  assert.equal(manifest.summary.processed, 1);
  assert.equal(manifest.summary.failed, 1);
  assert.equal(manifest.contentStreamScrubbed, true);
  assert.equal(manifest.summary.totalTextOperatorsScrubbed, 1);
  const rec = manifest.files.find(f => f.input === 'case.pdf');
  assert.equal(rec.applied.length, 3); // rule0 on p1 + rule2 on p1,p2
  assert.equal(rec.applied[0].labelDrawn, true);
  assert.equal(rec.applied.find(a => a.ruleIndex === 2).labelDrawn, false);
  assert.deepEqual(rec.skipped, [{ ruleIndex: 1, page: 9, reason: 'page-out-of-range' }]);

  const outBytes = await fsp.readFile(path.join(outDir, 'case.redacted.pdf'));
  const out = await PDFDocument.load(outBytes);
  assert.equal(out.getPageCount(), 2);
  assert.ok(!out.getTitle());
  assert.ok(!out.getAuthor());
  assert.ok(fs.existsSync(path.join(outDir, 'redaction-manifest.json')));

  // Verify the redacted SSN is completely scrubbed from all content streams while PUBLIC SAFE LINE remains
  let allStreams = '';
  for (const [, obj] of out.context.enumerateIndirectObjects()) {
    if (obj && obj.contents) {
      let buf = Buffer.from(obj.contents);
      try { buf = zlib.inflateSync(buf); } catch (_) {}
      allStreams += buf.toString('latin1');
    }
  }
  const ssnHex = Buffer.from('SSN 123-45-6789').toString('hex').toUpperCase();
  const safeHex = Buffer.from('PUBLIC SAFE LINE').toString('hex').toUpperCase();
  assert.equal(allStreams.includes(ssnHex), false, 'Redacted SSN must be stripped from content stream');
  assert.equal(allStreams.includes('SSN 123-45-6789'), false, 'Redacted literal SSN must not appear');
  assert.equal(allStreams.includes(safeHex), true, 'Unredacted line on same page must remain intact');

  // Verify --strict-verify catches residual leaks when content-stream scrubbing is disabled
  const outNoScrub = path.join(tmp, 'out-noscrub');
  const { manifest: strictFailManifest } = await batchRedactAndExport({
    inputDir: inDir,
    outputDir: outNoScrub,
    scrubContentStream: false,
    strictVerify: true,
    redactPatterns: ['SSN 123-45-6789'],
    redactions: [{ page: 1, x: 70, y: 695, width: 160, height: 18, reason: 'PII' }],
  });
  const caseNoScrub = strictFailManifest.files.find(f => f.input === 'case.pdf');
  assert.equal(caseNoScrub.status, 'leak-detected');
  assert.equal(caseNoScrub.leakCheckPassed, false);
  assert.ok(caseNoScrub.leaksDetected.includes('SSN 123-45-6789'));

  await assert.rejects(() => batchRedactAndExport({ inputDir: inDir, outputDir: outDir, redactions: [{ page: 1, x: 0, y: 0, width: -1, height: 5 }] }), /width\/height/);
  await fsp.rm(tmp, { recursive: true, force: true });
});
