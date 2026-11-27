/* ============================================================================
   VP Reader Enterprise — Off-Main-Thread OCR Preprocessing & Layout Worker
   Runs grayscale binarization, horizontal line projection, and word-region
   segmentation in a background Web Worker so the UI stays 60fps responsive.
============================================================================ */
'use strict';

function segmentImageRegions(rgba, width, height) {
  if (!rgba || !width || !height) return [];
  const gray = new Uint8Array(width * height);
  let sum = 0;
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    const lum = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    gray[i] = lum;
    sum += lum;
  }
  const threshold = Math.max(80, Math.min(210, Math.floor((sum / gray.length) * 0.88)));

  // Horizontal projection profile to locate text bands
  const rowCounts = new Uint16Array(height);
  for (let y = 0; y < height; y++) {
    let dark = 0;
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      if (gray[rowOff + x] < threshold) dark++;
    }
    rowCounts[y] = dark;
  }

  const lines = [];
  let inLine = false;
  let lineStart = 0;
  const minDarkPerRow = Math.max(3, Math.floor(width * 0.004));
  for (let y = 0; y < height; y++) {
    if (!inLine && rowCounts[y] >= minDarkPerRow) {
      inLine = true;
      lineStart = y;
    } else if (inLine && (rowCounts[y] < minDarkPerRow || y === height - 1)) {
      const lineEnd = y;
      if (lineEnd - lineStart >= 6) lines.push({ y0: lineStart, y1: lineEnd });
      inLine = false;
    }
  }

  const regions = [];
  for (const ln of lines) {
    let inWord = false;
    let wx0 = 0;
    let gap = 0;
    const maxGap = Math.max(4, Math.floor((ln.y1 - ln.y0) * 0.45));
    for (let x = 0; x < width; x++) {
      let hasInk = false;
      for (let y = ln.y0; y <= ln.y1; y++) {
        if (gray[y * width + x] < threshold) { hasInk = true; break; }
      }
      if (hasInk) {
        if (!inWord) { inWord = true; wx0 = x; }
        gap = 0;
      } else if (inWord) {
        gap++;
        if (gap >= maxGap || x === width - 1) {
          const wx1 = x - gap;
          if (wx1 - wx0 >= 4) {
            regions.push({ x0: wx0, y0: ln.y0, x1: wx1, y1: ln.y1 });
          }
          inWord = false;
          gap = 0;
        }
      }
    }
  }
  return regions;
}

if (typeof self !== 'undefined' && typeof self.onmessage !== 'undefined') {
  self.onmessage = (ev) => {
    const { id, width, height, buffer } = ev.data || {};
    try {
      const rgba = new Uint8ClampedArray(buffer);
      const regions = segmentImageRegions(rgba, width, height);
      self.postMessage({ id, ok: true, regions });
    } catch (err) {
      self.postMessage({ id, ok: false, error: err.message, regions: [] });
    }
  };
}

if (typeof module === 'object' && module.exports) {
  module.exports = { segmentImageRegions };
}
