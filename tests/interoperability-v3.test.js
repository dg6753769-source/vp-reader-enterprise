/* ============================================================================
   VP Reader Enterprise v3.0.0 — External Standards & Interoperability Suite
   Verifies:
   1. ISO 32000 /ByteRange + /Type /Sig digital signatures & tamper rejection
   2. PDF/A-2b (ISO 19005-2) XMP + /OutputIntents (GTS_PDFA1 / sRGB)
   3. OpenXML Office (.docx, .xlsx, .pptx) ZIP structure & XML entity escaping
   4. Stream-level BT..ET & XObject matrix rewriting + --strict-verify redaction
   5. Air-gapped offline & Electron desktop asset completeness
============================================================================ */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { PDFDocument, PDFName, PDFString, StandardFonts, rgb } = require('pdf-lib');

const VPCore = require('../src/core-engine.js');
const { batchRedactAndExport } = require('../tools/batch-redact-export.js');

const ROOT = path.resolve(__dirname, '..');

function extractZipEntryText(zipBytes, targetName) {
  const buf = Buffer.from(zipBytes);
  const nameBuf = Buffer.from(targetName, 'utf8');
  let pos = 0;
  while (pos + 30 <= buf.length) {
    if (buf.readUInt32LE(pos) !== 0x04034b50) break;
    const nameLen = buf.readUInt16LE(pos + 26);
    const extraLen = buf.readUInt16LE(pos + 28);
    const dataSize = buf.readUInt32LE(pos + 18);
    const entryName = buf.subarray(pos + 30, pos + 30 + nameLen);
    const dataStart = pos + 30 + nameLen + extraLen;
    if (entryName.equals(nameBuf)) {
      return buf.subarray(dataStart, dataStart + dataSize).toString('utf8');
    }
    pos = dataStart + dataSize;
  }
  return null;
}

test('v3.0 Interop 1: ISO 32000 /ByteRange + /Type /Sig digital signature & tamper rejection', async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pg = doc.addPage([612, 792]);
  pg.drawText('ISO 32000 Signature Interoperability Contract', { x: 72, y: 720, size: 14, font });
  const baseBytes = await doc.save({ useObjectStreams: false });

  const id = await VPCore.CryptoSign.generateSignerIdentity({
    name: 'VP Legal Authority',
    email: 'legal@vpreader.org',
    reason: 'Binding Approval'
  });
  const { signedBytes } = await VPCore.CryptoSign.signPdfBytes(baseBytes, id);
  const raw = Buffer.from(signedBytes).toString('latin1');

  assert.ok(raw.includes('/Type /Sig'), 'Contains /Type /Sig');
  assert.ok(raw.includes('/Filter /Adobe.PPKLite'), 'Contains /Filter /Adobe.PPKLite');
  assert.ok(raw.includes('/SubFilter /adbe.pkcs7.detached'), 'Contains /SubFilter /adbe.pkcs7.detached');

  const brMatch = raw.match(/\/ByteRange\s*\[\s*0\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/);
  assert.ok(brMatch, 'Contains valid /ByteRange array');
  const len1 = parseInt(brMatch[1], 10);
  const off2 = parseInt(brMatch[2], 10);
  const len2 = parseInt(brMatch[3], 10);
  assert.ok(len1 > 0 && off2 > len1, 'ByteRange offsets are strictly increasing');
  assert.equal(off2 + len2, signedBytes.length, 'ByteRange spans exact signed PDF file length');

  const contentsMatch = raw.match(/\/Contents\s*<([0-9A-Fa-f]+)>/);
  assert.ok(contentsMatch && contentsMatch[1].length >= 128, 'Contains non-empty DER CMS hex payload');

  const ok = await VPCore.CryptoSign.verifyPdfBytes(signedBytes);
  assert.equal(ok.signed, true);
  assert.equal(ok.valid, true);
  assert.equal(ok.tampered, false);

  const tampered = new Uint8Array(signedBytes);
  tampered[20] ^= 0x01;
  const bad = await VPCore.CryptoSign.verifyPdfBytes(tampered);
  assert.equal(bad.signed, true);
  assert.equal(bad.valid, false);
  assert.equal(bad.tampered, true);
  assert.equal(bad.status, 'TAMPERED_CONTENT');
});

