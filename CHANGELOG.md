# Changelog — VP Reader Enterprise

## [3.0.0] — Standards Interoperability, Air-Gapped PDF.js, OCR Worker & Desktop Suite

### Highlights
- **Modular Architecture & IndexedDB Storage Hardening (`js/`, `src/core-engine.js`):**
  - Split the client controller into focused zero-build modules (`js/icons-and-state.js`, `js/annotator.js`, `js/enterprise-suite.js`, `app.js`) and migrated cover thumbnails & annotation layers off `localStorage` into `VPCore.Storage` (IndexedDB + OPFS).
- **100% Air-Gapped Official PDF.js & CJK/CID CMaps (`vendor/`):**
  - Bundled official `pdfjs-dist@3.11.174` (`vendor/pdf.min.js`, `vendor/pdf.worker.min.js`, and 168 `.bcmap` CJK/CID files in `vendor/cmaps/`) for zero-CDN rendering fidelity.
- **Off-Main-Thread OCR Web Worker & Multi-Row DOCX Tables (`workers/ocr-worker.js`, `src/core-engine.js`):**
  - Added `workers/ocr-worker.js` for background grayscale thresholding, line projection, and word-region segmentation, plus contiguous multi-row `<w:tbl>` table clustering in `.docx` exports alongside `.xlsx` and `.pptx` OpenXML generation.
- **Stream-Level Native Text & Image Editing (`src/core-engine.js`, `js/enterprise-suite.js`):**
  - Added `VPCore.NativeEditor` (`rewriteStreamTextRuns`, `parseStreamImageXObjects`, `rewriteStreamImageMatrix`, `reflowParagraphLines`) for in-place text run editing and embedded image XObject matrix resizing/repositioning.
- **ISO 32000 `/ByteRange` PKCS#7 Signatures & PDF/A-2b sRGB OutputIntent (`src/core-engine.js`):**
  - Emits and verifies ISO 32000 `/Type /Sig` `/Filter /Adobe.PPKLite` `/SubFilter /adbe.pkcs7.detached` incremental updates with `/ByteRange` hashing and ASN.1 DER CMS payloads, plus `/OutputIntents` (`/GTS_PDFA1`, `sRGB IEC61966-2.1`) for PDF/A-2b archival compliance.
- **Desktop Packaging & PWA (`electron/`, `manifest.json`, `sw.js`):**
  - Added Electron desktop wrapper (`electron/main.js`, `electron/preload.js`) with `.pdf` OS file association, `?file=` URL handling, and updated `sw.js` (`v3.0.0`) precaching.
- **External Standards Interoperability Suite (`tests/interoperability-v3.test.js`):**
  - Added automated verification for ISO 32000 `/ByteRange` signatures, PDF/A-2b `OutputIntents`, OpenXML ZIP/XML entity escaping, stream-level editing + `--strict-verify` zero-leak redaction, and offline asset completeness.

---

## [2.2.0] — Modular Architecture, Native Text/Office/Crypto/PDF-A Suite & Storage Hardening

### Highlights
- **Modularized Client Architecture (`js/icons-and-state.js`, `js/annotator.js`, `js/enterprise-suite.js`, `app.js`):**
  - Split the 4,000+ line monolithic `app.js` into focused, zero-build domain modules while preserving every DOM ID, global handler, and test contract.
- **IndexedDB/OPFS Migration for Thumbnails & Annotations (`src/core-engine.js`, `app.js`):**
  - Migrated recent document cover thumbnails (`vpr-thumbs`) and annotation persistence off quota-limited `localStorage` into `VPCore.Storage` (IndexedDB + OPFS), with automatic one-time migration of legacy `localStorage` entries.
- **PWA Cache-Busting Fix & Version Sync (`sw.js`, `package.json`):**
  - Updated `sw.js` to match versioned query-string URLs (`{ ignoreSearch: true }`) and precache modular `js/*.js` assets; synced `package.json` to `2.2.0`.
