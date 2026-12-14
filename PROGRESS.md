# Folio 0.7.0 preview

## Working features

- Local Windows library, recursive folder monitoring and rescans, duplicate grouping, verified relocation, generated and custom covers, personal metadata, tags, collections, favorites, finished and recent books.
- Interactive hardcover shelf, PDF canvas and selectable text, EPUB semantic reflow, raster pictures, internal links, navigation documents, saved reading preferences, reading time, scroll resume, named bookmarks, local annotations and searchable OCR.
- Optional FTS5 index per book, cross-book note and passage search, Markdown and JSON export, SQLite snapshot and confirmed restore with recovery copy.
- PDF and EPUB copy editors with undo, redo, preview and new-file export. The README describes supported operations.

## Remaining limits

This build does not complete every item in Prompt.md. It is intended for personal testing on trusted documents.

- EPUB supports UTF-8, well-formed XML and common structures. Reflow does not reproduce publisher CSS, embedded fonts, SVG, fixed-layout pages, every relative URL or complex layout. Chapters with no text can be omitted. There is no two-page mode, full CFI support, dictionary or animated page curl.
- PDF uses PDF.js and pdf-lib. No native editing of existing text runs, secure redaction, XFA editing, reliable signature preservation, advanced font substitution or automated OCR of entire books. Added text uses a standard Latin font. Form support is limited. Reorganizing pages can invalidate links. Never distribute an extraction on the assumption that removed content was securely erased.
- EPUB editing does not include full resource management, automated link repair, integrated EPUBCheck, or comprehensive split and merge operations. Document editors have no crash recovery or overwrite mode.
- Highlights use text offsets and quotes plus PDF coordinates. Changes in text extraction can displace an anchor. Scroll restoration is relative. Reading preferences are global.
- Sources are loaded into memory up to 256 MiB. EPUB text is limited to 32 MiB. Raster pictures are bounded per chapter. Very large collections, damaged files, high DPI configurations, removable devices and offline installation require further manual QA.
- Packaging assumes an installed WebView2 runtime. The installer is unsigned. The automated browser checks use simulated IPC. The generated EPUB has been inspected using a second ZIP implementation and reopened in the reader, without formal EPUBCheck certification.

## Verification record

- All 19 release-mode Rust tests passed with the extended fixtures enabled, including Windows OCR, annotation persistence, indexed backup restore and a 10,000-row in-memory catalog query. The query took roughly 36–38 ms here, excluding disk scanning, hashing, model creation and rendering.
- All 8 JavaScript tests passed. PDF.js independently checked the PDF written by pdf-lib. The Node fixture reported a standard font URL warning. The Windows build packages fonts, CMaps and ICC data locally.
- Edge integration checks passed for selection and notes, EPUB preview and undo, chapter jumps, bookmark return, typography, narrow search, PDF preview and search, and opening an indexed passage. JSZip checked CRCs and mimetype on a generated EPUB. The reader rendered its illustration and followed its internal link and nested navigation.
- Formatting, Clippy, frontend and Windows release builds passed. The packaged executable exposed Text, Backup, Back up library and Restore backup through Windows accessibility. The installer was built, not installed. No restore was run on personal data.