test('v3.0 Interop 2: PDF/A-2b (ISO 19005-2) XMP + sRGB /OutputIntents validation', async () => {
  const outPdf = await PDFDocument.create();
  outPdf.addPage([595, 842]);
  outPdf.setTitle('Archival Record 2026');
  outPdf.setAuthor('VP Reader Enterprise');

  const xmpXml = VPCore.Archival.buildPdfAXmpPacket({
    title: 'Archival Record 2026',
    author: 'VP Reader Enterprise',
    part: '2',
    conformance: 'B'
  });
  const xmpBytes = new TextEncoder().encode(xmpXml);
  const metaRef = outPdf.context.register(outPdf.context.stream(xmpBytes, {
    Type: 'Metadata',
    Subtype: 'XML',
    Length: xmpBytes.length
  }));
  outPdf.catalog.set(PDFName.of('Metadata'), metaRef);
  VPCore.Archival.attachSrgbOutputIntent(outPdf, PDFName, PDFString);

  const saved = await outPdf.save({ useObjectStreams: false });
  const raw = Buffer.from(saved).toString('latin1');

  assert.ok(raw.includes('<pdfaid:part>2</pdfaid:part>'));
  assert.ok(raw.includes('<pdfaid:conformance>B</pdfaid:conformance>'));
  assert.ok(raw.includes('/OutputIntents'));
  assert.ok(raw.includes('/GTS_PDFA1'));
  assert.ok(raw.includes('sRGB IEC61966-2.1'));
  assert.equal(/\/JavaScript\b|\/JS\b/.test(raw), false);
  assert.equal(/\/Encrypt\b/.test(raw), false);

  const audit = VPCore.Archival.validatePdfACompliance(saved);
  assert.equal(audit.compliant, true);
  assert.equal(audit.hasOutputIntent, true);
  assert.equal(audit.profile, 'PDF/A-2b');
});

test('v3.0 Interop 3: OpenXML (.docx, .xlsx, .pptx) ZIP headers & XML entity escaping', () => {
  const pages = [
    {
      pageNumber: 1,
      items: [
        { str: 'R&D Budget <Q4> & Projections', transform: [18, 0, 0, 18, 50, 740] },
        { str: 'Category', transform: [12, 0, 0, 12, 50, 690] },
        { str: 'Amount', transform: [12, 0, 0, 12, 240, 690] },
        { str: 'Core <WASM>', transform: [12, 0, 0, 12, 50, 670] },
        { str: '42000', transform: [12, 0, 0, 12, 240, 670] }
      ]
    },
    {
      pageNumber: 2,
      items: [
        { str: 'Summary > Baseline', transform: [14, 0, 0, 14, 50, 720] }
      ]
    }
  ];

  const artifacts = [
    { bytes: VPCore.OfficeConverter.exportToDocxBytes(pages, 'Report'), part: 'word/document.xml', expect: 'R&amp;D Budget &lt;Q4&gt; &amp; Projections' },
    { bytes: VPCore.OfficeConverter.exportToXlsxBytes(pages, 'Sheet1'), part: 'xl/worksheets/sheet1.xml', expect: '<v>42000</v>' },
    { bytes: VPCore.OfficeConverter.exportToPptxBytes(pages, 'Deck'), part: 'ppt/slides/slide1.xml', expect: 'Core &lt;WASM&gt;' }
  ];

  for (const art of artifacts) {
    const buf = Buffer.from(art.bytes);
    assert.equal(buf.readUInt32LE(0), 0x04034b50, `${art.part} starts with local file header PK\\x03\\x04`);
    assert.ok(buf.includes(Buffer.from([0x50, 0x4b, 0x01, 0x02])), `${art.part} includes central directory PK\\x01\\x02`);
    assert.ok(buf.includes(Buffer.from([0x50, 0x4b, 0x05, 0x06])), `${art.part} includes EOCD PK\\x05\\x06`);
    assert.ok(extractZipEntryText(art.bytes, '[Content_Types].xml'), `${art.part} has [Content_Types].xml`);
    assert.ok(extractZipEntryText(art.bytes, '_rels/.rels'), `${art.part} has _rels/.rels`);

    const xml = extractZipEntryText(art.bytes, art.part);
    assert.ok(xml && xml.includes(art.expect), `${art.part} contains properly escaped XML content`);
    assert.equal(/&(?!amp;|lt;|gt;|quot;|apos;)/.test(xml), false, `${art.part} has zero unescaped ampersands`);
  }
});

