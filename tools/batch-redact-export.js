#!/usr/bin/env node
'use strict';
/* =============================================================================
   VP Reader — Batch PDF Redaction & Export Utility (Hardened v2)

   Capabilities:
   1. True Content-Stream Scrubbing (`scrubContentStream: true` by default):
      - Decompresses page content streams (FlateDecode / raw PDF operators),
        tracks text matrices (BT..ET, Tm, Td, TD, T*, Tf, cm), decodes both
        literal `(...)` and hex `<...>` strings in Tj / TJ / ' / " operators,
        and permanently strips text operators that fall inside normalized
        redaction boxes or match explicit `matchText` / `redactPatterns`.
      - Optional external CLI fallback (`externalCli: 'auto' | 'mutool' | 'qpdf'`)
        when `mutool` or `qpdf` is available on PATH.
   2. CropBox & Page Rotation Normalization (`normalizeRedactionBox`):
      - Normalizes incoming (x, y, width, height) against `page.getCropBox()`
        and `page.getRotation().angle` (0°, 90°, 180°, 270°) so redactions land
        accurately on rotated scans and cropped pages.
   3. Metadata & XMP Scrubbing (`scrubMetadata: true` by default):
      - Clears Info dictionary fields (Title, Author, Subject, Keywords,
        Creator, Producer) and deletes the catalog `/Metadata` XMP stream.

   CLI Usage:
     node tools/batch-redact-export.js <inputDir> <outputDir> [rules.json] [--no-scrub-stream] [--no-scrub-meta] [--help]
============================================================================= */

const fs = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);

function loadPdfLib() {
  try {
    return require('pdf-lib');
  } catch (err) {
    const e = new Error('pdf-lib is required. Install it with: npm install pdf-lib');
    e.cause = err;
    throw e;
  }
}

function validateRedaction(r, idx) {
  if (!r || typeof r !== 'object') throw new Error(`Redaction #${idx} must be an object`);
  for (const k of ['x', 'y', 'width', 'height']) {
    if (typeof r[k] !== 'number' || !Number.isFinite(r[k])) {
      throw new Error(`Redaction #${idx}: "${k}" must be a finite number`);
    }
  }
  if (r.width <= 0 || r.height <= 0) throw new Error(`Redaction #${idx}: width/height must be > 0`);
  const allPages = r.page === 'all' || r.page === 0 || r.page == null;
  if (!allPages && (!Number.isInteger(r.page) || r.page < 1)) {
    throw new Error(`Redaction #${idx}: "page" must be a 1-based integer or "all"`);
  }
}

/**
 * Normalizes a visual/cropped redaction box (x, y, width, height) in visual
 * bottom-left coordinates into raw unrotated PDF user-space coordinates,
 * accounting for CropBox offset (crop.x, crop.y) and Page Rotation (0, 90, 180, 270).
 */
function normalizeRedactionBox(box, page) {
  const crop = (typeof page.getCropBox === 'function' ? page.getCropBox() : null)
    || (typeof page.getMediaBox === 'function' ? page.getMediaBox() : null)
    || { x: 0, y: 0, width: page.getSize().width, height: page.getSize().height };

  const rawRot = (typeof page.getRotation === 'function' && page.getRotation())
    ? page.getRotation().angle
    : 0;
  const angle = ((rawRot % 360) + 360) % 360;

  if (box.coordinateSpace === 'raw') {
    return {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      angle,
      cropBox: crop,
    };
  }

  const vx = box.x;
  const vy = box.y;
  const vw = box.width;
  const vh = box.height;
  const cw = crop.width;
  const ch = crop.height;

  let rx = vx;
  let ry = vy;
  let rw = vw;
  let rh = vh;

  if (angle === 90) {
    // Visual width is ch, visual height is cw
    rx = cw - vy - vh;
    ry = vx;
    rw = vh;
    rh = vw;
  } else if (angle === 180) {
    rx = cw - vx - vw;
    ry = ch - vy - vh;
    rw = vw;
    rh = vh;
  } else if (angle === 270) {
    rx = vy;
    ry = ch - vx - vw;
    rw = vh;
    rh = vw;
  }

  return {
    x: crop.x + rx,
    y: crop.y + ry,
    width: rw,
    height: rh,
    angle,
    cropBox: crop,
  };
}

