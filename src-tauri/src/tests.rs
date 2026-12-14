use super::*;
use std::io::Write;
#[test]
fn scan_restore_and_exclude() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("books");
    let sub = root.join("日本語");
    fs::create_dir_all(&sub).unwrap();
    let old = sub.join("किताब.PDF");
    fs::write(&old, b"fixture").unwrap();
    fs::write(root.join("copy.pdf"), b"fixture").unwrap();
    fs::write(root.join("ignore.txt"), b"text").unwrap();
    let open = || {
        let db = Connection::open(dir.path().join("test.sqlite")).unwrap();
        db.execute_batch(include_str!("../schema.sql")).unwrap();
        db
    };
    let mut db = open();
    let rows = scan(&mut db, Some(root.clone())).unwrap();
    assert_eq!(rows.len(), 1);
    assert!(rows[0].available);
    db.execute("UPDATE books SET position=5", []).unwrap();
    drop(db);
    let mut db = open();
    fs::remove_file(root.join("copy.pdf")).unwrap();
    fs::rename(old, root.join("new.pdf")).unwrap();
    let moved = scan(&mut db, None).unwrap();
    assert_eq!(moved[0].id, rows[0].id);
    assert_eq!(moved[0].title, "new");
    assert_eq!(moved[0].position, 5);
    let offline = dir.path().join("offline");
    fs::rename(&root, &offline).unwrap();
    assert!(!scan(&mut db, None).unwrap()[0].available);
    fs::rename(offline, &root).unwrap();
    assert!(scan(&mut db, None).unwrap()[0].available);
    db.execute("UPDATE books SET hidden=1", []).unwrap();
    assert!(scan(&mut db, None).unwrap().is_empty());
    assert!(root.join("new.pdf").exists());
}
pub(crate) fn fixture(href: &str) -> Vec<u8> {
    let mut z = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opf = format!(r#"<package><item id="x" href="{href}"/><itemref idref="x"/></package>"#);
    for (name, data) in [
        (
            "META-INF/container.xml",
            r#"<rootfile full-path="OPS/book.opf"/>"#,
        ),
        ("OPS/book.opf", opf.as_str()),
        (
            "OPS/a.xhtml",
            "<html><body><script>bad</script><h1>Part <em>One</em></h1><p>Hello</p><h2>Next</h2></body></html>",
        ),
    ] {
        z.start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        z.write_all(data.as_bytes()).unwrap();
    }
    z.finish().unwrap().into_inner()
}
#[test]
fn reads_epub_text_only() {
    let chapters: serde_json::Value =
        serde_json::from_slice(&epub::read(fixture("a.xhtml")).unwrap()).unwrap();
    assert_eq!(chapters[0]["title"], "Part One");
    assert_eq!(chapters[0]["blocks"][1]["text"], "Hello");
    assert_eq!(chapters[0]["blocks"][2]["level"], 2);
    assert!(!chapters.to_string().contains("bad"));
}
#[test]
fn rejects_corrupt_and_traversal() {
    assert!(epub::read(vec![0; 42]).is_err());
    assert!(epub::read(fixture("../a.xhtml")).is_err());
}
#[test]
fn native_notifications_trigger_nested_rescans() {
    let dir = tempfile::tempdir().unwrap();
    let nested = dir.path().join("nested");
    fs::create_dir(&nested).unwrap();
    let mut db = Connection::open_in_memory().unwrap();
    db.execute_batch(include_str!("../schema.sql")).unwrap();
    scan(&mut db, Some(dir.path().into())).unwrap();
    let watcher = monitor::Monitor::default();
    watcher.arm(&db).unwrap();
    let wait = || {
        for _ in 0..100 {
            if watcher.pending() {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        panic!("no notification within five seconds")
    };
    let first = nested.join("one.pdf");
    fs::write(&first, b"fixture").unwrap();
    wait();
    let original = scan(&mut db, None).unwrap();
    assert_eq!(original.len(), 1);
    let second = nested.join("two.pdf");
    fs::rename(first, &second).unwrap();
    wait();
    let renamed = scan(&mut db, None).unwrap();
    assert_eq!(renamed[0].title, "two");
    assert_eq!(renamed[0].id, original[0].id);
    fs::remove_file(second).unwrap();
    wait();
    assert!(!scan(&mut db, None).unwrap()[0].available);
}
#[test]
#[ignore = "large synthetic shelf benchmark"]
fn large_shelf() {
    let mut db = Connection::open_in_memory().unwrap();
    db.execute_batch(include_str!("../schema.sql")).unwrap();
    let tx = db.transaction().unwrap();
    for i in 0..10000 {
        tx.execute("INSERT INTO books(id) VALUES(?)", [i]).unwrap();
        tx.execute(
            "INSERT INTO files VALUES(?,?,100,1,1)",
            params![format!("book{i}.pdf"), i],
        )
        .unwrap();
    }
    tx.commit().unwrap();
    let start = std::time::Instant::now();
    assert_eq!(list_books(&db, false).unwrap().len(), 10000);
    println!("10000 book metadata rows {:?}", start.elapsed());
}
