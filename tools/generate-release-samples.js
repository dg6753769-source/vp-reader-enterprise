/* ============================================================================
   VP Reader Enterprise — Release Validator Sample Generator
   Generates ready-to-inspect artifacts in release-samples/ for external
   validation in Adobe Acrobat, Foxit, veraPDF, and Microsoft Office / LibreOffice.
============================================================================ */
'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { PDFDocument, PDFName, PDFString, StandardFonts, rgb } = require('pdf-lib');

const VPCore = require('../src/core-engine.js');
const { batchRedactAndExport } = require('./batch-redact-export.js');

const OUT_DIR = path.resolve(__dirname, '..', 'release-samples');

async function main() {
  await fsp.mkdir(OUT_DIR, { recursive: true });

  // 1. ISO 32000 /ByteRange + /Type /Sig signed PDF
  const signDoc = await PDFDocument.create();
  const font = await signDoc.embedFont(StandardFonts.Helvetica);
  const bold = await signDoc.embedFont(StandardFonts.HelveticaBold);
  const sp = signDoc.addPage([612, 792]);
  sp.drawText('VP Reader Enterprise v3.0.0 — Cryptographic Signature Sample', { x: 56, y: 730, size: 15, font: bold });
  sp.drawText('Signed with WebCrypto ECDSA-P256-SHA256 using ISO 32000 /ByteRange & /Type /Sig.', { x: 56, y: 700, size: 11, font });
  const identity = await VPCore.CryptoSign.generateSignerIdentity({
    name: 'VP Reader Release Authority',
    email: 'release@vpreader.org',
    reason: 'Official v3.0.0 Interoperability Verification'
  });
  const { signedBytes } = await VPCore.CryptoSign.signPdfBytes(await signDoc.save({ useObjectStreams: false }), identity);
  const signedPath = path.join(OUT_DIR, 'signed-sample.pdf');
  await fsp.writeFile(signedPath, signedBytes);

  // 2. ISO 19005-2 PDF/A-2b archival PDF with sRGB OutputIntent
  const pdfaDoc = await PDFDocument.create();
  const pf = await pdfaDoc.embedFont(StandardFonts.Helvetica);
  const ap = pdfaDoc.addPage([595, 842]);
  ap.drawText('VP Reader Enterprise v3.0.0 — PDF/A-2b (ISO 19005-2) Archival Sample', { x: 50, y: 780, size: 14, font: pf });
  pdfaDoc.setTitle('VP Reader v3.0.0 PDF/A-2b Sample');
  pdfaDoc.setAuthor('VP Reader Enterprise');
  const xmpXml = VPCore.Archival.buildPdfAXmpPacket({
    title: 'VP Reader v3.0.0 PDF/A-2b Sample',
    author: 'VP Reader Enterprise',
    part: '2',
    conformance: 'B'
  });
  const xmpBytes = new TextEncoder().encode(xmpXml);
  const metaRef = pdfaDoc.context.register(pdfaDoc.context.stream(xmpBytes, {
    Type: 'Metadata',
    Subtype: 'XML',
    Length: xmpBytes.length
  }));
  pdfaDoc.catalog.set(PDFName.of('Metadata'), metaRef);
  VPCore.Archival.attachSrgbOutputIntent(pdfaDoc, PDFName, PDFString);
  const pdfaPath = path.join(OUT_DIR, 'archival-pdfa2b.pdf');
  await fsp.writeFile(pdfaPath, await pdfaDoc.save({ useObjectStreams: false }));

  // 3. OpenXML Office Round-Trip Samples (.docx, .xlsx, .pptx)
  const officePages = [
    {
      pageNumber: 1,
      items: [
        { str: 'VP Reader v3.0.0 Quarterly Summary', transform: [18, 0, 0, 18, 50, 740] },
        { str: 'Department', transform: [12, 0, 0, 12, 50, 690] },
        { str: 'Allocation', transform: [12, 0, 0, 12, 240, 690] },
        { str: 'Engineering', transform: [12, 0, 0, 12, 50, 670] },
        { str: '125000', transform: [12, 0, 0, 12, 240, 670] },
        { str: 'Security & QA', transform: [12, 0, 0, 12, 50, 650] },
        { str: '64000', transform: [12, 0, 0, 12, 240, 650] }
      ]
    }
  ];
  const docxPath = path.join(OUT_DIR, 'export-sample.docx');
  const xlsxPath = path.join(OUT_DIR, 'export-sample.xlsx');
  const pptxPath = path.join(OUT_DIR, 'export-sample.pptx');
  await fsp.writeFile(docxPath, VPCore.OfficeConverter.exportToDocxBytes(officePages, 'VP Reader v3.0.0 Sample'));
  await fsp.writeFile(xlsxPath, VPCore.OfficeConverter.exportToXlsxBytes(officePages, 'Summary'));
  await fsp.writeFile(pptxPath, VPCore.OfficeConverter.exportToPptxBytes(officePages, 'VP Reader v3.0.0 Deck'));

  // 4. --strict-verify Batch Redacted PDF + Audit Manifest
  const tmpIn = await fsp.mkdtemp(path.join(os.tmpdir(), 'vp-samples-in-'));
  const tmpOut = await fsp.mkdtemp(path.join(os.tmpdir(), 'vp-samples-out-'));
  const redSrc = await PDFDocument.create();
  const rf = await redSrc.embedFont(StandardFonts.Helvetica);
  const rp = redSrc.addPage([612, 792]);
  rp.drawText('CONFIDENTIAL_SSN_000_11_2222', { x: 72, y: 700, size: 12, font: rf, color: rgb(0, 0, 0) });
  rp.drawText('PUBLIC_RECORD_APPROVED', { x: 72, y: 650, size: 12, font: rf, color: rgb(0, 0, 0) });
  await fsp.writeFile(path.join(tmpIn, 'redacted.pdf'), await redSrc.save({ useObjectStreams: false }));

  await batchRedactAndExport({
    inputDir: tmpIn,
    outputDir: tmpOut,
    redactions: [{ page: 1, x: 70, y: 695, width: 230, height: 20, reason: 'PII' }],
    redactPatterns: ['CONFIDENTIAL_SSN_000_11_2222'],
    scrubMetadata: true,
    scrubContentStream: true,
    strictVerify: true
  });

  const redactedOutPath = path.join(OUT_DIR, 'redacted-verified.pdf');
  const manifestOutPath = path.join(OUT_DIR, 'redaction-manifest.json');
  await fsp.copyFile(path.join(tmpOut, 'redacted.redacted.pdf'), redactedOutPath);
  await fsp.copyFile(path.join(tmpOut, 'redaction-manifest.json'), manifestOutPath);
  await fsp.rm(tmpIn, { recursive: true, force: true });
  await fsp.rm(tmpOut, { recursive: true, force: true });

  console.log('Generated release-samples/ artifacts:');
  [signedPath, pdfaPath, docxPath, xlsxPath, pptxPath, redactedOutPath, manifestOutPath].forEach(p => {
    console.log(' -', path.relative(path.resolve(__dirname, '..'), p), `(${fs.statSync(p).size} bytes)`);
  });
}

main().catch((err) => {
  console.error('Failed to generate release samples:', err);
  process.exit(1);
});