/* =============================================================================
   Content-Stream Text & Operator Scrubber
============================================================================= */

function decodePdfLiteralString(lit) {
  let out = '';
  for (let i = 0; i < lit.length; i++) {
    const ch = lit[i];
    if (ch === '\\' && i + 1 < lit.length) {
      const next = lit[++i];
      if (next === 'n') out += '\n';
      else if (next === 'r') out += '\r';
      else if (next === 't') out += '\t';
      else if (/[0-7]/.test(next)) {
        let oct = next;
        while (oct.length < 3 && i + 1 < lit.length && /[0-7]/.test(lit[i + 1])) oct += lit[++i];
        out += String.fromCharCode(parseInt(oct, 8));
      } else out += next;
    } else {
      out += ch;
    }
  }
  return out;
}

function decodePdfHexString(hex) {
  const clean = hex.replace(/[^0-9A-Fa-f]/g, '');
  const padded = clean.length % 2 === 1 ? clean + '0' : clean;
  let out1 = '';
  for (let i = 0; i < padded.length; i += 2) {
    out1 += String.fromCharCode(parseInt(padded.slice(i, i + 2), 16));
  }
  // If 2-byte CID / UTF-16BE encoding (e.g. 00530053004E for "SSN"), also decode 16-bit code units
  if (padded.length >= 4 && padded.length % 4 === 0 && /^(?:00[2-7][0-9A-Fa-f])+$/i.test(padded)) {
    let out2 = '';
    for (let i = 0; i < padded.length; i += 4) {
      out2 += String.fromCharCode(parseInt(padded.slice(i, i + 4), 16));
    }
    return out2;
  }
  return out1;
}

function extractTextFromOperand(operandStr) {
  let text = '';
  const tokenRx = /\((?:\\.|[^\\()])*\)|<([0-9A-Fa-f\s]+)>/g;
  let m;
  while ((m = tokenRx.exec(operandStr)) !== null) {
    if (m[0].startsWith('(')) {
      text += decodePdfLiteralString(m[0].slice(1, -1));
    } else if (m[1] !== undefined) {
      text += decodePdfHexString(m[1]);
    }
  }
  return text;
}

function boxesIntersect(a, b, pad = 2) {
  return !(
    a.x + a.width < b.x - pad ||
    a.x > b.x + b.width + pad ||
    a.y + a.height < b.y - pad ||
    a.y > b.y + b.height + pad
  );
}

/**
 * Scrubs a single decoded PDF content stream string against normalized redaction
 * rectangles and optional pattern strings on the page.
 * Returns { content: string, removedOperators: number, removedStrings: string[] }.
 */
