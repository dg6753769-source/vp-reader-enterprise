'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const VPCore = require('../src/core-engine.js');

test('1. StorageEngine: memory/IDB persistence round-trip for documents and workspace session', async () => {
  const storage = new VPCore.StorageEngine();
  const sampleBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  const id = await storage.saveDocumentRecord({
    id: 'fp_test_123',
    fileName: 'contract.pdf',
    bytes: sampleBytes,
    annotations: [{ id: 1, type: 'highlight', page: 1, text: 'Important clause' }],
    bookmarks: [1, 3],
    currentPage: 2
  });
  assert.equal(id, 'fp_test_123');

  const loadedById = await storage.loadDocumentRecord('fp_test_123');
  assert.ok(loadedById);
  assert.equal(loadedById.fileName, 'contract.pdf');
  assert.equal(loadedById.bytes.byteLength, 8);
  assert.equal(loadedById.annotations.length, 1);
  assert.deepEqual(loadedById.bookmarks, [1, 3]);

  const loadedByName = await storage.loadDocumentRecord('contract.pdf');
  assert.ok(loadedByName);
  assert.equal(loadedByName.id, 'fp_test_123');

  await storage.saveWorkspaceSession({ openDocNames: ['contract.pdf'], activeIndex: 0, viewMode: 'book' });
  const sess = await storage.loadWorkspaceSession();
  assert.deepEqual(sess.openDocNames, ['contract.pdf']);
  assert.equal(sess.viewMode, 'book');
});

test('2. XFDF Serialization: round-trip export and import of rich annotations & threaded replies', () => {
  const annotations = [
    {
      id: 10,
      type: 'note',
      page: 2,
      pos: { x: 120, y: 640 },
      color: '#ffd400',
      author: 'Alice',
      status: 'Accepted',
      text: 'Verify indemnification limit',
      replies: [{ author: 'Bob', text: 'Confirmed at $1M cap', time: '10:30' }]
    },
    {
      id: 11,
      type: 'highlight',
      page: 1,
      rects: [{ x1: 50, y1: 700, x2: 240, y2: 714 }],
      color: '#43a047',
      opacity: 0.8,
      text: 'Highlighted passage'
    }
  ];

  const xfdfXml = VPCore.XFDF.exportToXFDF(annotations, 'agreement.pdf');
  assert.ok(xfdfXml.includes('<xfdf xmlns="http://ns.adobe.com/xfdf/"'));
  assert.ok(xfdfXml.includes('Verify indemnification limit'));

  const imported = VPCore.XFDF.importFromXFDF(xfdfXml);
  assert.equal(imported.length, 2);
  assert.equal(imported[0].type, 'note');
  assert.equal(imported[0].status, 'Accepted');
  assert.equal(imported[0].replies.length, 1);
  assert.equal(imported[0].replies[0].author, 'Bob');
  assert.equal(imported[1].type, 'highlight');
  assert.equal(imported[1].rects.length, 1);
});

test('3. Calibrated Measurement Engine: distance, perimeter, and polygon area', () => {
  const scale = { ppu: 72, unit: 'in' }; // 72 points = 1 inch

  const distAnnot = { type: 'measure', measureMode: 'distance', p1: { x: 0, y: 0 }, p2: { x: 144, y: 0 } };
  assert.equal(VPCore.Measure.formatMeasurement(distAnnot, scale), '2.00 in');

  const perimAnnot = {
    type: 'measure',
    measureMode: 'perimeter',
    points: [{ x: 0, y: 0 }, { x: 72, y: 0 }, { x: 72, y: 72 }]
  };
  assert.equal(VPCore.Measure.formatMeasurement(perimAnnot, scale), '2.00 in');

  // 2 in x 3 in rectangle = 6.00 in^2 area, 10.00 in perimeter
  const areaAnnot = {
    type: 'measure',
    measureMode: 'area',
    points: [{ x: 0, y: 0 }, { x: 144, y: 0 }, { x: 144, y: 216 }, { x: 0, y: 216 }]
  };
  assert.equal(VPCore.Measure.formatMeasurement(areaAnnot, scale), '6.00 in² (P: 10.00 in)');
});

