# VP Reader Enterprise v3.0.0 — Release & External Validator Checklist

## 1. Automated Verification Gate
Run the complete local verification suite (Core Engine, Standards Interoperability, DOM Harness, Batch Redactor `--strict-verify`, and Headless Chromium E2E):

```bash
npm test
```

Expected result: **31/31 tests passing**, exit code `0`.

---

## 2. Third-Party Standards Validator Checks

Generate all ready-to-inspect validator artifacts in `release-samples/` in one command:

```bash
npm run samples:release
```

This creates:
- `release-samples/signed-sample.pdf` — Open in **Adobe Acrobat Reader** or **Foxit PDF Reader** to verify `/ByteRange` + `/Type /Sig` (`/Filter /Adobe.PPKLite`, `/SubFilter /adbe.pkcs7.detached`).
- `release-samples/archival-pdfa2b.pdf` — Validate ISO 19005-2 compliance with **veraPDF**:
  ```bash
  verapdf --flavour 2b release-samples/archival-pdfa2b.pdf
  ```
- `release-samples/export-sample.docx`, `export-sample.xlsx`, `export-sample.pptx` — Open in **Microsoft Office** or **LibreOffice**:
  ```bash
  soffice --headless --convert-to pdf release-samples/export-sample.docx
  ```
- `release-samples/redacted-verified.pdf` & `release-samples/redaction-manifest.json` — Verified with `--strict-verify` zero-leak scrubbing.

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
