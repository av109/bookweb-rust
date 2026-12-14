# Third-party components

Prototype source adapted from av109/3d-library- (package declares ISC). React, React Three Fiber, Three.js and Vite use MIT. PDF.js uses Apache-2.0. GSAP has its own license. Tauri uses MIT or Apache-2.0. See package-lock.json and src-tauri/Cargo.lock for resolved dependencies. Full notices and redistribution review remain pending. PdfCraft and RustEpubReader are references only.
The Rust image crate supplies JPEG, PNG and WebP decoding and JPEG encoding for custom covers. See the locked dependency versions in src-tauri/Cargo.lock.

The PDF writer uses pdf-lib (MIT). The EPUB source preview uses DOMPurify. JSZip is used in fixture checks. The packaged PDF.js CMaps, standard fonts and ICC profiles include their bundled license files. Windows OCR relies on installed Windows features.