- **Enterprise Feature Parity (`src/core-engine.js`, `app.js`, `vendor/pdf.min.js`, `manifest.json`):**
  - **Native PDF Text Editing & Reflow (`VPCore.NativeEditor`):** Click existing PDF text runs to edit in place with font matching, column reflow, and stream rewriting.
  - **Office Format Round-Trip Export (`VPCore.OfficeConverter`):** Zero-dependency `.docx`, `.xlsx`, and `.pptx` OpenXML generation with spatial table detection.
  - **Cryptographic Digital Signatures (`VPCore.CryptoSign`):** WebCrypto `ECDSA-P256-SHA256` certificate generation, detached signature envelope embedding, and tamper-evident verification badge (`#cryptoSigBadge`).
  - **PDF/A-2b Archival Compliance (`VPCore.Archival`):** ISO 19005-2 XMP metadata packet embedding, compliance auditing, and balanced/extreme DPI optimization.
  - **Mobile / Stylus & Offline Fidelity:** Apple Pencil/stylus palm rejection, two-finger pinch-to-zoom, and CJK/CID `ToUnicode` CMap + vector path rendering in `vendor/pdf.min.js`.

---

## [2.1.0] — UI/UX & Visual Craft Overhaul

### Highlights
- **Semantic Design Token System & Themes (`styles.css`):**
  - Unified surface, border, text, accent, radius, and elevation tokens (`--bg-app`, `--bg-surface`, `--bg-elevated`, `--bg-hover`, `--border-subtle`, `--border-strong`, `--text-primary`, `--text-secondary`, `--text-muted`, `--accent`, `--accent-soft`, `--shadow-sm/md/lg`, `--radius-sm/md/lg`) across **Light**, **Dark** (deep slate), **Sepia** (archival paper), and **High-Contrast** themes with tabular numerals (`font-variant-numeric: tabular-nums`) and custom scrollbars.
- **Home Dashboard & Recent Documents Polish (`index.html`, `styles.css`, `app.js`):**
  - Added live recent-document search filtering (`#homeRecentFilter`), view mode switcher (`List`, `Small Tiles`, `Large Tiles`, `Covers`), quick-action buttons (**Images to PDF**, **Merge PDFs**, **Open PDF**), compact dropzone banner (`#homeDrop`), 3:4 aspect-ratio thumbnails with page-count/timestamp badges, and hover-revealed **Pin (`📌`)** / **Remove (`✕`)** actions.
- **Workspace Top Chrome, Tab Strip, Annotation Ribbon & Bottom HUD (`index.html`, `styles.css`, `app.js`):**
  - Single-row primary toolbar (`#cmdbar`) with logical divider groups, inline zoom cluster, and responsive label collapsing.
  - Horizontal-scrolling browser tab strip (`#tabstrip`) with active accent indicator and unsaved-changes dot (`.unsaved-dot`).
  - Contextual single-row annotation ribbon (`#ribbon`) with inline color swatches (`#ribbonSwatches`), stroke width (`#ribbonStrokeWidth`), and opacity (`#ribbonOpacity`) controls.
  - Translucent floating bottom HUD (`#pagePill`, `#zoomPill`) with `Prev`/`Next` page navigation, editable page jump, zoom controls, TTS, and Presentation mode.
- **Resizable Sidebar, Modal Ergonomics & Stacked Toasts (`index.html`, `styles.css`, `app.js`):**
  - Resizable left sidebar (`#sidebarResizer`) with automatic `Fit Width`/`Fit Page` viewport reflow via `ResizeObserver`, segmented icon+label tabs, color-coded annotation cards with status pills, and one-click empty-state actions.
  - Unified modal backdrop blur, sticky footer action bars, `Tab` focus trapping, `Escape` dismissal, and a stacked bottom-right toast notification system (`#toastHost` supporting `info`, `success`, `warning`, and `error`).
- **Expanded Headless Chromium E2E Verification (`tests/e2e-browser.test.js`):**
  - Added automated headless browser assertions verifying single-row primary toolbar geometry, zero horizontal overflow, inline ribbon swatches/stroke/opacity controls, bottom HUD navigation, recent document filtering/pinning, stacked toasts, and Light/Dark/Sepia/High-Contrast theme tokens.

---

## [v2.0.0] — Enterprise PDF & Document Productivity Suite

### Highlights
- **Local-First OPFS & IndexedDB Persistence (`src/core-engine.js`, `app.js`):**
  - Dual-layer persistence stores PDF binaries, open workspace tab sessions, reading progress, annotations, bookmarks, and form values locally.
  - Clicking any card in **Recent Documents** reopens the binary and restores its exact reading and editing state offline.