test('v3.0 Interop 4: Stream-level text/XObject replacement & --strict-verify zero-leak redaction', async () => {
  const stream = 'BT /F1 12 Tf 72 700 Td (CONFIDENTIAL_TOKEN_99) Tj ET\nq 120 0 0 80 72 520 cm /Im1 Do Q';
  const rwText = VPCore.NativeEditor.rewriteStreamTextRuns(stream, [
    { originalText: 'CONFIDENTIAL_TOKEN_99', newText: 'PUBLIC_SUMMARY_01' }
  ]);
  assert.equal(rwText.replacedCount, 1);
  assert.equal(rwText.stream.includes('CONFIDENTIAL_TOKEN_99'), false, 'Old text operator removed without duplicates');
  assert.ok(rwText.stream.includes('(PUBLIC_SUMMARY_01) Tj'));

  const rwImg = VPCore.NativeEditor.rewriteStreamImageMatrix(rwText.stream, 'Im1', { x: 90, y: 500, width: 240, height: 160 });
  assert.equal(rwImg.updatedCount, 1);
  assert.ok(rwImg.stream.includes('240.00 0 0 160.00 90.00 500.00 cm'));

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'vp-v3-redact-'));
  const inDir = path.join(tmpDir, 'in');
  const outDir = path.join(tmpDir, 'out');
  await fsp.mkdir(inDir, { recursive: true });
  await fsp.mkdir(outDir, { recursive: true });

  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pg = pdf.addPage([612, 792]);
  pg.drawText('SECRET_SSN_987654321', { x: 72, y: 700, size: 12, font, color: rgb(0, 0, 0) });
  await fsp.writeFile(path.join(inDir, 'interop.pdf'), await pdf.save({ useObjectStreams: false }));

  const { manifest } = await batchRedactAndExport({
    inputDir: inDir,
    outputDir: outDir,
    redactions: [{ page: 1, x: 70, y: 695, width: 220, height: 20, reason: 'PII' }],
    redactPatterns: ['SECRET_SSN_987654321'],
    scrubMetadata: true,
    scrubContentStream: true,
    strictVerify: true
  });

  assert.equal(manifest.summary.processed, 1);
  assert.equal(manifest.summary.totalTextOperatorsScrubbed >= 1, true);
  await fsp.rm(tmpDir, { recursive: true, force: true });
});

test('v3.0 Interop 5: Air-gapped offline & desktop wrapper asset completeness', () => {
  const requiredPaths = [
    'index.html',
    'styles.css',
    'app.js',
    'manifest.json',
    'sw.js',
    'src/core-engine.js',
    'js/icons-and-state.js',
    'js/annotator.js',
    'js/enterprise-suite.js',
    'vendor/pdf.min.js',
    'vendor/pdf.worker.min.js',
    'vendor/pdf-lib.min.js',
    'vendor/cmaps/UniGB-UTF16-H.bcmap',
    'workers/ocr-worker.js',
    'electron/main.js',
    'electron/preload.js'
  ];
  for (const rel of requiredPaths) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), true, `Offline/desktop asset exists: ${rel}`);
  }
});
