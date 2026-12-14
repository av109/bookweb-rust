use super::*;
use rfd::{FileDialog, MessageButtons, MessageDialog, MessageDialogResult};
use serde_json::json;
use std::io::Write;
use tempfile::NamedTempFile;
const TABLES: &[&str] = &[
    "books",
    "roots",
    "files",
    "previews",
    "edits",
    "covers",
    "preferences",
    "reading_offset",
    "bookmarks",
    "annotations",
    "organization",
    "activity",
    "recognized",
];
pub fn write_new(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path.parent().ok_or("Missing output directory")?;
    if !safe(parent) || path.exists() {
        return Err(
            "Choose a new filename in a local folder. Existing files are never overwritten.".into(),
        );
    }
    let mut tmp = NamedTempFile::new_in(parent).map_err(err)?;
    tmp.write_all(bytes).map_err(err)?;
    tmp.as_file().sync_all().map_err(err)?;
    tmp.persist_noclobber(path).map_err(err)?;
    Ok(())
}
pub fn export(ext: &str, bytes: &[u8]) -> Result<bool> {
    let Some(path) = FileDialog::new()
        .add_filter(ext, &[ext])
        .set_file_name(format!("Folio-copy.{ext}"))
        .save_file()
    else {
        return Ok(false);
    };
    if !path
        .extension()
        .is_some_and(|s| s.eq_ignore_ascii_case(ext))
    {
        return Err(format!("Use a .{ext} filename"));
    }
    write_new(&path, bytes)?;
    Ok(true)
}
#[tauri::command]
pub async fn export_notes(
    app: tauri::AppHandle,
    id: String,
    title: String,
    markdown: bool,
) -> Result<bool> {
    tauri::async_runtime::spawn_blocking(move||{
 let state=app.state::<Db>();
 let (notes,marks)={let db=state.lock().map_err(err)?;(reading::notes(&db,&id)?,reading::marks(&db,&id)?)};
 if !markdown{return export("json",&serde_json::to_vec_pretty(&json!({"title":title,"book":id,"pageIndexBase":0,"annotations":notes,"bookmarks":marks})).map_err(err)?)}
 let mut out=format!("# {title}\n\n## Annotations\n");
 for n in notes.as_array().unwrap(){
 out+=&format!("\n### Location {} · {}\n\n> {}\n\n{}\n",1+n["page"].as_u64().unwrap_or(0),n["style"].as_str().unwrap_or("Note"),n["quote"].as_str().unwrap_or("").replace('\n',"\n> "),n["note"].as_str().unwrap_or(""));
 }
 out+="\n## Bookmarks\n";
 for m in marks.as_array().unwrap(){out+=&format!("\n- {} (location {}, {:.0}%)",m["label"].as_str().unwrap_or(""),m["page"].as_u64().unwrap_or(0)+1,m["fraction"].as_f64().unwrap_or(0.)*100.);}
 export("md",out.as_bytes())
 }).await.map_err(err)?
}
fn snapshot(db: &Connection, path: &Path) -> Result<()> {
    if path.exists() {
        return Err("Choose a new filename".into());
    }
    let tmp = NamedTempFile::new_in(path.parent().ok_or("Missing folder")?).map_err(err)?;
    db.backup("main", tmp.path(), None).map_err(err)?;
    let check = Connection::open(tmp.path()).map_err(err)?;
    check
        .execute_batch("PRAGMA journal_mode=DELETE;")
        .map_err(err)?;
    if check
        .query_row("PRAGMA integrity_check", [], |r| r.get::<_, String>(0))
        .map_err(err)?
        != "ok"
    {
        return Err("Backup integrity check failed".into());
    }
    drop(check);
    tmp.persist_noclobber(path).map_err(err)?;
    Ok(())
}
fn load(db: &mut Connection, path: &Path, approve: impl FnOnce(&[String]) -> bool) -> Result<bool> {
    if !safe(path) || !path.is_file() {
        return Err("Invalid backup path".into());
    }
    db.execute("ATTACH DATABASE ? AS incoming", [path.to_string_lossy()])
        .map_err(err)?;
    let result = (|| {
        let tx = db.transaction().map_err(err)?;
        let version: i64 = tx
            .query_row("PRAGMA incoming.user_version", [], |r| r.get(0))
            .map_err(err)?;
        if version != 6
            || tx
                .query_row("PRAGMA incoming.integrity_check", [], |r| {
                    r.get::<_, String>(0)
                })
                .map_err(err)?
                != "ok"
        {
            return Err("Expected a valid Folio schema 6 backup.".into());
        }
        for table in TABLES.iter().chain(["indexed", "page_search"].iter()) {
            let valid:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM incoming.sqlite_master a JOIN main.sqlite_master b USING(name,sql) WHERE a.type='table' AND a.name=?)",[table],|r|r.get(0)).map_err(err)?;
            if !valid {
                return Err(format!("Backup table mismatch: {table}"));
            }
        }
        let sources = tx
            .prepare("SELECT path FROM incoming.roots")
            .map_err(err)?
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(err)?
            .collect::<rusqlite::Result<Vec<_>>>()
            .map_err(err)?;
        if sources
            .iter()
            .any(|s| !Path::new(s).is_absolute() || s.contains(['\r', '\n']))
        {
            return Err("Invalid source".into());
        }
        if !approve(&sources) {
            return Ok(false);
        }
        tx.execute_batch("DELETE FROM page_search; DELETE FROM indexed;")
            .map_err(err)?;
        for table in TABLES.iter().rev() {
            tx.execute(&format!("DELETE FROM main.{table}"), [])
                .map_err(err)?;
        }
        for table in TABLES {
            tx.execute(
                &format!("INSERT INTO main.{table} SELECT * FROM incoming.{table}"),
                [],
            )
            .map_err(err)?;
        }
        tx.execute_batch(
            "INSERT INTO main.indexed(rowid,id,page) SELECT rowid,id,page FROM incoming.indexed;
        INSERT INTO main.page_search(rowid,body) SELECT rowid,body FROM incoming.page_search;",
        )
        .map_err(err)?;
        tx.execute("UPDATE files SET available=0", [])
            .map_err(err)?;
        tx.commit().map_err(err)?;
        Ok(true)
    })();
    db.execute_batch("DETACH DATABASE incoming").map_err(err)?;
    result
}
#[tauri::command]
pub async fn archive(app: tauri::AppHandle, restore: bool) -> Result<bool> {
    tauri::async_runtime::spawn_blocking(move||{
 let picker=FileDialog::new().add_filter("Folio library",&["folio"]);
 let Some(path)=(if restore{picker.pick_file()}else{picker.set_file_name("Library.folio").save_file()}) else{return Ok(false)};
 if !path.extension().is_some_and(|s|s.eq_ignore_ascii_case("folio")){return Err("Choose a .folio file".into())}
 let state=app.state::<Db>();
 let mut db=state.lock().map_err(err)?;
 if !restore{snapshot(&db,&path)?;return Ok(true)}
 let folder=app.path().app_local_data_dir().map_err(err)?;
 let recovery=folder.join(format!("before-restore-{}.folio",std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(err)?.as_millis()));
 snapshot(&db,&recovery)?;
 let changed=load(&mut db,&path,|sources|{
 MessageDialog::new().set_title("Restore Folio library?").set_description(format!("Replace your library and allow Folio to scan these saved sources? Only restore a backup you trust.\n\n{}\n\nRecovery copy saved at {}",sources.join("\n"),recovery.display())).set_buttons(MessageButtons::YesNo).show()==MessageDialogResult::Yes
 })?;
 if changed{let _=app.state::<monitor::Monitor>().arm(&db);}
 Ok(changed)
 }).await.map_err(err)?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn backup_rollback_and_restore() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("library.folio");
        let mut db = Connection::open(dir.path().join("live.sqlite")).unwrap();
        db.execute_batch(include_str!("../schema.sql")).unwrap();
        db.execute_batch(
            "INSERT INTO books(id) VALUES('id'); INSERT INTO annotations VALUES('id','x',1,'{}');",
        )
        .unwrap();
        db.execute_batch("INSERT INTO indexed(id,page) VALUES('id',7); INSERT INTO page_search(rowid,body) VALUES(1,'Winter snow');").unwrap();
        snapshot(&db, &path).unwrap();
        db.execute_batch("DELETE FROM page_search; DELETE FROM indexed;")
            .unwrap();
        assert!(snapshot(&db, &path).is_err());
        db.execute("DELETE FROM annotations", []).unwrap();
        assert!(!load(&mut db, &path, |_| false).unwrap());
        assert_eq!(reading::notes(&db, "id").unwrap(), json!([]));
        assert!(load(&mut db, &path, |_| true).unwrap());
        assert_eq!(reading::notes(&db, "id").unwrap(), json!([{}]));
        assert_eq!(db.query_row("SELECT indexed.page FROM indexed JOIN page_search ON indexed.rowid=page_search.rowid WHERE page_search MATCH 'winter'",[],|r|r.get::<_,i64>(0)).unwrap(),7);
        let book = dir.path().join("old.pdf");
        write_new(&book, b"old").unwrap();
        assert!(write_new(&book, b"new").is_err());
        assert_eq!(fs::read(book).unwrap(), b"old");
    }
}