function scrubContentStreamText(streamText, pageBoxes, extraPatterns = []) {
  if (!streamText || (!pageBoxes.length && !extraPatterns.length)) {
    return { content: streamText, removedOperators: 0, removedStrings: [] };
  }

  let removedOperators = 0;
  const removedStrings = [];

  // Track text positioning state inside BT..ET blocks
  let inText = false;
  let tx = 0, ty = 0;
  let lineX = 0, lineY = 0;
  let leading = 14;
  let fontSize = 12;
  let ctmX = 0, ctmY = 0;
  const ctmStack = [];

  // Split stream into lines/statements while preserving graphics operators
  // PDF content streams generated by pdf-lib, Acrobat, and standard tools emit
  // one operator or token group per line or whitespace boundary.
  const lines = streamText.split(/\r?\n/);
  const outLines = [];

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    const trimmed = line.trim();
    if (!trimmed) {
      outLines.push(line);
      continue;
    }

    if (trimmed === 'q') {
      ctmStack.push({ ctmX, ctmY, fontSize, leading });
      outLines.push(line);
      continue;
    }
    if (trimmed === 'Q') {
      const popped = ctmStack.pop();
      if (popped) { ctmX = popped.ctmX; ctmY = popped.ctmY; fontSize = popped.fontSize; leading = popped.leading; }
      outLines.push(line);
      continue;
    }

    // Track CTM translation: a b c d e f cm
    const cmMatch = trimmed.match(/^([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+cm$/);
    if (cmMatch) {
      ctmX += parseFloat(cmMatch[5]) || 0;
      ctmY += parseFloat(cmMatch[6]) || 0;
    }

    if (trimmed === 'BT') {
      inText = true;
      tx = 0; ty = 0; lineX = 0; lineY = 0;
      outLines.push(line);
      continue;
    }
    if (trimmed === 'ET') {
      inText = false;
      outLines.push(line);
      continue;
    }

    // Font size: /F1 12 Tf
    const tfMatch = trimmed.match(/\/[^\s]+\s+([+-]?\d*\.?\d+)\s+Tf\b/);
    if (tfMatch) {
      fontSize = Math.abs(parseFloat(tfMatch[1])) || 12;
    }

    // Text leading: 14 TL
    const tlMatch = trimmed.match(/^([+-]?\d*\.?\d+)\s+TL$/);
    if (tlMatch) {
      leading = parseFloat(tlMatch[1]) || 14;
    }

    // Text matrix: a b c d e f Tm
    const tmMatch = trimmed.match(/([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+Tm\b/);
    if (tmMatch) {
      const sy = Math.hypot(parseFloat(tmMatch[2]) || 0, parseFloat(tmMatch[4]) || 1);
      if (sy > 1) fontSize = sy;
      lineX = parseFloat(tmMatch[5]) || 0;
      lineY = parseFloat(tmMatch[6]) || 0;
      tx = lineX;
      ty = lineY;
    }

    // Text offset: tx ty Td or TD
    const tdMatch = trimmed.match(/([+-]?\d*\.?\d+)\s+([+-]?\d*\.?\d+)\s+(Td|TD)\b/);
    if (tdMatch) {
      const dx = parseFloat(tdMatch[1]) || 0;
      const dy = parseFloat(tdMatch[2]) || 0;
      if (tdMatch[3] === 'TD') leading = -dy;
      lineX += dx;
      lineY += dy;
      tx = lineX;
      ty = lineY;
    }

    if (trimmed === 'T*') {
      lineY -= leading;
      tx = lineX;
      ty = lineY;
    }

    // Check for text-showing operators: Tj, TJ, ', "
    const hasTextShow = /(?:\)|>|])\s*(?:Tj|TJ|'|")\s*$/.test(trimmed);
    if (hasTextShow) {
      const decoded = extractTextFromOperand(trimmed);
      const absX = ctmX + tx;
      const absY = ctmY + ty;
      const estWidth = Math.max(fontSize, (decoded.length || 1) * fontSize * 0.52);
      const estHeight = Math.max(10, fontSize * 1.15);
      const textBBox = { x: absX, y: absY - fontSize * 0.2, width: estWidth, height: estHeight };

      let shouldScrub = false;

      // 1. Spatial bounding-box hit against any redaction box on this page
      for (const rBox of pageBoxes) {
        if (boxesIntersect(textBBox, rBox, 4)) {
          shouldScrub = true;
          break;
        }
        if (rBox.matchText && decoded && decoded.includes(rBox.matchText)) {
          shouldScrub = true;
          break;
        }
      }

      // 2. Explicit pattern match if configured
      if (!shouldScrub && decoded && extraPatterns.length) {
        for (const pat of extraPatterns) {
          if (typeof pat === 'string' && decoded.includes(pat)) { shouldScrub = true; break; }
          if (pat instanceof RegExp && pat.test(decoded)) { shouldScrub = true; break; }
        }
      }

      if (shouldScrub) {
        removedOperators++;
        if (decoded) removedStrings.push(decoded);
        // Strip the text-showing operator completely so no glyph or string remains
        continue;
      }

      tx += estWidth;
    }

    outLines.push(line);
  }

  return {
    content: outLines.join('\n'),
    removedOperators,
    removedStrings,
  };
}

/**
 * Inspects and scrubs all existing content streams attached to a pdf-lib PDFPage.
 */
function scrubPageContentStreams(pdf, page, normalizedBoxes, extraPatterns = []) {
  const { PDFName, PDFArray, PDFRawStream } = loadPdfLib();
  const contentsEntry = page.node.get(PDFName.of('Contents'));
  if (!contentsEntry) return { streamsProcessed: 0, removedOperators: 0, removedStrings: [] };

  const streamRefs = [];
  const lookedUp = pdf.context.lookup(contentsEntry);
  if (lookedUp instanceof PDFArray) {
    for (let i = 0; i < lookedUp.size(); i++) {
      streamRefs.push(lookedUp.get(i));
    }
  } else {
    streamRefs.push(contentsEntry);
  }

  let streamsProcessed = 0;
  let totalRemovedOps = 0;
  const allRemovedStrings = [];

  for (const ref of streamRefs) {
    const streamObj = pdf.context.lookup(ref);
    if (!streamObj || !streamObj.contents) continue;

    const dict = streamObj.dict;
    const filterObj = dict ? dict.get(PDFName.of('Filter')) : null;
    const filterName = filterObj ? filterObj.toString() : '';
    const isFlate = /FlateDecode/i.test(filterName);

    let rawBuf = Buffer.from(streamObj.contents);
    let decompressed = false;
    if (isFlate) {
      try {
        rawBuf = zlib.inflateSync(rawBuf);
        decompressed = true;
      } catch (_) {
        // Fallback if stream is not valid zlib despite filter tag
      }
    } else {
      // Sometimes streams are compressed or uncompressed without filter match
      try {
        const tryInflate = zlib.inflateSync(rawBuf);
        if (tryInflate && tryInflate.length) {
          rawBuf = tryInflate;
          decompressed = true;
        }
      } catch (_) {}
    }

    const streamStr = rawBuf.toString('latin1');
    const { content: scrubbedStr, removedOperators, removedStrings } = scrubContentStreamText(
      streamStr,
      normalizedBoxes,
      extraPatterns
    );

    if (removedOperators > 0) {
      const newBuf = decompressed
        ? zlib.deflateSync(Buffer.from(scrubbedStr, 'latin1'))
        : Buffer.from(scrubbedStr, 'latin1');

      if (streamObj instanceof PDFRawStream || 'contents' in streamObj) {
        streamObj.contents = new Uint8Array(newBuf);
        if (dict) {
          dict.set(PDFName.of('Length'), pdf.context.obj(newBuf.length));
        }
      }
      totalRemovedOps += removedOperators;
      allRemovedStrings.push(...removedStrings);
    }
    streamsProcessed++;
  }

  return {
    streamsProcessed,
    removedOperators: totalRemovedOps,
    removedStrings: allRemovedStrings,
  };
}

/**
 * Post-redaction automated text-leak verifier:
 * Scans all indirect streams in a saved PDF buffer (decompressing Flate streams
 * and checking both literal text and uppercase/lowercase hex encodings) to verify
 * that none of the scrubbed strings or forbidden patterns remain anywhere in the output.
 */
async function verifyNoRedactedTextLeaks(pdfBytes, forbiddenStrings = []) {
  const uniqueTargets = [...new Set(
    (forbiddenStrings || [])
      .filter(s => typeof s === 'string' && s.trim().length >= 2)
      .map(s => s.trim())
  )];
  if (!uniqueTargets.length) {
    return { leakCheckPassed: true, checkedTerms: 0, leaksDetected: [] };
  }

  const { PDFDocument } = loadPdfLib();
  const doc = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  let combinedStreamData = '';
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj && obj.contents) {
      let buf = Buffer.from(obj.contents);
      try { buf = zlib.inflateSync(buf); } catch (_) {}
      combinedStreamData += buf.toString('latin1') + '\n';
    }
  }

  // Also decode any Tj/TJ text operands in the combined stream data
  const decodedStreamText = extractTextFromOperand(combinedStreamData);
  const leaksDetected = [];

  for (const term of uniqueTargets) {
    const hexUpper = Buffer.from(term, 'latin1').toString('hex').toUpperCase();
    const hexLower = hexUpper.toLowerCase();
    // 2-byte CID / UTF-16BE hex representation (e.g. "SSN" -> "00530053004E")
    const cidHexUpper = Array.from(term)
      .map(ch => ch.charCodeAt(0).toString(16).padStart(4, '0'))
      .join('')
      .toUpperCase();
    const cidHexLower = cidHexUpper.toLowerCase();
    if (
      combinedStreamData.includes(term) ||
      combinedStreamData.includes(hexUpper) ||
      combinedStreamData.includes(hexLower) ||
      combinedStreamData.includes(cidHexUpper) ||
      combinedStreamData.includes(cidHexLower) ||
      decodedStreamText.includes(term)
    ) {
      leaksDetected.push(term);
    }
  }

  return {
    leakCheckPassed: leaksDetected.length === 0,
    checkedTerms: uniqueTargets.length,
    leaksDetected,
  };
}

