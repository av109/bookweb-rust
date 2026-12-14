use super::*;
#[derive(serde::Serialize)]
pub struct Catalog {
    books: Vec<Book>,
    roots: Vec<String>,
}
#[derive(serde::Deserialize)]
pub struct Organization {
    collection: String,
    tags: String,
    finished: bool,
    favorite: bool,
}
#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Action {
    List,
    Locate {
        id: String,
    },
    Edit {
        id: String,
        title: String,
        author: String,
        cover: Option<String>,
        organization: Option<Organization>,
    },
    Restore {
        id: String,
    },
    Detach {
        path: String,
    },
}
fn roots(db: &Connection) -> Result<Vec<String>> {
    let mut q = db
        .prepare("SELECT path FROM roots ORDER BY path COLLATE NOCASE")
        .map_err(err)?;
    let rows = q.query_map([], |r| r.get(0)).map_err(err)?;
    rows.collect::<rusqlite::Result<_>>().map_err(err)
}
fn apply(db: &mut Connection, action: Action) -> Result<Catalog> {
    match action {
        Action::List => (),
        Action::Locate { .. } => return Err("Choose a file first".into()),
        Action::Edit {
            id,
            title,
            author,
            cover,
            organization,
        } => {
            let tx = db.transaction().map_err(err)?;
            if let Some(value) = cover {
                assets::save(&tx, &id, &value)?;
            }
            if let Some(o) = organization {
                tx.execute(
                    "INSERT OR REPLACE INTO organization VALUES(?,?,?,?,?)",
                    params![
                        id,
                        o.collection.trim(),
                        o.tags.trim(),
                        o.favorite,
                        o.finished
                    ],
                )
                .map_err(err)?;
            }
            let title = title.trim();
            let author = author.trim();
            if title.chars().count() > 512 || author.chars().count() > 512 {
                return Err("Use at most 512 characters per field.".into());
            }
            tx.execute(
                "INSERT OR REPLACE INTO edits SELECT id,?,? FROM books WHERE id=?",
                params![title, author, id],
            )
            .map_err(err)?;
            tx.commit().map_err(err)?;
        }
        Action::Restore { id } => {
            db.execute("UPDATE books SET hidden=0 WHERE id=?", [id])
                .map_err(err)?;
        }
        Action::Detach { path } => {
            let tx = db.transaction().map_err(err)?;
            if tx
                .execute("DELETE FROM roots WHERE path=?", [&path])
                .map_err(err)?
                == 0
            {
                return Err("Source already removed.".into());
            }
            let keep = roots(&tx)?;
            {
                let mut q = tx.prepare("SELECT path FROM files").map_err(err)?;
                let paths = q
                    .query_map([], |r| r.get::<_, String>(0))
                    .map_err(err)?
                    .collect::<rusqlite::Result<Vec<_>>>()
                    .map_err(err)?;
                for file in paths {
                    if !keep.iter().any(|root| Path::new(&file).starts_with(root)) {
                        tx.execute("DELETE FROM files WHERE path=?", [file])
                            .map_err(err)?;
                    }
                }
            }
            tx.commit().map_err(err)?;
        }
    }
    Ok(Catalog {
        books: list_books(db, true)?,
        roots: roots(db)?,
    })
}
#[tauri::command]
pub async fn manage(app: tauri::AppHandle, action: Action) -> Result<Catalog> {
    tauri::async_runtime::spawn_blocking(move || {
        let location = if let Action::Locate { id } = &action {
            rfd::FileDialog::new()
                .add_filter("Original book", &["pdf", "epub"])
                .pick_file()
                .map(|p| (id.clone(), p))
        } else {
            None
        };
        let state = app.state::<Db>();
        let mut db = state.lock().map_err(err)?;
        let detach = matches!(action, Action::Detach { .. } | Action::Locate { .. });
        if let Some((id, path)) = location {
            assets::relink(&mut db, &id, &path)?
        }
        let action = if matches!(action, Action::Locate { .. }) {
            Action::List
        } else {
            action
        };
        let catalog = apply(&mut db, action)?;
        if detach {
            let _ = app.state::<monitor::Monitor>().arm(&db);
        }
        Ok(catalog)
    })
    .await
    .map_err(err)?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restore_and_edit_survive_detach() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("one.pdf");
        fs::write(&file, b"original").unwrap();
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("../schema.sql")).unwrap();
        let id = scan(&mut db, Some(file.clone())).unwrap()[0].id.clone();
        db.execute("UPDATE books SET hidden=1,position=42", [])
            .unwrap();
        assert!(list_books(&db, false).unwrap().is_empty());
        assert!(apply(&mut db, Action::List).unwrap().books[0].hidden);
        apply(&mut db, Action::Restore { id: id.clone() }).unwrap();
        apply(
            &mut db,
            Action::Edit {
                id,
                title: "  夜  ".into(),
                author: "A. Sen".into(),
                cover: None,
                organization: None,
            },
        )
        .unwrap();
        let c = apply(
            &mut db,
            Action::Detach {
                path: file.to_string_lossy().into_owned(),
            },
        )
        .unwrap();
        assert!(c.books.is_empty());
        assert_eq!(fs::read(&file).unwrap(), b"original");
        let b = scan(&mut db, Some(file)).unwrap().remove(0);
        assert_eq!(b.position, 42);
        assert_eq!(b.custom_title, "夜");
        assert_eq!(b.custom_author, "A. Sen");
    }
    #[test]
    fn overlapping_sources() {
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("books");
        fs::create_dir(&sub).unwrap();
        fs::write(sub.join("one.pdf"), b"one").unwrap();
        fs::write(dir.path().join("other.pdf"), b"two").unwrap();
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("../schema.sql")).unwrap();
        scan(&mut db, Some(dir.path().into())).unwrap();
        scan(&mut db, Some(sub)).unwrap();
        let c = apply(
            &mut db,
            Action::Detach {
                path: dir.path().to_string_lossy().into_owned(),
            },
        )
        .unwrap();
        assert_eq!(c.books.len(), 1);
        assert_eq!(c.books[0].title, "one");
    }
}
