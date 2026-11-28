# VP Reader Enterprise (v3.0.0)

**VP Reader Enterprise** is a local-first, zero-telemetry, open-source PDF & document productivity suite that runs 100% offline in the browser, as an installable PWA, or as a native Electron desktop application, paired with a hardened Node.js CLI batch redaction & interoperability test suite.

---

## Architecture Overview

```mermaid
flowchart TD
    UI["Client UI & Workspace Shell (index.html / styles.css)"] --> App["Application Controller & Virtualized Renderer (app.js)"]
    App --> Core["Universal Modular Core Engine (src/core-engine.js)"]
    App --> PDFJS["PDF.js Worker Engine (Rendering, Text Layer, AcroForms)"]
    App --> PDFLib["pdf-lib Engine (PDF Mutation, Form Creation, Redaction Burn)"]
    Core --> Storage["StorageEngine (OPFS + IndexedDB Dual-Layer Persistence)"]
    Core --> XFDF["XFDF (ISO 19444-1) & JSON Annotation Serializer"]
    Core --> Measure["Calibrated Measurement Math (Distance, Perimeter, Area)"]
    Core --> Search["Regex / Case / Whole-Word / Multi-Doc Search & Auto-Outline"]
    Core --> AI["Local BM25/TF-IDF Semantic Q&A (BBox Citations) + BYO LLM Adapter"]
    Core --> Diff["Cross-Document Visual & Passage Diff Engine"]
    Core --> Study["SM-2 Spaced Repetition Flashcards, Citations & Obsidian MD"]
    Core --> Collab["CRDT LWW-Element-Set Sync (BroadcastChannel + Webhooks)"]
    CLI["Batch Redaction CLI (tools/batch-redact-export.js)"] --> StreamScrub["Content-Stream Operator Scrubber + CropBox/Rotation Normalizer"]
```

### Key Architectural Principles
1. **Local-First & Zero-Cost by Default:** Binary PDFs, open workspace tabs, reading positions, and draft annotations persist automatically in **Origin Private File System (OPFS)** and **IndexedDB** (`vp_reader_enterprise_db`). Clicking any recent document on the Home screen reopens the binary instantaneously offline.
2. **Enterprise Scale & Virtualized Rendering:** Uses geometry pre-allocation from page 1, `IntersectionObserver` viewport virtualization, cancellable PDF.js `RenderTask` handles, off-screen canvas buffer recycling (>15 pages from viewport), and lazy thumbnail rendering to smoothly handle 500+ page documents.
3. **True Content-Stripping Redaction (In-App & CLI):**
   - **In-App Burn Redactions:** Rasterizes affected pages at high DPI with burned exemption labels and replaces the underlying vector/text stream on redacted pages.
   - **Batch CLI Content-Stream Scrubber (`tools/batch-redact-export.js`):** Decompresses page content streams, normalizes redaction boxes against `CropBox` offsets and `0°/90°/180°/270°` page rotations, strips text-showing operators (`Tj`, `TJ`, `'`, `"`) whose bounding boxes intersect redaction regions (or match `redactPatterns`), scrubs Info + XMP `/Metadata` streams, and emits a verifiable `redaction-manifest.json` audit report.

---

## Feature Matrix

