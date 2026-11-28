# VP Reader Enterprise v3.0.0 — Release & External Validator Checklist

## 1. Automated Verification Gate
Run the complete local verification suite (Core Engine, Standards Interoperability, DOM Harness, Batch Redactor `--strict-verify`, and Headless Chromium E2E):

```bash
npm test
```

Expected result: **31/31 tests passing**, exit code `0`.

---

## 2. Third-Party Standards Validator Checks

Generate sample artifacts and validate with external industry tools:

### A. Adobe Acrobat / Foxit (`/ByteRange` + `/Type /Sig` Digital Signatures)
```bash
node -e "
const fs = require('fs');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const VPCore = require('./src/core-engine.js');
(async () => {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([612, 792]).drawText('VP Reader v3.0 Signature Sample', { x: 72, y: 720, size: 14, font: f });
  const id = await VPCore.CryptoSign.generateSignerIdentity({ name: 'Release Signer', email: 'release@vpreader.org' });
  const { signedBytes } = await VPCore.CryptoSign.signPdfBytes(await doc.save({ useObjectStreams: false }), id);
  fs.writeFileSync('dist-sample-signed.pdf', signedBytes);
})();
"
```
- Open `dist-sample-signed.pdf` in Adobe Acrobat Reader or Foxit PDF Reader and verify `/ByteRange` + `/Type /Sig` (`/Filter /Adobe.PPKLite`, `/SubFilter /adbe.pkcs7.detached`).

### B. veraPDF (`PDF/A-2b` ISO 19005-2 Compliance)
- Export a document via **Actions ▸ Convert to PDF/A-2b (ISO 19005-2)** in VP Reader, then run:
```bash
verapdf --flavour 2b exported-pdfa2b.pdf
```

### C. Microsoft Office / LibreOffice (`.docx`, `.xlsx`, `.pptx`)
- Export via **Actions ▸ Export Word (.docx) / Excel (.xlsx) / PowerPoint (.pptx)…** and verify clean opening:
```bash
soffice --headless --convert-to pdf exported.docx
```

---

## 3. Desktop Installer Build (Electron Builder)
```bash
# Unpacked directory smoke-test
npm run dist:dir

# Windows NSIS installer + Portable .exe (outputs to dist/)
npm run dist:win
```

---

## 4. Static Web Deployment & GitHub Release Publishing

### Push Branch & Tag
```bash
git push origin master
git push origin v3.0.0
```

### Publish GitHub Release
```bash
gh release create v3.0.0 dist/*.exe --title "VP Reader Enterprise v3.0.0" --notes-file CHANGELOG.md
```

### Deploy Static Web / PWA
- **Vercel:** `vercel --prod` (uses `vercel.json` for `COOP/COEP` + `Service-Worker-Allowed: /` headers).
- **Cloudflare Pages:** `npx wrangler pages deploy . --project-name vp-reader-enterprise` (uses `_headers`).