test('4. Advanced Search & Auto-Outline Engine: regex, case-sensitive, whole-word, and heading extraction', () => {
  const samplePages = [
    {
      pageNumber: 1,
      items: [
        { str: '1. EXECUTIVE SUMMARY', transform: [20, 0, 0, 20, 50, 750] },
        { str: 'The cat sat on the catalog mat in 2026.', transform: [12, 0, 0, 12, 50, 700] }
      ]
    },
    {
      pageNumber: 2,
      items: [
        { str: '2. SYSTEM ARCHITECTURE', transform: [18, 0, 0, 18, 50, 750] },
        { str: 'Zero-cost client-side execution with WebAssembly and OPFS.', transform: [12, 0, 0, 12, 50, 700] }
      ]
    }
  ];

  // Whole-word match for "cat" should not match "catalog"
  const wholeMatches = VPCore.Search.searchDocumentPages(samplePages, 'cat', { wholeWord: true });
  assert.equal(wholeMatches.length, 1);
  assert.equal(wholeMatches[0].page, 1);

  // Regex match for 4-digit year
  const regexMatches = VPCore.Search.searchDocumentPages(samplePages, '\\b20\\d{2}\\b', { regex: true });
  assert.equal(regexMatches.length, 1);
  assert.equal(regexMatches[0].matchText, '2026');

  // Auto-Outline heading extraction
  const headings = VPCore.Search.generateAutoOutline(samplePages);
  assert.ok(headings.length >= 2);
  assert.equal(headings[0].title, '1. EXECUTIVE SUMMARY');
  assert.equal(headings[1].title, '2. SYSTEM ARCHITECTURE');
});

test('5. Semantic Document Intelligence: BM25 indexing, verifiable BBox citations & executive summary', () => {
  const pages = [
    {
      pageNumber: 1,
      items: [
        { str: 'Origin Private File System (OPFS) enables persistent local storage for large PDF binaries without cloud servers.', transform: [12, 0, 0, 12, 50, 720], width: 420 }
      ]
    },
    {
      pageNumber: 2,
      items: [
        { str: 'Permanent redaction strips underlying vector and text content streams so confidential PII cannot be recovered.', transform: [12, 0, 0, 12, 60, 650], width: 410 }
      ]
    }
  ];

  const idx = VPCore.Intelligence.buildIndex(pages);
  assert.equal(idx.chunks.length, 2);

  const qa = VPCore.Intelligence.queryIndex(idx, 'How does permanent redaction protect confidential PII?');
  assert.ok(qa.citations.length > 0);
  assert.equal(qa.citations[0].page, 2);
  assert.ok(qa.citations[0].bbox.x1 >= 50);

  const summary = VPCore.Intelligence.generateExecutiveSummary(idx);
  assert.ok(summary.overview.includes('2 page(s)'));
  assert.ok(summary.keyTakeaways.length > 0);
  assert.ok(summary.glossary.length > 0);
});

test('6. Cross-Document Diff Engine: detects added, removed, and identical pages/passages', () => {
  const docA = [
    { pageNumber: 1, text: 'Clause 1: Payment is due within 30 days. Clause 2: Governing law is California.' },
    { pageNumber: 2, text: 'Schedule A: Standard support tier.' }
  ];
  const docB = [
    { pageNumber: 1, text: 'Clause 1: Payment is due within 45 days. Clause 2: Governing law is California.' },
    { pageNumber: 2, text: 'Schedule A: Standard support tier.' }
  ];

  const diff = VPCore.Diff.compareDocuments(docA, docB);
  assert.equal(diff.summary.pagesCompared, 2);
  assert.equal(diff.summary.modifiedPages, 1);
  assert.equal(diff.pages[0].status, 'modified');
  assert.equal(diff.pages[1].status, 'identical');
  assert.ok(diff.pages[0].added[0].includes('45 days'));
  assert.ok(diff.pages[0].removed[0].includes('30 days'));
});

test('7. Study, SM-2 Flashcards, Citations & Obsidian Markdown Exporter', () => {
  const doc = {
    fileName: 'Distributed_Systems.pdf',
    annotations: [
      { id: 1, type: 'highlight', page: 4, text: 'Consensus: Agreement among distributed nodes despite faults.' }
    ]
  };
  const cards = VPCore.Study.generateFlashcards(doc);
  assert.equal(cards.length, 1);
  assert.ok(cards[0].front.includes('Consensus'));

  const reviewed1 = VPCore.Study.reviewFlashcardSM2(cards[0], 5);
  assert.equal(reviewed1.repetition, 1);
  assert.equal(reviewed1.interval, 1);
  const reviewed2 = VPCore.Study.reviewFlashcardSM2(reviewed1, 5);
  assert.equal(reviewed2.repetition, 2);
  assert.equal(reviewed2.interval, 6);

  const cites = VPCore.Study.formatCitations({ title: 'Distributed Systems', author: 'Leslie Lamport', year: 2026 });
  assert.ok(cites.bibtex.includes('@misc{lamport2026'));
  assert.ok(cites.apa.includes('Leslie Lamport. (2026).'));

  const md = VPCore.Study.exportObsidianMarkdown(doc, { title: 'Distributed Systems', author: 'Leslie Lamport' });
  assert.ok(md.includes('[[Distributed_Systems.pdf#page=4|Page 4]]'));
});