| Category | Capability | Details |
| :--- | :--- | :--- |
| **Workspace & Persistence** | OPFS & IndexedDB Persistence | One-click Recent Document reopen, multi-tab session crash recovery, scroll/zoom memory |
| **Navigation & Ergonomics** | Command Palette (`Ctrl/Cmd + K`) | Fuzzy-searchable command launcher across 30+ document & AI operations + customizable shortcuts |
| **Viewing Modes & Polish** | 5 Layout Modes + Visual Guides | Continuous, Single Page, Two-Page Facing, **Book Spread (Cover + Facing)**, Horizontal, Split-View Compare |
| **Paper & Accessibility** | Themes, Tints & Guides | Dark (Smart Invert), Light, Sepia, **High-Contrast**, **Night-Eye Warmth Slider**, Custom Paper Tint, Ruler/Grid/Snap guides |
| **Rich Markup & Annotations** | 19 Tools + Threaded Notes | Highlights, underline, strike, squiggly, threaded sticky notes with replies & status tags (`Open`, `Accepted`, `Rejected`, `Completed`), callouts, pressure-sensitive smoothed ink, dynamic date/reviewer stamps, signatures |
| **Calibrated Measurement** | Distance, Perimeter & Area | Calibrate custom scale (`pt` per `in`, `cm`, `mm`, `m`, `ft`, `px`) for 2-point distance, polyline perimeter, and closed polygon area |
| **Interoperability** | XFDF & JSON Layers | Full Undo/Redo stack (`add`, `remove`, `move`, `modify`) + ISO 19444-1 **XFDF (`.xfdf`)** and JSON import/export |
| **Document Assembly Studio** | Visual Page Organizer | Drag-and-drop page reordering, multi-select, rotate (90°/180°/270°), duplicate, delete, extract, **Page Templates** (`Blank`, `Ruled`, `Graph Grid`, `Dot Matrix`, `Cornell Notes`) |
| **Legal & Production Tools** | Bates, Boxes, Split & Merge | CropBox & rotation-aware Legal Bates numbering (`VP-000001`), configurable headers/footers, watermarks, **CropBox/TrimBox/BleedBox** editor, split by range/bookmarks/chunk size, multi-PDF merge |
| **Forms, Metadata & Security** | AcroForms, XMP & Redaction | Fill interactive forms, **create new Text/Checkbox form fields**, flatten forms, edit Title/Author/Subject/Keywords/XMP permissions, **True Redaction Burn** & **Batch CLI Redactor** |
| **On-Device OCR & Search** | Client-Side OCR & Regex Search | On-device Tesseract.js WASM OCR + layout recovery; full-document & multi-tab search with **Regex (`.*`)**, **Case (`Aa`)**, **Whole-Word (`\b`)**, snippet previews, and **Auto-Outline heading generator** |
| **Semantic Document AI** | Verifiable BBox Citations | 100% local BM25/TF-IDF Q&A (or optional BYO OpenAI/Ollama endpoint) with **clickable page & bounding-box citations**, Executive Summary, Key Takeaways, and Terminology Glossary |
| **Version Comparison** | Cross-Document Diff | Side-by-side synchronized scrolling + passage-level Added/Removed/Modified diff report |
| **Study & Knowledge Graph** | Flashcards, Citations & Obsidian | Spaced-repetition **SM-2 Flashcard deck** (with Anki CSV export), **BibTeX / APA / MLA / Chicago** citations, and **Obsidian/Notion Markdown** export with `[[backlinks]]` and `#page=N` anchors |
| **Collaborative Workflows** | CRDT Sync & Webhooks | Real-time `BroadcastChannel` multi-tab CRDT LWW-Element-Set sync, portable base64 review snapshots, approval statuses, and webhook notifications |

---

## Batch Redaction & Export CLI (`tools/batch-redact-export.js`)

Run headless batch redaction across a folder of PDFs with **content-stream text operator scrubbing**, **CropBox & rotation (`0°/90°/180°/270°`) coordinate normalization**, and **Info + XMP metadata scrubbing**:

```bash
node tools/batch-redact-export.js <inputDir> <outputDir> [rules.json] [--no-scrub-stream] [--no-scrub-meta] [--help]
# or via npm:
npm run batch:redact -- <inputDir> <outputDir> [rules.json]
```

### Example `rules.json`
```json
{
  "scrubMetadata": true,
  "scrubContentStream": true,
  "redactPatterns": ["SSN", "CONFIDENTIAL"],
  "redactions": [
    { "page": 1, "x": 72, "y": 700, "width": 200, "height": 18, "reason": "PII" },
    { "page": "all", "x": 50, "y": 20, "width": 120, "height": 14, "reason": "CLASSIFIED" }
  ]
}
```

### Audit Manifest (`redaction-manifest.json`)
Every batch run writes `<outputDir>/redaction-manifest.json` recording:
- `version: 2`
- `redactionMethod: "content-stream-scrub+visual-overlay"` (or `"visual-overlay"` when `--no-scrub-stream` is passed)
- `contentStreamScrubbed: true`
- `coordinateNormalization: "cropbox+rotation-aware"`
- `summary: { processed, failed, totalBoxesApplied, totalTextOperatorsScrubbed }`
- Per-file applied boxes (including input vs. normalized coordinates and page rotation angle), skipped rules, and byte counts.

