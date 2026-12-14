# Architecture

React Three Fiber and GSAP adapt the prototype shelf, inspection, hardcover geometry and theme from av109/3d-library- at b18d2cd. Vite bundles the UI and local PDF.js worker. Models are created in a moving window around the current index and disposed on unmount.

Rust owns selection through rfd. IPC accepts picker modes and content IDs instead of arbitrary file paths. A blocking task walks registered roots, skips reparse points and updates SQLite in one WAL transaction. File size and timestamps avoid redundant hashes. Identical byte streams share progress and exclusion. Changed content creates a new identity. Missing paths stay recorded. Reads recheck the hash.

PDF.js paints a single page into a canvas. PdfCraft's engine depends on its workspace for fonts, editing, rendering and organization. Integration remains unevaluated beyond initial inspection. RustEpubReader separates EPUB, activity and annotation services. This build uses zip and roxmltree for limited spine-ordered text extraction. No XHTML enters the webview. This approach loses layout and does not cover the EPUB specification.

Security limits include no remote origins in CSP, read-only document access, a 256 MiB file check and a 32 MiB decoded EPUB text limit. This is not a hardened sandbox. Use trusted files during development.

Windows file notifications set an atomic flag. Every two seconds the idle shelf checks the flag and coalesces pending events into one background scan. A one-minute fallback scan re-registers folder watches and checks standalone paths and unavailable drives. Results arriving during inspection or a drag are deferred. The current book stays selected by content ID when possible. The scan still walks all registered roots, which needs profiling for large libraries.

Schema v2 adds previews keyed by BLAKE3 book ID. A single frontend queue serves visible models and the selected title. PDF.js extracts document properties and renders page one locally. Rust reads bounded EPUB entries and selects OPF metadata and raster art. The webview downsizes images to fit 480 by 720 pixels, then stores a JPEG data URL and text through Rust IPC. No document markup is injected into the DOM. Failed extraction falls back to a generated cover.

Schema v3 adds title and author overrides keyed by content hash. Display order is local edit, embedded value, then filename or format. The manager queries visible and hidden books separately from the shelf state and filters them in memory. Embedded metadata becomes searchable once the preview is cached. Removing a root deletes only file references outside all remaining roots in a transaction, then rebuilds native watches. Book records remain for later reimport.

Schema v4 stores JPEG thumbnails separately from automatic previews. Each custom cover has a BLAKE3 revision that invalidates the active model when art changes. Saving a cover and metadata is one SQLite transaction. Rust decodes local images and constrains the output to 480 by 720 pixels. Relinking checks the stored content hash and extension, preserves progress, and registers the selected file if no folder already covers it. Explorer resolves a visible book ID to an available path in SQLite.

Schema v5 adds preferences, reading_offset and bookmarks. Rust updates the page and scroll fraction in a single transaction. The client serializes reading commands to avoid writes arriving out of order and debounces scroll updates. Positions are zero-based internally. A bookmark key combines book ID, page or chapter index and a rounded vertical fraction. Content hash identity survives file moves.

The Rust EPUB reader returns JSON blocks with text and heading levels. The webview creates only paragraph and heading elements via textContent. PDF.js paints a bounded canvas with a separate selectable TextLayer. The contents panel resolves explicit and named PDF destinations. Search reads text on demand and cancels stale requests when the query changes.

## Schema 6 and reader tools

Annotations store text offsets, the exact selected quote, page, fractional position and PDF quads alongside the user's comment. The UI restores ranges using the CSS Custom Highlight API. Organization, activity and recognized text are keyed by book ID. A separate opt-in FTS5 table stores passages by page. Cached automatic artwork is capped at 2,048 entries, preserving text metadata. User artwork is retained separately.

Folio uses SQLite online backup. Restore verifies integrity, schema and sources, then copies known tables inside a transaction after native confirmation. Index row IDs are preserved. Original document bytes are never included as book files. Output uses same-directory temporary files and no-clobber persistence.

The EPUB reader builds whitelisted DOM nodes from Rust traversal events. Raster illustrations are read from bounded ZIP entries. Internal links resolve within the spine. No publisher script or external resource is loaded. User-authored editor markup is sanitized for preview. Rust rewrites copies with uncompressed mimetype first and reopens them. The PDF writer uses pdf-lib in the webview. PDF.js checks each exported page before handing bytes to Rust. Windows OCR receives a raster of the requested page only.
