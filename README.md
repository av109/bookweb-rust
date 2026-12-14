# Folio

Folio is a desktop library for PDFs and EPUBs. Import a book, read and annotate it, then use the editing tools when you need a separate copy.

Start in `main.tsx` for the app shell. `Reader.tsx`, `Notes.tsx` and `Editor.tsx` cover the main reading and editing flows. The native Tauri project is in `src-tauri/`. [Architecture](ARCHITECTURE.md) explains how the pieces fit together.

[Download the Windows x64 installer](https://github.com/av109/bookweb-rust/releases/download/v0.7.0/Folio_0.7.0_x64-setup.exe) · [Releases and SHA-256 checksums](https://github.com/av109/bookweb-rust/releases)

> **Preview:** Version 0.7.0 is unsigned and under active development. Read [known limitations](PROGRESS.md) before editing important documents.

## Highlights

- Browse local PDF and EPUB collections on a 3D shelf
- Add folders or individual books; Folio detects files, moves and folder changes
- Open books in a built-in PDF or EPUB reader
- Search titles and authors, organize books and attach custom cover art
- Save reading position, bookmarks, highlights, annotations and collections
- Search OCR-recognized text and export notes as Markdown or JSON
- Back up and restore the private library database
- Keep documents local; no account or server is required

Folio is available for Windows x64 and requires WebView2. Launch `folio.exe` directly or install it with the NSIS setup.

## Using the shelf

Use **Add folder** or **Add book** to index local PDFs and EPUBs. Selected folders refresh automatically while the shelf is idle. Individually added files and reconnected drives are checked every minute. Use **Rescan** for an immediate check.

Scroll or use the arrow keys to browse. Click a book to inspect it, drag to rotate it, then click again to read. Press Escape to return to inspection. Use the arrow keys to move between pages or chapters. **Remove** hides every copy with identical file bytes until restored; it does not modify or delete the original book.

Open Search & manage with Ctrl+F from the shelf. Search by filename, cached title or author. Show on shelf jumps to a book. Edit saves local overrides. Clear a field to revert to embedded metadata. In Edit, use Choose cover to preview a local JPEG, PNG or WebP up to 16 MiB. Save changes applies it to every identical copy. Use original restores the embedded artwork or generated cover after saving. Show in Explorer selects the current file. If a book is unavailable, use Locate file to link a byte-identical copy in the same format. Add modified editions separately. Hidden lets you restore books. Sources lets you stop tracking a folder or individual file. Removing a source leaves edits, cached previews and progress available for reimport.

Folio loads previews as books approach the visible shelf. It uses the first PDF page or a declared EPUB cover. Missing metadata falls back to filenames and format labels. Covers and titles remain cached even after hiding a book.

Library state lives in %LOCALAPPDATA%\local.bookweb.folio\library.sqlite. Close Folio before backing up the entire directory.

## Reading

Click a book twice, once to inspect and once to open. Use the arrow keys or enter a page or chapter number and choose Go. Contents follows the PDF outline, when present, or EPUB navigation with headings as a fallback. Escape closes a panel first, then returns to inspection.

- Ctrl+F opens Find in the current book. Select a result to jump to a PDF page or an EPUB paragraph. Results are limited to 200 matching pages or blocks. Image-only PDFs require OCR.
- Ctrl+D opens Bookmarks. Enter a name and choose Save current place. Selecting an entry returns to that page or chapter and scroll fraction. Saving at the same location updates the name. The × beside a bookmark removes it.
- Appearance saves PDF zoom, EPUB typeface, text size and line spacing. Dark mode also persists across restarts. PDF pages keep their original colors.

## Working with the library

Open Search & manage from the shelf. Use Edit to save a collection, tags, favorite status and finished status alongside local metadata. Recent sorts by last opened. Reading duration is an estimate based on visible 15-second intervals. Mark unread resets duration, recent activity and position, retaining bookmarks and notes.

Use Backup to save a new .folio file. It contains private paths, cached artwork, local edits, notes, history, preferences, OCR and any indexed text. It is unencrypted and excludes the original documents. Back up your book files separately. Only restore trusted Folio backups. Check the proposed source list before confirming. A recovery file is created in the local data directory first. Restore replaces the current library and reloads Folio.

## Notes and text search

Select text and choose a highlight color, underline or strike. Add an optional comment and save. Notes also accepts page notes without a selection. Select a saved excerpt to return to it. Use Notes to export the current book's notes, highlights and bookmarks as Markdown or JSON. All exports require a fresh filename.

For scanned PDFs, use OCR on each page you need. Windows must have a compatible local OCR language installed. Review recognized text for errors. OCR stays in Folio. Run Find → Index book for library search, then use Search & manage → Text to find indexed passages or notes across books. Indexing is opt-in and stops if the panel closes. Run it again after OCR to include newly recognized pages.

## Editing copies

Choose Edit copy in the reader. Your edits stay in memory until you use Save As. Closing the application can lose unsaved editor changes. Keep original files and inspect each output in a second reader before relying on it.

- PDF tools include page order, extraction by range, merge, rotation, cropping, blank pages, new text, shapes, images and freehand strokes. Coordinates use PDF points from the lower left. Preview displays up to 20 pages. Include saved notes and highlights to create standard PDF annotations. The writer can change supported form values. Reorganizing a PDF can lose outline entries, page labels or links. Cropping, drawing and removing pages are unsafe for redaction. Never use this editor to remove confidential information.
- EPUB tools include metadata and spine order, new chapters, editing text nodes or source, literal replacement, CSS and navigation resource editing. Update navigation references manually when changing reading order. The preview strips active content, images and publisher styles. The writer checks XML and reopens the output. Use EPUBCheck externally for full conformance checks.

See PROGRESS.md for limits and the test record.

## Build

The extended suite needs Windows English OCR. The default cargo test suite skips the OCR, performance and browser fixture generation tests. For the optional reader UI test, install Microsoft Edge. The test runs a temporary loopback Vite server with synthetic documents and mock IPC. The packaged app requires no server.

Install Rust stable MSVC, Visual Studio C++ Build Tools with Windows SDK, Node and WebView2. Run from this directory in PowerShell.

```
npm.cmd ci
npm.cmd test
node tests/ocr.mjs
npm.cmd run build
Set-Location src-tauri
cargo fmt --check
cargo test --release -- --include-ignored
cargo clippy --release
Set-Location ..
npm.cmd run test:reader
npm.cmd run tauri build
```

Outputs appear under src-tauri/target/release and bundle/nsis within it. First build needs internet for dependencies. See PROGRESS.md before use.