- **Virtualized High-Scale Renderer & Memory Recycling (`app.js`):**
  - Instantaneous page geometry mounting for 500+ page documents.
  - Cancellable PDF.js `RenderTask` handles prevent wasted CPU/GPU cycles during rapid scrolling and zooming.
  - Off-screen canvas buffer recycling (`recycleDistantCanvases()`) bounds memory consumption by shrinking distant off-screen canvases (>15 pages from viewport).
  - Lazy `IntersectionObserver`-driven sidebar thumbnail rendering.
- **Hardened Content-Stream Redaction & Compliance Verification (`tools/batch-redact-export.js`, `app.js`):**
  - **In-App Permanent Redaction Burn:** High-DPI page rasterization with burned exemption codes permanently strips underlying vector/text content streams on redacted pages.
  - **Batch CLI Content-Stream Scrubber:** Decompresses raw and `FlateDecode` page content streams, tracks text positioning matrices (`BT..ET`, `Tm`, `Td`, `TD`, `T*`, `Tf`, `cm`), decodes 1-byte and 2-byte CID/UTF-16BE hex & literal strings, and strips text operators intersecting redaction boxes or matching `redactPatterns`.
  - **CropBox & Rotation (`0°/90°/180°/270°`) Normalization:** Accurately transforms visual redaction boxes and Bates numbers onto cropped and rotated scans.
  - **Automated Post-Redaction Leak Verification (`--strict-verify`):** Scans all indirect streams in saved `.redacted.pdf` outputs for literal, 1-byte hex, and 2-byte CID/UTF-16BE hex leaks, failing immediately with exit code `1` under `--strict-verify`.
- **100% Air-Gapped Offline Vendor Fallbacks (`vendor/pdf.min.js`, `vendor/pdf.worker.min.js`, `vendor/pdf-lib.min.js`):**
  - Automatic `<script onerror>` fallbacks in `index.html` keep PDF viewing, text extraction, annotation, and PDF saving operational even when external CDNs are blocked.
- **Pro Productivity & Document Assembly Studio (`app.js`, `src/core-engine.js`):**
  - Command Palette (`Ctrl/Cmd + K`) with 30+ commands and customizable keyboard shortcuts.
  - Threaded sticky notes with replies and review statuses (`Open`, `Accepted`, `Rejected`, `Completed`), pressure-sensitive smoothed ink, dynamic date/reviewer stamps, and calibrated **Distance / Perimeter / Polygon Area** measurement tools.
  - Bi-directional **XFDF (ISO 19444-1)** and JSON annotation layer import/export.
  - Visual drag-and-drop page organizer, page templates (`Blank`, `Ruled`, `Graph Grid`, `Dot Matrix`, `Cornell Notes`), CropBox/TrimBox/BleedBox editor, Bates numbering, headers/footers, interactive AcroForm field creator/flattener, and Metadata/XMP inspector.
- **Semantic Document Intelligence, Study Suite & CRDT Review (`src/core-engine.js`, `app.js`):**
  - Client-side BM25/TF-IDF semantic Q&A (plus optional BYO OpenAI/Ollama endpoint) with **clickable page-and-bounding-box citations**, Executive Summary, Key Takeaways, and Terminology Glossary.
  - Cross-PDF version diffing with synchronized side-by-side scrolling.
  - Spaced-repetition **SM-2 Flashcard deck** (with Anki CSV export), **BibTeX / APA / MLA / Chicago** citations, and **Obsidian Markdown** export with `[[backlinks]]` and `#page=N` anchors.
  - Real-time multi-tab `BroadcastChannel` CRDT LWW-Element-Set annotation sync, portable review snapshots, and webhook triggers.
- **Comprehensive Automated Test Suite (`tests/`):**
  - `tests/core-engine.test.js` — Core engine unit & integration tests.
  - `tests/dom-harness.js` & `tests/ui-flows.test.js` — Zero-dependency DOM harness, UI state flows, XFDF round-trips, and batch redaction + `--strict-verify` leak checks.
  - `tests/e2e-browser.test.js` — Real headless Chromium CDP end-to-end verification across 4 challenging real-world PDFs (scanned OCR invoice, rotated/cropped 4-page Bates & redaction scan, interactive AcroForm & calibrated area contract, and 60-page virtualization stress test).
