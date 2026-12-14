use super::{err, Result};
use roxmltree::Document;
use std::io::{Cursor, Read};
pub fn read(bytes: Vec<u8>) -> Result<Vec<u8>> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(err)?;
    if zip.len() > 20000 {
        return Err("Too many archive entries".into());
    }
    let mut budget = 32 * 1024 * 1024;
    let mut load = |name: &str| -> Result<String> {
        if name.contains([':', '\\']) || name.split('/').any(|x| x == ".." || x.is_empty()) {
            return Err("Unsafe archive path".into());
        }
        let file = zip.by_name(name).map_err(err)?;
        let mut s = String::new();
        file.take(budget + 1).read_to_string(&mut s).map_err(err)?;
        if s.len() as u64 > budget {
            return Err("EPUB text exceeds 32 MiB".into());
        }
        budget -= s.len() as u64;
        Ok(s)
    };
    let container = load("META-INF/container.xml")?;
    let xml = Document::parse(&container).map_err(err)?;
    let path = xml
        .descendants()
        .find_map(|n| n.attribute("full-path"))
        .ok_or("Missing package")?;
    let base = path.rfind('/').map_or("", |i| &path[..=i]);
    let package = load(path)?;
    let opf = Document::parse(&package).map_err(err)?;
    let mut chapters = Vec::new();
    let mut nav = Vec::new();
    let manifests: Vec<_> = opf
        .descendants()
        .filter(|n| n.has_tag_name("item"))
        .collect();
    for entry in manifests.iter().filter(|n| {
        n.attribute("properties")
            .unwrap_or("")
            .split_whitespace()
            .any(|s| s == "nav")
            || n.attribute("media-type") == Some("application/x-dtbncx+xml")
    }) {
        let Some(href) = entry.attribute("href") else {
            continue;
        };
        let name = format!("{base}{href}");
        let Ok(source) = load(&name) else { continue };
        let Ok(xml) = Document::parse(&source) else {
            continue;
        };
        let is_ncx = entry.attribute("media-type") == Some("application/x-dtbncx+xml");
        let container = xml.descendants().find(|n| {
            if is_ncx {
                n.has_tag_name("navMap")
            } else {
                n.has_tag_name("nav") && n.attributes().any(|a| a.value() == "toc")
            }
        });
        if let Some(root) = container {
            for node in root
                .descendants()
                .filter(|n| n.has_tag_name(if is_ncx { "navPoint" } else { "a" }))
                .take(10000)
            {
                let (target, label) = if is_ncx {
                    (
                        node.children()
                            .find(|c| c.has_tag_name("content"))
                            .and_then(|c| c.attribute("src")),
                        node.children().find(|c| c.has_tag_name("navLabel")),
                    )
                } else {
                    (node.attribute("href"), Some(node))
                };
                if let (Some(href), Some(label)) = (target, label) {
                    let title: String = label
                        .descendants()
                        .filter(|n| n.is_text())
                        .filter_map(|n| n.text())
                        .flat_map(str::chars)
                        .take(200)
                        .collect();
                    let level = node
                        .ancestors()
                        .filter(|n| n.has_tag_name(if is_ncx { "navPoint" } else { "li" }))
                        .count()
                        .saturating_sub(1)
                        .min(4);
                    nav.push(serde_json::json!({"file":name,"href":href,"title":title.trim(),"level":level}));
                }
            }
        }
        if !nav.is_empty() {
            break;
        }
    }
    for item in opf.descendants().filter(|n| n.has_tag_name("itemref")) {
        let id = item.attribute("idref").ok_or("Invalid spine")?;
        let href = opf
            .descendants()
            .find(|n| n.attribute("id") == Some(id))
            .and_then(|n| n.attribute("href"))
            .ok_or("Missing chapter")?;
        let name = format!(
            "{base}{}",
            href.trim_start_matches("./").replace("%20", " ")
        );
        let source = load(&name)?;
        let chapter = Document::parse(&source).map_err(err)?;
        let Some(body) = chapter.descendants().find(|n| n.has_tag_name("body")) else {
            continue;
        };
        let mut blocks = Vec::new();
        let mut events = Vec::new();
        let mut text = String::new();
        let mut level = 0u8;
        let mut title = String::new();
        let mut skip = 0usize;
        let mut stack = vec![(body, true)];
        while let Some((n, start)) = stack.pop() {
            if start && n.is_element() {
                stack.push((n, false));
                stack.extend(n.children().rev().map(|child| (child, true)))
            }
            let tag = n.tag_name().name();
            if matches!(tag, "style" | "script" | "noscript") {
                if start {
                    skip += 1
                } else {
                    skip -= 1
                }
                continue;
            }
            if skip > 0 {
                continue;
            }
            if start && n.is_text() {
                events.push(serde_json::json!(n.text().unwrap_or_default()));
                text.push_str(n.text().unwrap_or_default());
                continue;
            }
            if n.is_element() {
                if start {
                    events.push(serde_json::json!([
                        tag,
                        n.attribute("id"),
                        n.attribute("href").or(n.attribute("src")),
                        n.attribute("dir"),
                        n.attribute("alt")
                    ]));
                } else {
                    events.push(serde_json::Value::Null)
                }
                if events.len() > 150000 {
                    return Err("Chapter too complex".into());
                }
            }
            if !matches!(
                tag,
                "h1" | "h2"
                    | "h3"
                    | "h4"
                    | "h5"
                    | "h6"
                    | "p"
                    | "br"
                    | "div"
                    | "section"
                    | "li"
                    | "blockquote"
                    | "tr"
                    | "body"
                    | "pre"
            ) {
                continue;
            }
            if !text.trim().is_empty() {
                let clean = text.split_whitespace().collect::<Vec<_>>().join(" ");
                if level > 0 && title.is_empty() {
                    title = clean.chars().take(180).collect()
                }
                blocks.push(serde_json::json!({"text":clean,"level":level}));
            }
            text.clear();
            level = if start && tag.starts_with('h') {
                tag[1..].parse().unwrap_or(0)
            } else {
                0
            };
        }
        if !blocks.is_empty() {
            if title.is_empty() {
                title = chapter
                    .descendants()
                    .find(|n| n.has_tag_name("title"))
                    .and_then(|n| n.text())
                    .unwrap_or("")
                    .trim()
                    .chars()
                    .take(180)
                    .collect()
            }
            if title.is_empty() {
                title = format!("Chapter {}", chapters.len() + 1)
            }
            chapters.push(
                serde_json::json!({"title":title,"blocks":blocks,"events":events,"file":name}),
            );
        }
    }
    if chapters.is_empty() {
        return Err("No readable chapters".into());
    }
    chapters[0]["nav"] = serde_json::Value::Array(nav);
    serde_json::to_vec(&chapters).map_err(err)
}
