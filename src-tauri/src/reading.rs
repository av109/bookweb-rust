use super::*;
use serde_json::{json, Value};

#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Action {
    Settings,
    Index {
        id: String,
        page: u32,
        text: String,
    },
    Search {
        query: String,
    },
    Note {
        id: String,
        key: String,
        data: Option<Value>,
    },
    ListNotes {
        id: String,
    },
    Time {
        id: String,
        seconds: u32,
    },
    Ocr {
        id: String,
        page: u32,
    },
    Organize {
        id: String,
        collection: String,
        tags: String,
        favorite: bool,
        finished: bool,
    },
    Unread {
        id: String,
    },
    Set {
        key: String,
        value: i64,
    },
    Open {
        id: String,
    },
    Progress {
        id: String,
        page: u32,
        fraction: f64,
    },
    Mark {
        id: String,
        page: u32,
        fraction: f64,
        label: Option<String>,
    },
}
pub fn notes(db: &Connection, id: &str) -> Result<Value> {
    let mut q = db
        .prepare("SELECT data FROM annotations WHERE book=? ORDER BY page,key")
        .map_err(err)?;
    let mut rows = Vec::new();
    for row in q.query_map([id], |r| r.get::<_, String>(0)).map_err(err)? {
        rows.push(serde_json::from_str::<Value>(&row.map_err(err)?).map_err(err)?);
    }
    Ok(Value::Array(rows))
}
pub fn marks(db: &Connection, id: &str) -> Result<Value> {
    let mut q = db
        .prepare("SELECT page,fraction,label FROM bookmarks WHERE id=? ORDER BY page,fraction")
        .map_err(err)?;
    let rows=q.query_map([id],|r|Ok(json!({"page":r.get::<_,u32>(0)?,"fraction":r.get::<_,f64>(1)?,"label":r.get::<_,String>(2)?}))).map_err(err)?;
    Ok(Value::Array(
        rows.collect::<rusqlite::Result<_>>().map_err(err)?,
    ))
}
fn apply(db: &mut Connection, action: Action) -> Result<Value> {
    match action {
        Action::Time { id, seconds } => {
            db.execute(
                "UPDATE activity SET seconds=seconds+? WHERE id=?",
                params![seconds.min(60), id],
            )
            .map_err(err)?;
        }
        Action::Organize {
            id,
            collection,
            tags,
            favorite,
            finished,
        } => {
            if collection.len() > 500 || tags.len() > 2000 {
                return Err("Collection or tags too long".into());
            }
            db.execute(
                "INSERT OR REPLACE INTO organization VALUES(?,?,?,?,?)",
                params![id, collection.trim(), tags.trim(), favorite, finished],
            )
            .map_err(err)?;
        }
        Action::Unread { id } => {
            let tx = db.transaction().map_err(err)?;
            tx.execute("UPDATE books SET position=0 WHERE id=?", [&id])
                .map_err(err)?;
            tx.execute("DELETE FROM reading_offset WHERE id=?", [&id])
                .map_err(err)?;
            tx.execute("UPDATE organization SET finished=0 WHERE id=?", [&id])
                .map_err(err)?;
            tx.execute("DELETE FROM activity WHERE id=?", [&id])
                .map_err(err)?;
            tx.commit().map_err(err)?;
        }
        Action::Ocr { id, page } => {
            return Ok(json!(db
                .query_row(
                    "SELECT content FROM recognized WHERE id=? AND page=?",
                    params![id, page],
                    |r| r.get::<_, String>(0)
                )
                .optional()
                .map_err(err)?))
        }
        Action::ListNotes { id } => return notes(db, &id),
        Action::Note { id, key, data } => {
            if let Some(value) = data {
                let page = value["page"].as_u64().ok_or("Missing page")?;
                if value["key"].as_str() != Some(&key)
                    || key.len() > 100
                    || value.to_string().len() > 1024 * 1024
                {
                    return Err("Invalid annotation".into());
                }
                db.execute(
                    "INSERT OR REPLACE INTO annotations VALUES(?,?,?,?)",
                    params![id, key, page, value.to_string()],
                )
                .map_err(err)?;
            } else {
                db.execute(
                    "DELETE FROM annotations WHERE book=? AND key=?",
                    params![id, key],
                )
                .map_err(err)?;
            }
            return notes(db, &id);
        }
        Action::Index { id, page, text } => {
            if text.len() > 4 * 1024 * 1024 {
                return Err("Page exceeds index limit".into());
            }
            let tx = db.transaction().map_err(err)?;
            tx.execute(
                "INSERT OR IGNORE INTO indexed(id,page) VALUES(?,?)",
                params![id, page],
            )
            .map_err(err)?;
            let row: i64 = tx
                .query_row(
                    "SELECT rowid FROM indexed WHERE id=? AND page=?",
                    params![id, page],
                    |r| r.get(0),
                )
                .map_err(err)?;
            tx.execute(
                "INSERT OR REPLACE INTO page_search(rowid,body) VALUES(?,?)",
                params![row, text],
            )
            .map_err(err)?;
            tx.commit().map_err(err)?;
        }
        Action::Search { query } => {
            let query = query.trim();
            if query.is_empty() {
                return Ok(json!([]));
            }
            let mut values = Vec::new();
            let mut notes=db.prepare("SELECT book,page,json_extract(data,'$.quote'),json_extract(data,'$.note') FROM annotations WHERE instr(lower(coalesce(json_extract(data,'$.quote'),'')||' '||coalesce(json_extract(data,'$.note'),'')),lower(?))>0 LIMIT 100").map_err(err)?;
            for row in notes.query_map([query],|r|Ok(json!({"id":r.get::<_,String>(0)?,"page":r.get::<_,u32>(1)?,"text":format!("{} {}",r.get::<_,Option<String>>(2)?.unwrap_or_default(),r.get::<_,Option<String>>(3)?.unwrap_or_default()).chars().take(240).collect::<String>(),"source":"Note"}))).map_err(err)?{values.push(row.map_err(err)?);}
            let phrase = format!("\"{}\"", query.replace('"', "\"\""));
            let mut q=db.prepare("SELECT indexed.id,indexed.page,snippet(page_search,0,'[',']','…',16) FROM page_search JOIN indexed ON indexed.rowid=page_search.rowid WHERE page_search MATCH ? ORDER BY rank LIMIT 100").map_err(err)?;
            for row in q.query_map([phrase],|r|Ok(json!({"id":r.get::<_,String>(0)?,"page":r.get::<_,u32>(1)?,"text":r.get::<_,String>(2)?,"source":"Text"}))).map_err(err)?{values.push(row.map_err(err)?);}
            return Ok(Value::Array(values));
        }
        Action::Settings => {
            let mut q = db
                .prepare("SELECT key,value FROM preferences")
                .map_err(err)?;
            let mut settings = json!({});
            let rows = q
                .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))
                .map_err(err)?;
            for row in rows {
                let (k, v) = row.map_err(err)?;
                settings[k] = json!(v)
            }
            return Ok(settings);
        }
        Action::Set { key, value } => {
            let valid = match key.as_str() {
                "dark" => 0..=1,
                "brightness" => 40..=120,
                "font" => 0..=2,
                "size" => 14..=36,
                "leading" => 13..=22,
                "zoom" => 50..=300,
                _ => return Err("Unknown preference".into()),
            };
            if !valid.contains(&value) {
                return Err("Invalid preference".into());
            }
            db.execute(
                "INSERT OR REPLACE INTO preferences VALUES(?,?)",
                params![key, value],
            )
            .map_err(err)?;
        }
        Action::Open { id } => {
            let mut ocr = json!({});
            let mut q = db
                .prepare("SELECT page,content FROM recognized WHERE id=?")
                .map_err(err)?;
            for row in q
                .query_map([&id], |r| Ok((r.get::<_, u32>(0)?, r.get::<_, String>(1)?)))
                .map_err(err)?
            {
                let (page, text) = row.map_err(err)?;
                ocr[page.to_string()] = json!(text)
            }
            drop(q);
            db.execute("INSERT INTO activity(id,opened) VALUES(?,unixepoch()) ON CONFLICT(id) DO UPDATE SET opened=excluded.opened",[&id]).map_err(err)?;
            let (page,fraction)=db.query_row("SELECT position,coalesce(fraction,0) FROM books LEFT JOIN reading_offset USING(id) WHERE id=?",[&id],|r|Ok((r.get::<_,u32>(0)?,r.get::<_,f64>(1)?))).map_err(err)?;
            return Ok(
                json!({"page":page,"fraction":fraction,"marks":marks(db,&id)?,"notes":notes(db,&id)?,"ocr":ocr}),
            );
        }
        Action::Progress { id, page, fraction } => {
            let tx = db.transaction().map_err(err)?;
            if tx
                .execute("UPDATE books SET position=? WHERE id=?", params![page, id])
                .map_err(err)?
                != 1
            {
                return Err("Unknown book".into());
            }
            tx.execute(
                "INSERT OR REPLACE INTO reading_offset VALUES(?,?)",
                params![id, fraction],
            )
            .map_err(err)?;
            tx.commit().map_err(err)?;
        }
        Action::Mark {
            id,
            page,
            fraction,
            label,
        } => {
            if let Some(label) = label {
                let label: String = label.trim().chars().take(160).collect();
                if label.is_empty() {
                    return Err("Enter a bookmark name".into());
                }
                db.execute(
                    "INSERT OR REPLACE INTO bookmarks VALUES(?,?,?,?)",
                    params![id, page, fraction, label],
                )
                .map_err(err)?;
            } else {
                db.execute(
                    "DELETE FROM bookmarks WHERE id=? AND page=? AND fraction=?",
                    params![id, page, fraction],
                )
                .map_err(err)?;
            }
            return marks(db, &id);
        }
    }
    Ok(Value::Null)
}
#[tauri::command]
pub async fn reading(app: tauri::AppHandle, action: Action) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Db>();
        let mut db = state.lock().map_err(err)?;
        apply(&mut db, action)
    })
    .await
    .map_err(err)?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn resume_and_marks_survive_restart() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("db");
        let open = || {
            let db = Connection::open(&path).unwrap();
            db.execute_batch(include_str!("../schema.sql")).unwrap();
            db
        };
        let mut db = open();
        db.execute_batch("INSERT INTO books(id,position) VALUES('a',3),('b',1);")
            .unwrap();
        let state = |db: &mut Connection| apply(db, Action::Open { id: "a".into() }).unwrap();
        assert_eq!(state(&mut db)["page"], 3);
        apply(
            &mut db,
            Action::Progress {
                id: "a".into(),
                page: 4,
                fraction: 0.35,
            },
        )
        .unwrap();
        for fraction in [0.2, 0.7] {
            apply(
                &mut db,
                Action::Mark {
                    id: "a".into(),
                    page: 4,
                    fraction,
                    label: Some("読書".into()),
                },
            )
            .unwrap();
        }
        apply(
            &mut db,
            Action::Set {
                key: "size".into(),
                value: 24,
            },
        )
        .unwrap();
        drop(db);
        let mut db = open();
        assert_eq!(apply(&mut db, Action::Settings).unwrap()["size"], 24);
        let s = state(&mut db);
        assert_eq!(s["page"], 4);
        assert_eq!(s["fraction"], 0.35);
        assert_eq!(s["marks"][1]["label"], "読書");
        assert_eq!(marks(&db, "b").unwrap(), json!([]));
        apply(
            &mut db,
            Action::Mark {
                id: "a".into(),
                page: 4,
                fraction: 0.2,
                label: None,
            },
        )
        .unwrap();
        assert_eq!(state(&mut db)["marks"].as_array().unwrap().len(), 1);
        assert!(apply(
            &mut db,
            Action::Progress {
                id: "a".into(),
                page: 99,
                fraction: 1.1
            }
        )
        .is_err());
        assert_eq!(state(&mut db)["page"], 4);
        assert!(apply(
            &mut db,
            Action::Set {
                key: "zoom".into(),
                value: 999
            }
        )
        .is_err());
    }
}
#[test]
fn annotation_and_collection_roundtrip() {
    let mut db = Connection::open_in_memory().unwrap();
    db.execute_batch(include_str!("../schema.sql")).unwrap();
    db.execute("INSERT INTO books(id) VALUES('a')", []).unwrap();
    let note = json!({"key":"n","page":3,"quote":"Café","note":"読書","style":"mint"});
    apply(
        &mut db,
        Action::Note {
            id: "a".into(),
            key: "n".into(),
            data: Some(note.clone()),
        },
    )
    .unwrap();
    let s = apply(&mut db, Action::Open { id: "a".into() }).unwrap();
    assert_eq!(s["notes"][0], note);
    apply(
        &mut db,
        Action::Organize {
            id: "a".into(),
            collection: "Books".into(),
            tags: "one".into(),
            favorite: true,
            finished: true,
        },
    )
    .unwrap();
    apply(&mut db, Action::Unread { id: "a".into() }).unwrap();
    assert!(db
        .query_row(
            "SELECT favorite AND NOT finished FROM organization",
            [],
            |r| r.get::<_, bool>(0)
        )
        .unwrap());
    apply(
        &mut db,
        Action::Note {
            id: "a".into(),
            key: "n".into(),
            data: None,
        },
    )
    .unwrap();
    assert_eq!(notes(&db, "a").unwrap(), json!([]))
}

#[test]
fn fulltext() {
    let mut db = Connection::open_in_memory().unwrap();
    db.execute_batch(include_str!("../schema.sql")).unwrap();
    db.execute("INSERT INTO books(id) VALUES('x')", []).unwrap();
    for text in ["First", "Snow in winter"] {
        apply(
            &mut db,
            Action::Index {
                id: "x".into(),
                page: 5,
                text: text.into(),
            },
        )
        .unwrap();
    }
    assert_eq!(
        apply(
            &mut db,
            Action::Search {
                query: "snow".into()
            }
        )
        .unwrap()[0]["page"],
        5
    );
    assert_eq!(
        apply(
            &mut db,
            Action::Search {
                query: "First".into()
            }
        )
        .unwrap(),
        json!([])
    );
}
