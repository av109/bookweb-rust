import React, { useState } from "react";
function elements(doc, tag) {
  return Array.from(doc.getElementsByTagNameNS("*", tag)) as Element[];
}
const serialize = (node) => new XMLSerializer().serializeToString(node);
function parse(text) {
  return new DOMParser().parseFromString(text, "application/xml");
}
export function Spine({ model, change, choose }) {
  const name = Object.keys(model).find((n) => n.toLowerCase().endsWith(".opf"));
  const [chapter, title] = useState("");
  if (!name) return null;
  const doc = parse(model[name]);
  const spine = elements(doc, "spine")[0],
    manifest = elements(doc, "manifest")[0],
    metadata = elements(doc, "metadata")[0];
  if (!spine || !manifest || !metadata) return null;
  const root = name.slice(0, name.lastIndexOf("/") + 1);
  const rows = elements(doc, "itemref");
  const items = elements(doc, "item");
  function update(extra = {}) {
    change({ ...model, ...extra, [name]: serialize(doc) });
  }
  function add() {
    const key = "folio-" + crypto.randomUUID();
    const href = key + ".xhtml";
    const item = doc.createElementNS(manifest.namespaceURI, "item");
    item.setAttribute("id", key);
    item.setAttribute("href", href);
    item.setAttribute("media-type", "application/xhtml+xml");
    manifest.append(item);
    const ref = doc.createElementNS(spine.namespaceURI, "itemref");
    ref.setAttribute("idref", key);
    spine.append(ref);
    const content = parse(
      '<html xmlns="http://www.w3.org/1999/xhtml"><head><title/></head><body><h1/><p/></body></html>',
    );
    for (const tag of ["title", "h1"])
      elements(content, tag)[0].textContent = chapter;
    update({ [root + href]: serialize(content) });
    choose(root + href);
    title("");
  }
  return (
    <details>
      <summary>Metadata and reading order</summary>
      {["title", "creator", "language"].map((tag) => (
        <label key={tag}>
          {tag === "creator" ? "Author" : tag}
          <input
            value={elements(metadata, tag)[0]?.textContent || ""}
            onChange={(e) => {
              let el = elements(metadata, tag)[0];
              if (!el) {
                el = doc.createElementNS(
                  "http://purl.org/dc/elements/1.1/",
                  "dc:" + tag,
                );
                metadata.append(el);
              }
              el.textContent = e.target.value;
              update();
            }}
          />
        </label>
      ))}
      <p>
        Reordering changes the spine. Update the navigation resource separately.
        Removing a chapter from the spine keeps its file for existing links.
      </p>
      {rows.map((ref, i) => {
        const href =
          items
            .find((n) => n.id === ref.getAttribute("idref"))
            ?.getAttribute("href") || "";
        return (
          <div key={i}>
            <button
              onClick={() => choose(root + decodeURIComponent(href))}
              disabled={!(root + href in model)}
            >
              {href}
            </button>
            <button
              disabled={!i}
              onClick={() => {
                spine.insertBefore(ref, rows[i - 1]);
                update();
              }}
            >
              ↑
            </button>
            <button
              disabled={i === rows.length - 1}
              onClick={() => {
                spine.insertBefore(rows[i + 1], ref);
                update();
              }}
            >
              ↓
            </button>
            <button
              disabled={rows.length < 2}
              onClick={() => {
                ref.remove();
                update();
              }}
            >
              Remove from order
            </button>
          </div>
        );
      })}
      <input
        aria-label="New chapter title"
        placeholder="New chapter title"
        value={chapter}
        onChange={(e) => title(e.target.value)}
      />
      <button disabled={!chapter.trim()} onClick={add}>
        Append chapter
      </button>
    </details>
  );
}
export function Paragraphs({ doc, update }) {
  const body = elements(doc, "body")[0];
  if (!body) return null;
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) {
    const n = walker.currentNode;
    if (n.nodeValue?.trim() && !n.parentElement?.closest("script,style"))
      nodes.push(n);
  }
  return (
    <details>
      <summary>Edit text without markup</summary>
      {nodes.map((n, i) => (
        <label key={i}>
          {n.parentElement.localName} {i + 1}
          <input
            value={n.nodeValue}
            onChange={(e) => {
              n.nodeValue = e.target.value;
              update(serialize(doc));
            }}
          />
        </label>
      ))}
    </details>
  );
}
