use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::{
    collections::BTreeMap,
    io::{Cursor, Read, Write},
};
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};
fn ocr(bytes: &[u8]) -> Result<String> {
    use windows::{
        Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap},
        Media::Ocr::OcrEngine,
        Storage::Streams::DataWriter,
    };
    let reader = image::ImageReader::with_format(Cursor::new(bytes), image::ImageFormat::Jpeg);
    let (w, h) = reader.into_dimensions().map_err(err)?;
    if w > 4096 || h > 4096 {
        return Err("Page too large for Windows OCR".into());
    }
    let mut pixels = image::load_from_memory_with_format(bytes, image::ImageFormat::Jpeg)
        .map_err(err)?
        .to_rgba8();
    for px in pixels.pixels_mut() {
        px.0.swap(0, 2)
    }
    let writer = DataWriter::new().map_err(err)?;
    writer.WriteBytes(&pixels).map_err(err)?;
    let buffer = writer.DetachBuffer().map_err(err)?;
    let bitmap =
        SoftwareBitmap::CreateCopyFromBuffer(&buffer, BitmapPixelFormat::Bgra8, w as i32, h as i32)
            .map_err(err)?;
    let engine = OcrEngine::TryCreateFromUserProfileLanguages()
        .map_err(|_| "Windows OCR is unavailable. Check your installed language packs.")?;
    let result = engine
        .RecognizeAsync(&bitmap)
        .map_err(err)?
        .join()
        .map_err(err)?;
    Ok(result.Text().map_err(err)?.to_string())
}
#[tauri::command]
pub async fn recognize(
    app: tauri::AppHandle,
    id: String,
    page: u32,
    jpeg: String,
) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || {
        if jpeg.len() > 24 * 1024 * 1024 {
            return Err("Image too large".into());
        }
        let text = ocr(&STANDARD.decode(jpeg).map_err(err)?)?;
        if text.trim().is_empty() {
            return Err("No text recognized on this page".into());
        }
        app.state::<Db>()
            .lock()
            .map_err(err)?
            .execute(
                "INSERT OR REPLACE INTO recognized VALUES(?,?,?)",
                params![id, page, text],
            )
            .map_err(err)?;
        Ok(text)
    })
    .await
    .map_err(err)?
}
#[tauri::command]
pub async fn save_copy(request: tauri::ipc::Request<'_>) -> Result<bool> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("Expected a PDF".into());
    };
    if !data.starts_with(b"%PDF-") || data.len() > 384 * 1024 * 1024 || !data.ends_with(b"%%EOF") {
        return Err("Invalid or oversized PDF output".into());
    }
    let bytes = data.clone();
    tauri::async_runtime::spawn_blocking(move || storage::export("pdf", &bytes))
        .await
        .map_err(err)?
}
#[tauri::command]
pub async fn pick_pdf() -> Result<tauri::ipc::Response> {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(path) = rfd::FileDialog::new()
            .add_filter("PDF", &["pdf"])
            .pick_file()
        else {
            return Ok(tauri::ipc::Response::new(Vec::<u8>::new()));
        };
        if !safe(&path) || fs::metadata(&path).map_err(err)?.len() > 128 * 1024 * 1024 {
            return Err("Choose a local PDF up to 128 MiB".into());
        }
        let data = fs::read(path).map_err(err)?;
        if !data.starts_with(b"%PDF-") {
            return Err("Invalid PDF".into());
        }
        Ok(tauri::ipc::Response::new(data))
    })
    .await
    .map_err(err)?
}
type Sources = BTreeMap<String, String>;
fn editable(name: &str) -> bool {
    matches!(
        name.rsplit('.')
            .next()
            .unwrap_or("")
            .to_lowercase()
            .as_str(),
        "xhtml" | "html" | "htm" | "css" | "opf" | "ncx"
    )
}
fn sources(bytes: &[u8]) -> Result<Sources> {
    let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(err)?;
    if zip.len() > 20000 {
        return Err("Too many files".into());
    }
    let mut budget = 32 * 1024 * 1024u64;
    let mut map = Sources::new();
    for i in 0..zip.len() {
        let file = zip.by_index(i).map_err(err)?;
        let name = file.name().to_string();
        if file.enclosed_name().is_none()
            || name.contains([':', '\\'])
            || name.split('/').any(|v| v == "..")
        {
            return Err("Unsafe EPUB path".into());
        }
        if matches!(
            name.as_str(),
            "META-INF/encryption.xml" | "META-INF/signatures.xml"
        ) {
            return Err("Editing encrypted or signed EPUBs is unsupported.".into());
        }
        if !editable(&name) {
            continue;
        }
        let mut text = String::new();
        file.take(budget + 1)
            .read_to_string(&mut text)
            .map_err(err)?;
        budget = budget
            .checked_sub(text.len() as u64)
            .ok_or("EPUB source exceeds 32 MiB")?;
        map.insert(name, text);
    }
    Ok(map)
}
fn rewrite(bytes: &[u8], changes: Sources) -> Result<Vec<u8>> {
    let originals = sources(bytes)?;
    for (name, text) in &changes {
        let new_chapter = name
            .rsplit('/')
            .next()
            .is_some_and(|s| s.starts_with("folio-") && s.ends_with(".xhtml"))
            && !name.contains([':', '\\'])
            && !name
                .split('/')
                .any(|p| p.is_empty() || p == ".." || p == ".");
        if !originals.contains_key(name) && !new_chapter {
            return Err("Unknown resource".into());
        }
        if !name.to_lowercase().ends_with(".css") {
            roxmltree::Document::parse(text).map_err(|e| format!("{name}: {e}"))?;
        }
    }
    let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(err)?;
    let mut out = ZipWriter::new(Cursor::new(Vec::new()));
    out.start_file(
        "mimetype",
        SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored),
    )
    .map_err(err)?;
    out.write_all(b"application/epub+zip").map_err(err)?;
    for i in 0..zip.len() {
        let file = zip.by_index(i).map_err(err)?;
        if file.name() == "mimetype" {
            continue;
        }
        if let Some(text) = changes.get(file.name()) {
            out.start_file(file.name(), SimpleFileOptions::default())
                .map_err(err)?;
            out.write_all(text.as_bytes()).map_err(err)?;
        } else {
            out.raw_copy_file(file).map_err(err)?;
        }
    }
    for (name, text) in &changes {
        if !originals.contains_key(name) {
            out.start_file(name.as_str(), SimpleFileOptions::default())
                .map_err(err)?;
            out.write_all(text.as_bytes()).map_err(err)?;
        }
    }
    let data = out.finish().map_err(err)?.into_inner();
    epub::read(data.clone())?;
    Ok(data)
}
#[tauri::command]
pub async fn epub_sources(app: tauri::AppHandle, id: String) -> Result<Sources> {
    tauri::async_runtime::spawn_blocking(move || sources(&source(&app, &id)?.1))
        .await
        .map_err(err)?
}
#[tauri::command]
pub async fn epub_copy(app: tauri::AppHandle, id: String, changes: Sources) -> Result<bool> {
    tauri::async_runtime::spawn_blocking(move || {
        storage::export("epub", &rewrite(&source(&app, &id)?.1, changes)?)
    })
    .await
    .map_err(err)?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn epub_edit_reopens_and_rejects_bad_xml() {
        let bytes = crate::tests::fixture("a.xhtml");
        let mut changes = Sources::new();
        changes.insert(
            "OPS/a.xhtml".into(),
            "<html><body><p>Edited</p></body></html>".into(),
        );
        let data = rewrite(&bytes, changes.clone()).unwrap();
        let mut zip = ZipArchive::new(Cursor::new(&data)).unwrap();
        assert_eq!(zip.by_index(0).unwrap().name(), "mimetype");
        assert!(sources(&data).unwrap()["OPS/a.xhtml"].contains("Edited"));
        assert!(sources(&bytes).unwrap()["OPS/a.xhtml"].contains("Hello"));
        changes.insert("OPS/a.xhtml".into(), "<broken>".into());
        assert!(rewrite(&bytes, changes).is_err());
    }
}
#[test]
#[ignore = "requires Windows English OCR and node tests/ocr.mjs"]
fn windows_ocr_fixture() {
    let text = ocr(&fs::read("target/ocr-test.jpg").unwrap()).unwrap();
    assert!(text.to_lowercase().contains("library"), "{text}");
}
#[tauri::command]
pub async fn pictures(app: tauri::AppHandle, id: String, names: Vec<String>) -> Result<Sources> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut zip = ZipArchive::new(Cursor::new(source(&app, &id)?.1)).map_err(err)?;
        let mut map = Sources::new();
        let mut budget = 16 * 1024 * 1024u64;
        for name in names.into_iter().take(50) {
            if name.contains([':', '\\']) || name.split('/').any(|s| s == ".." || s.is_empty()) {
                continue;
            }
            let Ok(file) = zip.by_name(&name) else {
                continue;
            };
            let mut bytes = Vec::new();
            if file.take(budget + 1).read_to_end(&mut bytes).is_err() || bytes.len() as u64 > budget
            {
                break;
            }
            budget -= bytes.len() as u64;
            let Ok(reader) = image::ImageReader::new(Cursor::new(&bytes)).with_guessed_format()
            else {
                continue;
            };
            let mime = match reader.format() {
                Some(image::ImageFormat::Png) => "png",
                Some(image::ImageFormat::Jpeg) => "jpeg",
                Some(image::ImageFormat::WebP) => "webp",
                _ => continue,
            };
            if reader
                .into_dimensions()
                .is_ok_and(|(w, h)| w.saturating_mul(h) <= 16000000)
            {
                map.insert(
                    name,
                    format!("data:image/{mime};base64,{}", STANDARD.encode(bytes)),
                );
            }
        }
        Ok(map)
    })
    .await
    .map_err(err)?
}
#[test]
#[ignore = "writes synthetic fixtures for the Edge integration suite"]
fn epub_browser_fixture() {
    let mut z = ZipWriter::new(Cursor::new(Vec::new()));
    let files = [
        ("mimetype", "application/epub+zip"),
        (
            "META-INF/container.xml",
            r#"<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OPS/pkg.opf" media-type="application/oebps-package+xml"/></rootfiles></container>"#,
        ),
        (
            "OPS/pkg.opf",
            r#"<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="uid" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:9bc2fd4b-9532-4b3e-8fcd-e56b707d37e4</dc:identifier><dc:title>Fixture</dc:title><dc:language>en</dc:language><meta property="dcterms:modified">2026-12-13T00:00:00Z</meta></metadata><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/><item id="art" href="art.png" media-type="image/png"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>"#,
        ),
        (
            "OPS/nav.xhtml",
            r#"<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Index</title></head><body><nav epub:type="toc"><ol><li><a href="a.xhtml">Introduction</a><ol><li><a href="b.xhtml#flower">Flower</a></li></ol></li></ol></nav></body></html>"#,
        ),
        (
            "OPS/a.xhtml",
            r#"<html xmlns="http://www.w3.org/1999/xhtml"><head><title>First</title></head><body><p><em>Original</em></p><img src="art.png" alt="Illustration"/><a href="b.xhtml#flower">Next section</a></body></html>"#,
        ),
        (
            "OPS/b.xhtml",
            r#"<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Second</title></head><body><h1 id="flower">Rose</h1></body></html>"#,
        ),
    ];
    for (name, data) in files {
        z.start_file(
            name,
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored),
        )
        .unwrap();
        z.write_all(data.as_bytes()).unwrap();
    }
    z.start_file("OPS/art.png", SimpleFileOptions::default())
        .unwrap();
    z.write_all(include_bytes!("../icons/32x32.png")).unwrap();
    let bytes = z.finish().unwrap().into_inner();
    let mut changes = Sources::new();
    changes.insert(
        "OPS/a.xhtml".into(),
        files[4].1.replace("Original", "New wording"),
    );
    let edited = rewrite(&bytes, changes).unwrap();
    let json = epub::read(edited.clone()).unwrap();
    let tree: serde_json::Value = serde_json::from_slice(&json).unwrap();
    assert_eq!(tree[0]["nav"][1]["level"], 1);
    fs::write("target/chapters.json", json).unwrap();
    fs::write("target/edited.epub", edited).unwrap();
}