test('8. CRDT Collaborative Merge & Assembly Utilities (Bates Numbering, Page Ranges)', () => {
  const local = [{ id: 1, page: 1, type: 'note', text: 'Draft v1', updatedAt: 100, replies: [{ author: 'A', text: 'r1', createdAt: 1 }] }];
  const remote = [
    { id: 1, page: 1, type: 'note', text: 'Draft v2', updatedAt: 200, replies: [{ author: 'B', text: 'r2', createdAt: 2 }] },
    { id: 2, page: 2, type: 'highlight', text: 'New remote highlight', updatedAt: 150 }
  ];
  const merged = VPCore.Collab.mergeAnnotationSets(local, remote, []);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].text, 'Draft v2');
  assert.equal(merged[0].replies.length, 2);

  assert.equal(VPCore.Assembly.formatBatesNumber(0, { prefix: 'CASE-', start: 10, digits: 5 }), 'CASE-00010');
  assert.deepEqual(VPCore.Assembly.parsePageRange('1-3, 5', 6), [1, 2, 3, 5]);

  // Verify CropBox & Rotation-aware Bates stamp placement
  const p0 = VPCore.Assembly.computeStampPlacement(
    { cropBox: { x: 20, y: 30, width: 500, height: 700 }, rotation: 0 },
    60, 10, 'bottom-right', 24
  );
  assert.equal(p0.x, 20 + (500 - 60 - 24));
  assert.equal(p0.y, 30 + 24);
  assert.equal(p0.rotateDegrees, 0);

  const p90 = VPCore.Assembly.computeStampPlacement(
    { cropBox: { x: 20, y: 30, width: 500, height: 700 }, rotation: 90 },
    60, 10, 'bottom-right', 24
  );
  assert.equal(p90.x, 20 + (500 - 24));
  assert.equal(p90.y, 30 + (700 - 60 - 24));
  assert.equal(p90.rotateDegrees, 90);
});

test('9. NativeEditor: font family detection, paragraph line reflow & content-stream rewriting', () => {
  assert.equal(VPCore.NativeEditor.detectFontFamily('TimesNewRomanPSMT'), 'Times');
  assert.equal(VPCore.NativeEditor.detectFontFamily('Courier-Bold'), 'Courier');
  assert.equal(VPCore.NativeEditor.detectFontFamily('ArialMT'), 'Helvetica');

  const lines = VPCore.NativeEditor.reflowParagraphLines(
    'This is a long PDF paragraph that needs to be reflowed cleanly across narrow column boundaries without clipping.',
    140,
    12
  );
  assert.ok(lines.length >= 4);
  assert.ok(lines.every(l => l.length <= 28));

  const stream = 'BT /F1 12 Tf 72 720 Td (Original Contract Clause) Tj ET';
  const rw = VPCore.NativeEditor.rewriteStreamTextRuns(stream, [
    { originalText: 'Original Contract Clause', newText: 'Amended Contract Clause (2026)' }
  ]);
  assert.equal(rw.replacedCount, 1);
  assert.ok(rw.stream.includes('(Amended Contract Clause \\(2026\\)) Tj'));

  // Embedded image XObject parsing & matrix resize/reposition
  const imgStream = 'q 200 0 0 120 72 500 cm /Im1 Do Q';
  const imgs = VPCore.NativeEditor.parseStreamImageXObjects(imgStream);
  assert.equal(imgs.length, 1);
  assert.equal(imgs[0].name, 'Im1');
  assert.equal(imgs[0].width, 200);
  const imgRw = VPCore.NativeEditor.rewriteStreamImageMatrix(imgStream, 'Im1', { x: 100, y: 450, width: 320, height: 180 });
  assert.equal(imgRw.updatedCount, 1);
  assert.ok(imgRw.stream.includes('320.00 0 0 180.00 100.00 450.00 cm'));
});

test('10. OfficeConverter: valid OpenXML ZIP packages for Word (.docx), Excel (.xlsx), and PowerPoint (.pptx)', () => {
  const samplePages = [
    {
      pageNumber: 1,
      items: [
        { str: 'QUARTERLY FINANCIAL REPORT', transform: [18, 0, 0, 18, 50, 740] },
        { str: 'Revenue', transform: [12, 0, 0, 12, 50, 680] },
        { str: '125000.50', transform: [12, 0, 0, 12, 220, 680] }
      ]
    }
  ];

  const docx = VPCore.OfficeConverter.exportToDocxBytes(samplePages, 'Financial Report');
  assert.equal(docx[0], 0x50); // 'P'
  assert.equal(docx[1], 0x4b); // 'K'
  const docxStr = new TextDecoder('utf-8').decode(docx);
  assert.ok(docxStr.includes('word/document.xml'));
  assert.ok(docxStr.includes('<w:tbl>'));
  assert.ok(docxStr.includes('QUARTERLY FINANCIAL REPORT'));

  const xlsx = VPCore.OfficeConverter.exportToXlsxBytes(samplePages, 'Q1 Sheet');
  assert.equal(xlsx[0], 0x50);
  assert.equal(xlsx[1], 0x4b);
  const xlsxStr = new TextDecoder('utf-8').decode(xlsx);
  assert.ok(xlsxStr.includes('xl/worksheets/sheet1.xml'));
  assert.ok(xlsxStr.includes('<v>125000.5</v>'));

  const pptx = VPCore.OfficeConverter.exportToPptxBytes(samplePages, 'Q1 Deck');
  assert.equal(pptx[0], 0x50);
  assert.equal(pptx[1], 0x4b);
  const pptxStr = new TextDecoder('utf-8').decode(pptx);
  assert.ok(pptxStr.includes('ppt/slides/slide1.xml'));
});