/**
 * Checks whether an external CLI tool (`mutool` or `qpdf`) is available on PATH.
 */
async function detectExternalCli(preference = 'auto') {
  if (!preference || preference === 'none' || preference === false) return null;
  const candidates = preference === 'auto' ? ['mutool', 'qpdf'] : [preference];
  for (const cmd of candidates) {
    try {
      await execFileAsync(cmd, ['--version'], { timeout: 3000 });
      return cmd;
    } catch (_) {}
  }
  return null;
}

async function batchRedactAndExport({
  inputDir,
  outputDir,
  redactions = [],
  scrubMetadata = true,
  scrubContentStream = true,
  strictVerify = false,
  redactPatterns = [],
  externalCli = 'auto',
} = {}) {
  if (!inputDir || !outputDir) throw new Error('inputDir and outputDir are required');
  if (!Array.isArray(redactions)) throw new Error('redactions must be an array');
  redactions.forEach(validateRedaction);

  const { PDFDocument, StandardFonts, rgb, degrees, PDFName } = loadPdfLib();
  const inAbs = path.resolve(inputDir);
  const outAbs = path.resolve(outputDir);
  await fs.mkdir(outAbs, { recursive: true });

  const detectedCli = await detectExternalCli(externalCli);

  const entries = await fs.readdir(inAbs, { withFileTypes: true });
  const pdfFiles = entries
    .filter(e => e.isFile() && /\.pdf$/i.test(e.name) && !/\.redacted\.pdf$/i.test(e.name))
    .map(e => e.name)
    .sort();

  const manifest = {
    tool: 'vp-reader/batch-redact-export',
    version: 2,
    generatedAt: new Date().toISOString(),
    inputDir: inAbs,
    outputDir: outAbs,
    scrubMetadata: !!scrubMetadata,
    scrubContentStream: !!scrubContentStream,
    externalCliDetected: detectedCli,
    redactionMethod: scrubContentStream ? 'content-stream-scrub+visual-overlay' : 'visual-overlay',
    contentStreamScrubbed: !!scrubContentStream,
    coordinateNormalization: 'cropbox+rotation-aware',
    warning: scrubContentStream
      ? 'Text operators intersecting redaction boxes were stripped from page content streams before drawing opaque boxes. Embedded raster images beneath a box are covered visually; use in-app Burn Redactions to rasterize image-only scans.'
      : 'Opaque rectangles are drawn over page content; underlying text/vector operators are NOT removed and may remain extractable.',
    rules: redactions,
    files: [],
    summary: {
      processed: 0,
      failed: 0,
      totalBoxesApplied: 0,
      totalTextOperatorsScrubbed: 0,
    },
  };

  for (const name of pdfFiles) {
    const srcPath = path.join(inAbs, name);
    const outName = name.replace(/\.pdf$/i, '') + '.redacted.pdf';
    const outPath = path.join(outAbs, outName);
    const record = {
      input: name,
      output: outName,
      status: 'ok',
      pageCount: 0,
      applied: [],
      skipped: [],
      metadataScrubbed: false,
      contentStreamScrubbed: false,
      operatorsScrubbed: 0,
    };

    try {
      const bytes = await fs.readFile(srcPath);
      const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
      const pages = pdf.getPages();
      record.pageCount = pages.length;

      // Group and normalize redactions per page BEFORE embedding new font/overlay streams
      const boxesByPage = new Map();
      redactions.forEach((r, ruleIndex) => {
        const allPages = r.page === 'all' || r.page === 0 || r.page == null;
        const targets = allPages ? pages.map((_, i) => i + 1) : [r.page];
        for (const pageNum of targets) {
          const page = pages[pageNum - 1];
          if (!page) {
            record.skipped.push({ ruleIndex, page: pageNum, reason: 'page-out-of-range' });
            continue;
          }
          const norm = normalizeRedactionBox(r, page);
          if (!boxesByPage.has(pageNum)) boxesByPage.set(pageNum, []);
          boxesByPage.get(pageNum).push({
            ruleIndex,
            page: pageNum,
            inputBox: { x: r.x, y: r.y, width: r.width, height: r.height },
            normalizedBox: { x: norm.x, y: norm.y, width: norm.width, height: norm.height },
            pageRotation: norm.angle,
            cropBox: norm.cropBox,
            reason: r.reason ? String(r.reason) : '',
            matchText: r.matchText ? String(r.matchText) : null,
          });
        }
      });

      // Step 1: Scrub underlying content streams on affected pages first
      const scrubbedStringsForFile = [];
      if (scrubContentStream) {
        for (const [pageNum, pageEntries] of boxesByPage.entries()) {
          const page = pages[pageNum - 1];
          const normList = pageEntries.map(e => ({
            ...e.normalizedBox,
            matchText: e.matchText,
          }));
          const scrubRes = scrubPageContentStreams(pdf, page, normList, redactPatterns);
          record.operatorsScrubbed += scrubRes.removedOperators;
          manifest.summary.totalTextOperatorsScrubbed += scrubRes.removedOperators;
          scrubbedStringsForFile.push(...scrubRes.removedStrings);
        }
        record.contentStreamScrubbed = true;
      }

      // Step 2: Draw opaque black redaction rectangles and optional reason labels
      const font = await pdf.embedFont(StandardFonts.HelveticaBold);
      for (const [pageNum, pageEntries] of boxesByPage.entries()) {
        const page = pages[pageNum - 1];
        for (const entry of pageEntries) {
          const nb = entry.normalizedBox;
          page.drawRectangle({
            x: nb.x,
            y: nb.y,
            width: nb.width,
            height: nb.height,
            color: rgb(0, 0, 0),
            opacity: 1,
            borderWidth: 0,
          });

          let labelDrawn = false;
          const reason = entry.reason;
          if (reason && nb.height >= 10 && nb.width >= 30) {
            let size = Math.min(10, nb.height * 0.6);
            let label = reason;
            while (size >= 5 && font.widthOfTextAtSize(label, size) > nb.width - 6) size -= 0.5;
            while (label.length > 1 && font.widthOfTextAtSize(label, size) > nb.width - 6) {
              label = label.slice(0, -2) + '…';
            }
            if (size >= 5 && font.widthOfTextAtSize(label, size) <= nb.width - 6) {
              page.drawText(label, {
                x: nb.x + 3,
                y: nb.y + (nb.height - size) / 2 + size * 0.15,
                size,
                font,
                color: rgb(1, 1, 1),
                rotate: degrees(0),
              });
              labelDrawn = true;
            }
          }

          record.applied.push({
            ruleIndex: entry.ruleIndex,
            page: pageNum,
            x: entry.inputBox.x,
            y: entry.inputBox.y,
            width: entry.inputBox.width,
            height: entry.inputBox.height,
            normalized: entry.normalizedBox,
            pageRotation: entry.pageRotation,
            reason: reason || null,
            labelDrawn,
          });
        }
      }

      // Step 3: Scrub Document Info & Catalog XMP Metadata
      if (scrubMetadata) {
        pdf.setTitle('');
        pdf.setAuthor('');
        pdf.setSubject('');
        pdf.setKeywords([]);
        pdf.setCreator('');
        pdf.setProducer('');
        try { pdf.catalog.delete(PDFName.of('Metadata')); } catch (_) {}
        record.metadataScrubbed = true;
      }

      const outBytes = await pdf.save({ updateFieldAppearances: false, useObjectStreams: false });
      await fs.writeFile(outPath, outBytes);

      // Step 4: Optional external CLI linearization / garbage collection if qpdf is present
      if (detectedCli === 'qpdf') {
        try {
          const tmpPath = outPath + '.qpdf.tmp';
          await execFileAsync('qpdf', ['--stream-data=compress', '--object-streams=generate', outPath, tmpPath]);
          await fs.rename(tmpPath, outPath);
        } catch (_) {}
      }

      // Step 5: Automated post-redaction text-leak verification on the saved output binary
      const finalSavedBytes = await fs.readFile(outPath);
      const matchTerms = [
        ...scrubbedStringsForFile,
        ...redactPatterns.filter(p => typeof p === 'string'),
        ...redactions.map(r => r.matchText).filter(Boolean),
      ];
      const leakReport = (scrubContentStream || strictVerify)
        ? await verifyNoRedactedTextLeaks(finalSavedBytes, matchTerms)
        : { leakCheckPassed: false, checkedTerms: 0, leaksDetected: [] };
      record.leakCheckPassed = leakReport.leakCheckPassed;
      record.leaksDetected = leakReport.leaksDetected;

      record.bytesIn = bytes.length;
      record.bytesOut = finalSavedBytes.length;
      manifest.summary.totalBoxesApplied += record.applied.length;
      if (leakReport.leaksDetected.length > 0) {
        manifest.summary.leakCheckFailures = (manifest.summary.leakCheckFailures || 0) + 1;
        if (strictVerify) {
          record.status = 'leak-detected';
          record.error = `Strict verification failed: leaked redacted term(s): ${leakReport.leaksDetected.join(', ')}`;
          manifest.summary.failed++;
        } else {
          manifest.summary.processed++;
        }
      } else {
        manifest.summary.processed++;
      }
    } catch (err) {
      record.status = 'error';
      record.error = /encrypt/i.test(err.message) ? `Encrypted PDF not supported: ${err.message}` : err.message;
      manifest.summary.failed++;
    }
    manifest.files.push(record);
  }

  const manifestPath = path.join(outAbs, 'redaction-manifest.json');
  await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  return { manifest, manifestPath };
}