---

## Keyboard Shortcuts

All shortcuts can be customized interactively in **Settings ▸ Keyboard Shortcuts**:

| Action | Default Shortcut |
| :--- | :--- |
| **Open Command Palette** | `Ctrl + K` (or `Cmd + K`) |
| **Open PDF / Image File** | `Ctrl + O` |
| **Save Annotated PDF** | `Ctrl + S` |
| **Print Document** | `Ctrl + P` |
| **Find in Document (Regex / Multi-Tab)** | `Ctrl + F` |
| **Undo / Redo Annotation** | `Ctrl + Z` / `Ctrl + Y` |
| **Zoom In / Zoom Out** | `Ctrl + +` / `Ctrl + -` |
| **Toggle Sidebar Panels** | `F4` |
| **Next / Previous Page** | `PageDown` or `→` / `PageUp` or `←` |
| **First / Last Page** | `Home` / `End` |
| **Delete Selected Annotation** | `Delete` or `Backspace` |
| **Snap Drawing to Guide Grid** | Hold `Shift` while drawing (with Rulers/Grid enabled) |
| **Close Modals / Finish Polygon** | `Esc` (or `Double-Click` to close polygon/area) |

---

## Quick Start, Testing & Contributor Setup

### 1. Run Locally (Zero Build Required)
Start any static HTTP server from the repository root:

```bash
python -m http.server 8321
# or via npm:
npm start
```

Then open `http://localhost:8321` in your browser (or `http://localhost:8321/?file=sample.pdf` to auto-open a PDF).

### 2. Desktop Application (Electron)
Launch VP Reader Enterprise as a standalone desktop app with OS `.pdf` file association, or build distributable Windows installers (see [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md)):

```bash
# Launch desktop window directly
npm run desktop

# Build unpacked desktop bundle or Windows NSIS + Portable .exe (outputs to dist/)
npm run dist:dir
npm run dist:win
```

### 3. Batch Redaction CLI (`--strict-verify`)
```bash
npm run batch:redact -- ./input-pdfs ./redacted-pdfs rules.json --strict-verify
```

### 4. Run Automated Tests (Core, Interoperability, DOM Harness & Headless Browser E2E)
```bash
# Run all test suites (Core Engine + v3.0 Interoperability + DOM Harness + Batch Redactor + Headless Chromium E2E)
npm test

# Run only DOM harness & UI flow tests
npm run test:dom

# Run only real headless browser E2E & virtualization memory/cancel tests
npm run test:e2e
```

### Repository Structure
- `index.html`, `styles.css`, `manifest.json`, `sw.js` — Application shell, design tokens, PWA manifest & offline service worker
- `app.js`, `js/icons-and-state.js`, `js/annotator.js`, `js/enterprise-suite.js` — Modularized viewer, annotation engine, and enterprise workflows
- `src/core-engine.js` — Universal core engine (`StorageEngine`, `XFDF`, `Measure`, `Search`, `Intelligence`, `Diff`, `Study`, `Collab`, `Assembly`, `NativeEditor`, `OfficeConverter`, `CryptoSign`, `Archival`)
- `workers/ocr-worker.js` — Off-main-thread OCR preprocessing & word-region segmentation worker
- `vendor/` — Air-gapped `pdf.min.js`, `pdf.worker.min.js`, `pdf-lib.min.js`, and 168 CJK/CID `.bcmap` files
- `electron/` — Desktop wrapper (`main.js`, `preload.js`) with OS `.pdf` file association
- `tools/batch-redact-export.js` — CLI & programmatic batch PDF redaction tool with content-stream operator scrubbing, CropBox/rotation normalization, and `--strict-verify` leak checking
- `tests/interoperability-v3.test.js` — ISO 32000 `/ByteRange`, PDF/A-2b, OpenXML, stream-editing, and offline asset interoperability suite
- `tests/core-engine.test.js`, `tests/dom-harness.js`, `tests/ui-flows.test.js`, `tests/e2e-browser.test.js` — Unit, DOM, and headless Chromium E2E test suites
