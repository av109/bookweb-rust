#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use rusqlite::{params, Connection, OptionalExtension};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::Manager;
type Db = Mutex<Connection>;
type Result<T> = std::result::Result<T, String>;
#[derive(serde::Serialize)]
struct Book {
    id: String,
    title: String,
    pdf: bool,
    available: bool,
    position: i64,
    hidden: bool,
    path: String,
    custom_title: String,
    custom_author: String,
    embedded_title: String,
    embedded_author: String,
    cover_revision: String,
    collection: String,
    tags: String,
    favorite: bool,
    finished: bool,
    opened: i64,
    seconds: i64,
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn eligible(p: &Path) -> bool {
    p.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("epub") || e.eq_ignore_ascii_case("pdf"))
}
fn safe(p: &Path) -> bool {
    use std::os::windows::fs::MetadataExt;
    p.ancestors()
        .all(|a| fs::symlink_metadata(a).is_ok_and(|m| m.file_attributes() & 0x400 == 0))
}
fn scan(db: &mut Connection, add: Option<PathBuf>) -> Result<Vec<Book>> {
    let tx = db.transaction().map_err(err)?;
    if let Some(path) = add {
        if !safe(&path) {
            return Err("Choose a local folder or file without links or junctions.".into());
        }
        tx.execute(
            "INSERT OR IGNORE INTO roots VALUES(?)",
            [path.to_string_lossy()],
        )
        .map_err(err)?;
    }
    tx.execute("UPDATE files SET available=0", [])
        .map_err(err)?;
    let mut stmt = tx.prepare("SELECT path FROM roots").map_err(err)?;
    for root in stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(err)?
        .flatten()
    {
        for entry in walkdir::WalkDir::new(root)
            .follow_root_links(false)
            .into_iter()
            .filter_entry(|e| safe(e.path()))
            .flatten()
        {
            let p = entry.path();
            if !entry.file_type().is_file() || !eligible(p) {
                continue;
            }
            let Ok(meta) = entry.metadata() else { continue };
            let path = p.to_string_lossy();
            let modified = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|t| t.as_nanos() as i64);
            if tx
                .execute(
                    "UPDATE files SET available=1 WHERE path=? AND size=? AND modified=?",
                    params![path, meta.len(), modified],
                )
                .map_err(err)?
                > 0
            {
                continue;
            }
            let Ok(mut f) = fs::File::open(p) else {
                continue;
            };
            let mut h = blake3::Hasher::new();
            if std::io::copy(&mut f, &mut h).is_err() {
                continue;
            }
            let id = h.finalize().to_hex().to_string();
            tx.execute("INSERT OR IGNORE INTO books(id) VALUES(?)", [&id])
                .map_err(err)?;
            tx.execute(
                "INSERT OR REPLACE INTO files VALUES(?,?,?,?,1)",
                params![path, id, meta.len(), modified],
            )
            .map_err(err)?;
        }
    }
    drop(stmt);
    tx.commit().map_err(err)?;
    list_books(db, false)
}
mod assets;
mod catalog;
mod storage;
mod tools;
fn list_books(db: &Connection, include_hidden: bool) -> Result<Vec<Book>> {
    let mut q=db.prepare("SELECT b.id,coalesce(min(case when available then path end),min(path)),max(available),position,hidden,
 coalesce(e.title,''),coalesce(e.author,''),coalesce(p.title,''),coalesce(p.author,''),coalesce(c.revision,''),coalesce(o.collection,''),coalesce(o.tags,''),coalesce(o.favorite,0),coalesce(o.finished,0),coalesce(a.opened,0),coalesce(a.seconds,0)
 FROM books b JOIN files f ON b.id=f.id LEFT JOIN edits e ON b.id=e.id LEFT JOIN previews p ON b.id=p.id LEFT JOIN covers c ON b.id=c.id LEFT JOIN organization o ON b.id=o.id LEFT JOIN activity a ON b.id=a.id
 WHERE hidden=0 OR ? GROUP BY b.id ORDER BY 2 COLLATE NOCASE").map_err(err)?;
    let rows = q
        .query_map([include_hidden], |r| {
            let path = PathBuf::from(r.get::<_, String>(1)?);
            Ok(Book {
                id: r.get(0)?,
                title: path
                    .file_stem()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
                pdf: path
                    .extension()
                    .unwrap_or_default()
                    .eq_ignore_ascii_case("pdf"),
                available: r.get(2)?,
                position: r.get(3)?,
                hidden: r.get(4)?,
                path: r.get(1)?,
                custom_title: r.get(5)?,
                custom_author: r.get(6)?,
                embedded_title: r.get(7)?,
                embedded_author: r.get(8)?,
                cover_revision: r.get(9)?,
                collection: r.get(10)?,
                tags: r.get(11)?,
                favorite: r.get(12)?,
                finished: r.get(13)?,
                opened: r.get(14)?,
                seconds: r.get(15)?,
            })
        })
        .map_err(err)?;
    rows.collect::<rusqlite::Result<_>>().map_err(err)
}
#[tauri::command]
async fn library(app: tauri::AppHandle, kind: String) -> Result<Vec<Book>> {
    tauri::async_runtime::spawn_blocking(move || {
        let add = match kind.as_str() {
            "folder" => rfd::FileDialog::new().pick_folder(),
            "book" => rfd::FileDialog::new()
                .add_filter("Books", &["pdf", "epub"])
                .pick_file(),
            _ => None,
        };
        let state = app.state::<Db>();
        let mut db = state.lock().map_err(err)?;
        let rows = scan(&mut db, add)?;
        if kind != "refresh" {
            // The periodic scan remains available if native notifications fail.
            let _ = app.state::<monitor::Monitor>().arm(&db);
        }
        Ok(rows)
    })
    .await
    .map_err(err)?
}
#[tauri::command]
fn update(db: tauri::State<Db>, id: String, position: Option<i64>) -> Result<()> {
    let db = db.lock().map_err(err)?;
    if let Some(n) = position {
        db.execute("UPDATE books SET position=? WHERE id=?", params![n, id])
    } else {
        db.execute("UPDATE books SET hidden=1 WHERE id=?", [id])
    }
    .map_err(err)?;
    Ok(())
}
mod preview;
fn source(app: &tauri::AppHandle, id: &str) -> Result<(PathBuf, Vec<u8>)> {
    let path=app.state::<Db>().lock().map_err(err)?.query_row(
 "SELECT path FROM files JOIN books USING(id) WHERE id=? AND available AND NOT hidden ORDER BY path LIMIT 1",
 [id],|r|r.get::<_,String>(0)).optional().map_err(err)?.ok_or("Book unavailable")?;
    let p = PathBuf::from(path);
    if !safe(&p) || fs::metadata(&p).map_err(err)?.len() > 256 * 1024 * 1024 {
        return Err("Unavailable or over 256 MiB".into());
    }
    let data = fs::read(&p).map_err(err)?;
    if blake3::hash(&data).to_hex().as_str() != id {
        return Err("Book changed. Rescan the library.".into());
    }
    Ok((p, data))
}
#[tauri::command]
async fn read_book(app: tauri::AppHandle, id: String) -> Result<tauri::ipc::Response> {
    tauri::async_runtime::spawn_blocking(move || {
        let (p, data) = source(&app, &id)?;
        if p.extension()
            .unwrap_or_default()
            .eq_ignore_ascii_case("epub")
        {
            return epub::read(data).map(tauri::ipc::Response::new);
        }
        Ok(tauri::ipc::Response::new(data))
    })
    .await
    .map_err(err)?
}
mod epub;
mod monitor;
mod reading;
#[tauri::command]
fn changed(monitor: tauri::State<monitor::Monitor>) -> bool {
    monitor.pending()
}
fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let dir = app.path().app_local_data_dir()?;
            fs::create_dir_all(&dir)?;
            let db = Connection::open(dir.join("library.sqlite"))?;
            db.execute_batch(include_str!("../schema.sql"))?;
            app.manage(Mutex::new(db));
            app.manage(monitor::Monitor::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            library,
            update,
            read_book,
            changed,
            preview::cached,
            preview::save_preview,
            preview::epub_preview,
            catalog::manage,
            assets::choose_cover,
            assets::custom_cover,
            assets::reveal,
            reading::reading,
            storage::archive,
            storage::export_notes,
            tools::recognize,
            tools::save_copy,
            tools::pick_pdf,
            tools::epub_sources,
            tools::epub_copy,
            tools::pictures
        ])
        .run(tauri::generate_context!())
        .expect("Unable to start Folio");
}

#[cfg(test)]
mod tests;