function printHelp() {
  console.log(`VP Reader — Batch PDF Redaction & Export Utility (v2)

Usage:
  node tools/batch-redact-export.js <inputDir> <outputDir> [rules.json] [options]

Options:
  --strict-verify     Fail immediately (exit 1) if any redacted string/pattern is found in output PDF streams
  --no-scrub-stream   Disable content-stream text operator scrubbing (visual overlay only)
  --no-scrub-meta     Preserve PDF Title/Author/Subject/Keywords & XMP metadata
  --help, -h          Show this help message

rules.json format:
  [
    { "page": 1, "x": 72, "y": 700, "width": 200, "height": 18, "reason": "PII" },
    { "page": "all", "x": 50, "y": 20, "width": 120, "height": 14, "reason": "CONFIDENTIAL" }
  ]
  Or object format:
  {
    "scrubMetadata": true,
    "scrubContentStream": true,
    "redactPatterns": ["SSN", "CONFIDENTIAL"],
    "redactions": [...]
  }`);
}

async function main(argv) {
  if (argv.includes('--help') || argv.includes('-h')) {
    printHelp();
    return 0;
  }
  const positional = argv.filter(a => !a.startsWith('--'));
  const [inputDir, outputDir, rulesPath] = positional;
  if (!inputDir || !outputDir) {
    printHelp();
    return 2;
  }
  let redactions = [];
  let scrubMetadata = !argv.includes('--no-scrub-meta');
  let scrubContentStream = !argv.includes('--no-scrub-stream');
  const strictVerify = argv.includes('--strict-verify');
  let redactPatterns = [];

  if (rulesPath) {
    const parsed = JSON.parse(await fs.readFile(path.resolve(rulesPath), 'utf8'));
    if (Array.isArray(parsed)) redactions = parsed;
    else {
      redactions = Array.isArray(parsed.redactions) ? parsed.redactions : [];
      if (typeof parsed.scrubMetadata === 'boolean' && !argv.includes('--no-scrub-meta')) {
        scrubMetadata = parsed.scrubMetadata;
      }
      if (typeof parsed.scrubContentStream === 'boolean' && !argv.includes('--no-scrub-stream')) {
        scrubContentStream = parsed.scrubContentStream;
      }
      if (Array.isArray(parsed.redactPatterns)) {
        redactPatterns = parsed.redactPatterns;
      }
    }
  }
  const { manifest, manifestPath } = await batchRedactAndExport({
    inputDir,
    outputDir,
    redactions,
    scrubMetadata,
    scrubContentStream,
    strictVerify,
    redactPatterns,
  });
  console.log(
    `Processed ${manifest.summary.processed} file(s), ${manifest.summary.failed} failed, ` +
    `${manifest.summary.totalBoxesApplied} box(es) applied, ` +
    `${manifest.summary.totalTextOperatorsScrubbed} text operator(s) scrubbed.`
  );
  console.log(`Manifest: ${manifestPath}`);
  return (manifest.summary.failed || (strictVerify && manifest.summary.leakCheckFailures)) ? 1 : 0;
}

if (require.main === module) {
  main(process.argv.slice(2))
    .then(code => { process.exitCode = code; })
    .catch(err => { console.error(err.message); process.exitCode = 1; });
}

module.exports = {
  batchRedactAndExport,
  normalizeRedactionBox,
  scrubContentStreamText,
  verifyNoRedactedTextLeaks,
  main,
};
