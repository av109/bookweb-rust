use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{codecs::jpeg::JpegEncoder, ImageDecoder, ImageFormat, ImageReader};
use std::io::{Cursor, Read};
const PREFIX: &str = "data:image/jpeg;base64,";
fn thumbnail(bytes: &[u8]) -> Result<Vec<u8>> {
    let reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(err)?;
    if !matches!(
        reader.format(),
        Some(ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::WebP)
    ) {
        return Err("Choose a JPEG, PNG or WebP image.".into());
    }
    let mut decoder = reader.into_decoder().map_err(err)?;
    let (w, h) = decoder.dimensions();
    if w == 0 || h == 0 || w > 16384 || h > 16384 || decoder.total_bytes() > 100 * 1024 * 1024 {
        return Err("Image dimensions are too large.".into());
    }
    let orientation = decoder.orientation().map_err(err)?;
    let mut img = image::DynamicImage::from_decoder(decoder).map_err(err)?;
    img.apply_orientation(orientation);
    let small = img.thumbnail(480, 720);
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, 88)
        .encode_image(&small.to_rgb8())
        .map_err(err)?;
    Ok(out)
}
#[tauri::command]
pub async fn choose_cover() -> Result<Option<String>> {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(path) = rfd::FileDialog::new()
            .add_filter("Cover image", &["jpg", "jpeg", "png", "webp"])
            .pick_file()
        else {
            return Ok(None);
        };
        if !safe(&path) || !path.is_file() {
            return Err("Choose a local image without links.".into());
        }
        let mut bytes = Vec::new();
        const LIMIT: u64 = 16 * 1024 * 1024;
        fs::File::open(path)
            .map_err(err)?
            .take(LIMIT + 1)
            .read_to_end(&mut bytes)
            .map_err(err)?;
        if bytes.len() as u64 > LIMIT {
            return Err("Choose an image under 16 MiB.".into());
        }
        Ok(Some(format!(
            "{PREFIX}{}",
            STANDARD.encode(thumbnail(&bytes)?)
        )))
    })
    .await
    .map_err(err)?
}
pub fn save(db: &Connection, id: &str, value: &str) -> Result<()> {
    if value.is_empty() {
        db.execute("DELETE FROM covers WHERE id=?", [id])
            .map_err(err)?;
        return Ok(());
    }
    if value.len() > 1024 * 1024 {
        return Err("Thumbnail too large".into());
    }
    let bytes = STANDARD
        .decode(value.strip_prefix(PREFIX).ok_or("Invalid image")?)
        .map_err(err)?;
    let (w, h) = ImageReader::with_format(Cursor::new(&bytes), ImageFormat::Jpeg)
        .into_dimensions()
        .map_err(err)?;
    if w > 480 || h > 720 {
        return Err("Invalid thumbnail dimensions".into());
    }
    let revision = blake3::hash(&bytes).to_hex().to_string();
    db.execute(
        "INSERT OR REPLACE INTO covers SELECT id,?,? FROM books WHERE id=?",
        params![revision, bytes, id],
    )
    .map_err(err)?;
    Ok(())
}
#[tauri::command]
pub async fn custom_cover(app: tauri::AppHandle, id: String) -> Result<String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes: Vec<u8> = app
            .state::<Db>()
            .lock()
            .map_err(err)?
            .query_row("SELECT jpeg FROM covers WHERE id=?", [id], |r| r.get(0))
            .map_err(err)?;
        Ok(format!("{PREFIX}{}", STANDARD.encode(bytes)))
    })
    .await
    .map_err(err)?
}
fn available_path(db: &Connection, id: &str) -> Result<PathBuf> {
    let path:String=db.query_row("SELECT path FROM files JOIN books USING(id) WHERE id=? AND available AND NOT hidden ORDER BY path LIMIT 1",[id],|r|r.get(0)).optional().map_err(err)?.ok_or("Book unavailable")?;
    let path = PathBuf::from(path);
    if !path.is_absolute() || !safe(&path) || !eligible(&path) || !path.is_file() {
        return Err("Book unavailable. Rescan the library.".into());
    }
    Ok(path)
}
#[tauri::command]
pub async fn reveal(app: tauri::AppHandle, id: String) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Db>();
        let path = {
            let db = state.lock().map_err(err)?;
            available_path(&db, &id)?
        };
        let explorer =
            PathBuf::from(std::env::var_os("SystemRoot").ok_or("Windows folder unavailable")?)
                .join("explorer.exe");
        std::process::Command::new(explorer)
            .arg("/select,")
            .arg(path)
            .spawn()
            .map_err(err)?;
        Ok(())
    })
    .await
    .map_err(err)?
}
pub fn relink(db: &mut Connection, id: &str, path: &Path) -> Result<()> {
    if !eligible(path) || !safe(path) || !path.is_file() {
        return Err("Choose a PDF or EPUB file without links.".into());
    }
    let mut file = fs::File::open(path).map_err(err)?;
    let meta = file.metadata().map_err(err)?;
    let mut hasher = blake3::Hasher::new();
    std::io::copy(&mut file, &mut hasher).map_err(err)?;
    if hasher.finalize().to_hex().as_str() != id {
        return Err("This file differs from the missing book. Choose an identical copy or add it separately.".into());
    }
    let tx = db.transaction().map_err(err)?;
    let old:String=tx.query_row("SELECT path FROM files WHERE id=? AND NOT EXISTS(SELECT 1 FROM files WHERE id=? AND available) ORDER BY path LIMIT 1",[id,id],|r|r.get(0)).optional().map_err(err)?.ok_or("Book is no longer missing. Rescan the library.")?;
    if !path
        .extension()
        .unwrap_or_default()
        .eq_ignore_ascii_case(Path::new(&old).extension().unwrap_or_default())
    {
        return Err("Choose the original book format.".into());
    }
    let name = path.to_string_lossy();
    tx.execute("DELETE FROM roots WHERE path=?", [&old])
        .map_err(err)?;
    let mut stmt = tx.prepare("SELECT path FROM roots").map_err(err)?;
    let covered = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(err)?
        .flatten()
        .any(|root| path.starts_with(root));
    drop(stmt);
    if !covered {
        tx.execute("INSERT OR IGNORE INTO roots VALUES(?)", [&name])
            .map_err(err)?;
    }
    tx.execute("DELETE FROM files WHERE path=? AND id=?", params![old, id])
        .map_err(err)?;
    tx.execute(
        "INSERT OR REPLACE INTO files VALUES(?,?,?,NULL,1)",
        params![name, id, meta.len()],
    )
    .map_err(err)?;
    tx.commit().map_err(err)
}
#[cfg(test)]
mod tests {
    use super::*;
    fn database() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("../schema.sql")).unwrap();
        db
    }
    #[test]
    fn custom_cover_can_be_reverted() {
        let mut db = database();
        let dir = tempfile::tempdir().unwrap();
        let book = dir.path().join("book.pdf");
        fs::write(&book, b"original").unwrap();
        let id = scan(&mut db, Some(book.clone())).unwrap()[0].id.clone();
        let bytes = thumbnail(include_bytes!("../icons/32x32.png")).unwrap();
        assert!(bytes.starts_with(&[255, 216]));
        save(&db, &id, &format!("{PREFIX}{}", STANDARD.encode(bytes))).unwrap();
        assert!(!list_books(&db, false).unwrap()[0].cover_revision.is_empty());
        save(&db, &id, "").unwrap();
        assert!(list_books(&db, false).unwrap()[0].cover_revision.is_empty());
        assert_eq!(fs::read(book).unwrap(), b"original");
        assert!(thumbnail(b"bogus").is_err());
    }
    #[test]
    fn relink_checks_content_and_keeps_progress() {
        let dir = tempfile::tempdir().unwrap();
        let old = dir.path().join("old.pdf");
        let new = dir.path().join("new 雪.pdf");
        let wrong = dir.path().join("different.pdf");
        fs::write(&old, b"original").unwrap();
        fs::write(&wrong, b"other").unwrap();
        let mut db = database();
        let id = scan(&mut db, Some(old.clone())).unwrap()[0].id.clone();
        db.execute("UPDATE books SET position=9", []).unwrap();
        fs::rename(&old, &new).unwrap();
        scan(&mut db, None).unwrap();
        assert!(available_path(&db, &id).is_err());
        assert!(relink(&mut db, &id, &wrong).is_err());
        assert!(!list_books(&db, false).unwrap()[0].available);
        relink(&mut db, &id, &new).unwrap();
        let rows = scan(&mut db, None).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].position, 9);
        assert_eq!(available_path(&db, &id).unwrap(), new);
        assert!(available_path(&db, "unknown").is_err());
    }
}