test('11. CryptoSign & Archival: ECDSA-P256-SHA256 signing, tamper detection & PDF/A-2b compliance', async () => {
  const samplePdf = new TextEncoder().encode('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n' + VPCore.Archival.buildPdfAXmpPacket({ title: 'Legal Archive', author: 'VP Reader', part: '2', conformance: 'B' }) + '\n%%EOF');

  const pdfaCheck = VPCore.Archival.validatePdfACompliance(samplePdf);
  assert.equal(pdfaCheck.compliant, true);
  assert.equal(pdfaCheck.profile, 'PDF/A-2b');

  const identity = await VPCore.CryptoSign.generateSignerIdentity({
    name: 'Dr. Alice Vance',
    email: 'alice@vpreader.org',
    reason: 'Regulatory Approval'
  });
  assert.equal(identity.algorithm, 'ECDSA-P256-SHA256');
  assert.equal(identity.certFingerprint.length, 40);

  const { signedBytes, envelope } = await VPCore.CryptoSign.signPdfBytes(samplePdf, identity);
  assert.equal(envelope.signerName, 'Dr. Alice Vance');
  const signedStr = new TextDecoder('latin1').decode(signedBytes);
  assert.ok(signedStr.includes('/Type /Sig'), 'Uses ISO 32000 /Type /Sig dictionary');
  assert.ok(signedStr.includes('/ByteRange [0 '), 'Uses ISO 32000 /ByteRange');
  assert.ok(signedStr.includes('/SubFilter /adbe.pkcs7.detached'));

  const verified = await VPCore.CryptoSign.verifyPdfBytes(signedBytes);
  assert.equal(verified.signed, true);
  assert.equal(verified.valid, true);
  assert.equal(verified.tampered, false);
  assert.equal(verified.status, 'VALID_LTV_SIGNATURE');

  // Tamper with 1 byte in the base PDF content and confirm verification detects it
  const tamperedBytes = new Uint8Array(signedBytes);
  tamperedBytes[12] = 0x39;
  const tamperedCheck = await VPCore.CryptoSign.verifyPdfBytes(tamperedBytes);
  assert.equal(tamperedCheck.signed, true);
  assert.equal(tamperedCheck.valid, false);
  assert.equal(tamperedCheck.tampered, true);
  assert.equal(tamperedCheck.status, 'TAMPERED_CONTENT');
});

test('12. Phase 3 OCR Worker Segmentation & Multi-Row DOCX Table Clustering', () => {
  const { segmentImageRegions } = require('../workers/ocr-worker.js');
  // Create a 200x80 RGBA white image with two dark word blocks on row y=20..35
  const w = 200, h = 80;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  const paintRect = (x0, y0, x1, y1) => {
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 10; rgba[idx + 1] = 10; rgba[idx + 2] = 10; rgba[idx + 3] = 255;
      }
    }
  };
  paintRect(20, 20, 60, 34);
  paintRect(90, 20, 140, 34);
  const regions = segmentImageRegions(rgba, w, h);
  assert.equal(regions.length, 2);
  assert.ok(regions[0].x0 >= 19 && regions[0].x1 <= 62);
  assert.ok(regions[1].x0 >= 89 && regions[1].x1 <= 142);

  // Verify contiguous multi-column rows collapse into a single <w:tbl> with multiple <w:tr>
  const tablePages = [{
    pageNumber: 1,
    items: [
      { str: 'Item', transform: [12, 0, 0, 12, 50, 700] },
      { str: 'Amount', transform: [12, 0, 0, 12, 240, 700] },
      { str: 'License', transform: [12, 0, 0, 12, 50, 680] },
      { str: '500', transform: [12, 0, 0, 12, 240, 680] }
    ]
  }];
  const docxStr = new TextDecoder('utf-8').decode(VPCore.OfficeConverter.exportToDocxBytes(tablePages, 'TableTest'));
  const tblCount = (docxStr.match(/<w:tbl>/g) || []).length;
  const trCount = (docxStr.match(/<w:tr>/g) || []).length;
  assert.equal(tblCount, 1);
  assert.equal(trCount, 2);
});
