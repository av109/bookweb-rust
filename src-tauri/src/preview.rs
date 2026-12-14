use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::io::{Cursor, Read};

#[derive(serde::Serialize, serde::Deserialize, Default)]
pub struct Preview {
    title: String,
    author: String,
    cover: String,
}

fn lookup(db: &Connection, id: &str) -> Result<Option<Preview>> {
    db.query_row(
        "SELECT title,author,cover FROM previews WHERE id=? AND cover<>'expired'",
        [id],
        |r| {
            Ok(Preview {
                title: r.get(0)?,
                author: r.get(1)?,
                cover: r.get(2)?,
            })
        },
    )
    .optional()
    .map_err(err)
}
#[tauri::command]
pub async fn cached(app: tauri::AppHandle, id: String) -> Result<Option<Preview>> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Db>();
        let db = state.lock().map_err(err)?;
        lookup(&db, &id)
    })
    .await
    .map_err(err)?
}
fn persist(db: &Connection, id: &str, p: Preview) -> Result<()> {
    if p.cover.len() > 524288
        || (!p.cover.is_empty() && !p.cover.starts_with("data:image/jpeg;base64,"))
        || p.title.len() > 4096
        || p.author.len() > 4096
    {
        return Err("Invalid preview".into());
    }
    db.execute(
        "INSERT OR REPLACE INTO previews SELECT id,?,?,? FROM books WHERE id=? AND NOT hidden",
        params![p.title, p.author, p.cover, id],
    )
    .map_err(err)?;
    Ok(())
}
#[tauri::command]
pub async fn save_preview(app: tauri::AppHandle, id: String, preview: Preview) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Db>();
        let db = state.lock().map_err(err)?;
        persist(&db, &id, preview)?;
        db.execute("UPDATE previews SET cover='expired' WHERE rowid IN (SELECT rowid FROM previews WHERE cover NOT IN ('','expired') ORDER BY rowid DESC LIMIT -1 OFFSET 2048)",[]).map_err(err)?;
        Ok(())
    })
    .await
    .map_err(err)?
}
#[tauri::command]
pub async fn epub_preview(app: tauri::AppHandle, id: String) -> Result<Preview> {
    tauri::async_runtime::spawn_blocking(move || {
        let (_, data) = source(&app, &id)?;
        extract(data)
    })
    .await
    .map_err(err)?
}
fn extract(data: Vec<u8>) -> Result<Preview> {
    let mut zip = zip::ZipArchive::new(Cursor::new(data)).map_err(err)?;
    if zip.len() > 20000 {
        return Err("Too many entries".into());
    }
    let mut entry = |name: &str, limit: u64| -> Result<Vec<u8>> {
        if name.contains([':', '\\']) || name.split('/').any(|s| s.is_empty() || s == "..") {
            return Err("Unsafe path".into());
        }
        let mut bytes = Vec::new();
        zip.by_name(name)
            .map_err(err)?
            .take(limit + 1)
            .read_to_end(&mut bytes)
            .map_err(err)?;
        if bytes.len() as u64 > limit {
            return Err("Oversized entry".into());
        }
        Ok(bytes)
    };
    let xml = String::from_utf8(entry("META-INF/container.xml", 256 * 1024)?).map_err(err)?;
    let container = roxmltree::Document::parse(&xml).map_err(err)?;
    let path = container
        .descendants()
        .find_map(|n| n.attribute("full-path"))
        .ok_or("No package")?;
    let opf = String::from_utf8(entry(path, 4 * 1024 * 1024)?).map_err(err)?;
    let doc = roxmltree::Document::parse(&opf).map_err(err)?;
    let mut result = Preview::default();
    if let Some(meta) = doc.descendants().find(|n| n.has_tag_name("metadata")) {
        let values = |tag: &str| {
            meta.children()
                .filter(|n| n.has_tag_name(tag))
                .filter_map(|n| n.text())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .take(12)
                .collect::<Vec<_>>()
        };
        result.title = values("title")
            .first()
            .unwrap_or(&"")
            .chars()
            .take(512)
            .collect();
        result.author = values("creator").join(", ").chars().take(512).collect();
    }
    let legacy = doc
        .descendants()
        .find(|n| n.has_tag_name("meta") && n.attribute("name") == Some("cover"))
        .and_then(|n| n.attribute("content"));
    let items = doc.descendants().filter(|n| n.has_tag_name("item"));
    let image = items
        .clone()
        .find(|n| {
            n.attribute("properties")
                .unwrap_or("")
                .split_whitespace()
                .any(|s| s == "cover-image")
        })
        .or_else(|| {
            items
                .clone()
                .find(|n| legacy.is_some() && n.attribute("id") == legacy)
        })
        .or_else(|| items.clone().find(|n| n.attribute("id") == Some("cover")));
    if let Some(href) = image.and_then(|n| n.attribute("href")) {
        let base = path.rfind('/').map_or("", |i| &path[..=i]);
        let name = format!(
            "{base}{}",
            href.trim_start_matches("./").replace("%20", " ")
        );
        if let Ok(bytes) = entry(&name, 8 * 1024 * 1024) {
            let mime = if bytes.starts_with(&[255, 216, 255]) {
                "jpeg"
            } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
                "png"
            } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
                "webp"
            } else {
                return Ok(result);
            };
            result.cover = format!("data:image/{mime};base64,{}", STANDARD.encode(bytes));
        }
    }
    Ok(result)
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    fn fixture(marker: &str, href: &str) -> Vec<u8> {
        let mut z = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let opf = format!(
            r#"<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>雪 &amp; Sun</dc:title><dc:creator>R. Das</dc:creator><dc:creator>J. Wu</dc:creator>{}</metadata><manifest><item id="art" href="{href}" {}/></manifest></package>"#,
            if marker == "2" {
                r#"<meta name="cover" content="art"/>"#
            } else {
                ""
            },
            if marker == "3" {
                r#"properties="cover-image""#
            } else {
                ""
            }
        );
        for (name, bytes) in [
            (
                "META-INF/container.xml",
                br#"<rootfile full-path="OPS/book.opf"/>"#.as_slice(),
            ),
            ("OPS/book.opf", opf.as_bytes()),
            (
                "OPS/my art.png",
                include_bytes!("../icons/32x32.png").as_slice(),
            ),
        ] {
            z.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            z.write_all(bytes).unwrap();
        }
        z.finish().unwrap().into_inner()
    }
    #[test]
    fn epub2_and_3() {
        for version in ["2", "3"] {
            let p = extract(fixture(version, "my%20art.png")).unwrap();
            assert_eq!(p.title, "雪 & Sun");
            assert_eq!(p.author, "R. Das, J. Wu");
            assert!(p.cover.starts_with("data:image/png;base64,iVBOR"));
        }
    }
    #[test]
    fn unsafe_cover_keeps_title() {
        let p = extract(fixture("3", "../escape.png")).unwrap();
        assert!(p.cover.is_empty());
        assert_eq!(p.title, "雪 & Sun");
    }
    #[test]
    fn migrate_cache_without_losing_progress() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE books(id TEXT PRIMARY KEY,hidden INTEGER DEFAULT 0,position INTEGER DEFAULT 0); INSERT INTO books VALUES('x',0,7); PRAGMA user_version=1;").unwrap();
        db.execute_batch(include_str!("../schema.sql")).unwrap();
        persist(
            &db,
            "x",
            Preview {
                title: "Test".into(),
                ..Default::default()
            },
        )
        .unwrap();
        db.execute_batch(include_str!("../schema.sql")).unwrap();
        assert_eq!(lookup(&db, "x").unwrap().unwrap().title, "Test");
        assert_eq!(
            db.query_row("SELECT position FROM books", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            7
        );
    }
}
