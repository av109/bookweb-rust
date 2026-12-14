import React, { useEffect, useState, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { reading } from "./reading";

const styles = ["yellow", "mint", "rose", "underline", "strike"];
function root(area) {
  return area?.querySelector("article,.folioText");
}
function anchored(el, item) {
  if (!el || !item.quote) return null;
  let start = item.start;
  if (el.textContent.slice(start, start + item.quote.length) !== item.quote) {
    start = el.textContent.indexOf(item.quote);
    if (start < 0 || el.textContent.lastIndexOf(item.quote) !== start)
      return null;
  }
  const end = start + item.quote.length;
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = new Range();
  let n = 0,
    started = false;
  while (walk.nextNode()) {
    const t = walk.currentNode,
      k = n + t.length;
    if (!started && k > start) {
      range.setStart(t, start - n);
      started = true;
    }
    if (started && k >= end) {
      range.setEnd(t, end - n);
      return range;
    }
    n = k;
  }
  return null;
}
export function highlightPage(area, notes, page, query = "") {
  const el = root(area);
  if (!el || !CSS.highlights) return;
  for (const style of styles) {
    const ranges = notes
      .filter((n) => n.page === page && n.style === style)
      .map((n) => anchored(el, n))
      .filter(Boolean);
    CSS.highlights.set("folio-" + style, new Highlight(...ranges));
  }
  const hits = [];
  if (query.trim()) {
    const text = el.textContent.toLowerCase(),
      needle = query.trim().toLowerCase();
    for (
      let n = text.indexOf(needle);
      n >= 0 && hits.length < 300;
      n = text.indexOf(needle, n + needle.length)
    ) {
      const range = anchored(el, {
        start: n,
        quote: el.textContent.slice(n, n + needle.length),
      });
      if (range) hits.push(range);
    }
  }
  CSS.highlights.set("folio-match", new Highlight(...hits));
}
export function scrollNote(area, note) {
  const range = anchored(root(area), note);
  if (range)
    area.scrollTop +=
      range.getBoundingClientRect().top - area.getBoundingClientRect().top - 70;
}
export function useNotes({
  id,
  area,
  page,
  spot,
  notes,
  setNotes,
  warn,
  show,
  search,
}) {
  const [draft, edit] = useState<any>();
  const [filter, setFilter] = useState("");
  const [message, status] = useState("");
  useEffect(() => {
    const el = area.current;
    function select() {
      const sel = getSelection();
      if (!sel?.rangeCount || sel.isCollapsed) return;
      const r = sel.getRangeAt(0),
        base = root(el);
      if (!base?.contains(r.commonAncestorContainer)) return;
      const quote = r.toString();
      if (!quote.trim() || quote.length > 30000) return;
      const before = new Range();
      before.selectNodeContents(base);
      before.setEnd(r.startContainer, r.startOffset);
      const rect = r.getBoundingClientRect();
      const sheet = el.querySelector(".pdfSheet"),
        quads = [];
      if (sheet?.view) {
        const box = sheet.getBoundingClientRect();
        for (const a of Array.from(r.getClientRects()).slice(0, 1500)) {
          if (a.width < 1 || a.height < 1) continue;
          const point = (x, y) =>
            sheet.view.convertToPdfPoint(x - box.left, y - box.top);
          quads.push([
            ...point(a.left, a.top),
            ...point(a.right, a.top),
            ...point(a.left, a.bottom),
            ...point(a.right, a.bottom),
          ]);
        }
      }
      edit({
        key: crypto.randomUUID(),
        page,
        start: before.toString().length,
        quote,
        quads,
        style: "yellow",
        fraction: spot.current.fraction,
        note: "",
        x: rect.left,
        y: rect.bottom + 8,
      });
    }
    el.addEventListener("mouseup", select);
    el.addEventListener("keyup", select);
    return () => {
      el.removeEventListener("mouseup", select);
      el.removeEventListener("keyup", select);
    };
  }, [page]);
  useEffect(() => {
    edit(undefined);
  }, [page]);
  async function save(item, remove = false) {
    const { x, y, ...data } = item;
    try {
      const rows = await reading({
        kind: "note",
        id,
        key: item.key,
        data: remove ? null : data,
      });
      setNotes(rows);
      getSelection()?.removeAllRanges();
      edit(undefined);
    } catch (e) {
      warn(String(e));
    }
  }
  async function exportFile(markdown) {
    try {
      const ok = await invoke("export_notes", {
        id,
        title:
          document.querySelector(".readingBar strong")?.textContent || "Folio",
        markdown,
      });
      status(ok ? "Export saved." : "");
    } catch (e) {
      status(String(e));
    }
  }
  const toolbar = draft && (
    <form
      className="pinEditor"
      style={{
        left: Math.max(
          8,
          Math.min(innerWidth - 344, draft.x ?? innerWidth / 2 - 170),
        ),
        top: Math.max(8, Math.min(innerHeight - 290, draft.y ?? 90)),
      }}
      onSubmit={(e) => {
        e.preventDefault();
        save(draft);
      }}
    >
      <div className="pinTools">
        {draft.quote &&
          styles.map((style) => (
            <button
              key={style}
              type="button"
              className={style}
              title={style}
              aria-label={style}
              aria-pressed={draft.style === style}
              onClick={() => edit({ ...draft, style })}
            >
              {style === "underline" ? "U" : style === "strike" ? "S" : "●"}
            </button>
          ))}
        <button
          type="button"
          aria-label="Dismiss note"
          onClick={() => edit(undefined)}
        >
          ×
        </button>
      </div>
      <textarea
        aria-label="Note"
        placeholder="Add a note…"
        maxLength={12000}
        value={draft.note}
        onChange={(e) => edit({ ...draft, note: e.target.value })}
      />
      <div className="pinTools">
        {draft.quote && (
          <>
            <button
              type="button"
              onClick={() =>
                navigator.clipboard
                  .writeText(draft.quote)
                  .catch(() => warn("Copy unavailable"))
              }
            >
              Copy
            </button>
            <button
              type="button"
              onClick={() => {
                search(draft.quote.slice(0, 150));
                show("Find");
                edit(undefined);
              }}
            >
              Find
            </button>
          </>
        )}
        <button disabled={!draft.quote && !draft.note.trim()}>
          {draft.quote ? "Save highlight" : "Save note"}
        </button>
      </div>
    </form>
  );
  const panel = (
    <>
      <button
        className="saveMark"
        onClick={() =>
          edit({
            key: crypto.randomUUID(),
            page,
            style: "note",
            fraction: spot.current.fraction,
            note: "",
            quote: "",
          })
        }
      >
        Add page note
      </button>
      <input
        type="search"
        placeholder="Search notes and highlights"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      <div>
        Export with bookmarks{" "}
        <button onClick={() => exportFile(true)}>Markdown</button>
        <button onClick={() => exportFile(false)}>JSON</button>
      </div>
      <p>{message}</p>
    </>
  );
  return { draft, edit, toolbar, panel, save, filter };
}
export function Ocr({ id, page, doc }) {
  const [text, setText] = useState("");
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  useEffect(() => {
    let active = true;
    reading({ kind: "ocr", id, page })
      .then((t) => {
        if (active) setText(t || "");
      })
      .catch((e) => fail(String(e)));
    return () => {
      active = false;
    };
  }, []);
  async function run() {
    wait(true);
    fail("");
    try {
      const p = await doc.getPage(page + 1);
      const base = p.getViewport({ scale: 1 });
      const viewport = p.getViewport({
        scale: Math.min(3, 2500 / Math.max(base.width, base.height)),
      });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await p.render({
        canvas,
        canvasContext: canvas.getContext("2d"),
        viewport,
      }).promise;
      const jpeg = canvas.toDataURL("image/jpeg", 0.94).split(",")[1];
      const value = await invoke<string>("recognize", { id, page, jpeg });
      setText(value);
      doc.ocr[page] = value;
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <p>
        Use installed Windows OCR languages to extract text from page {page + 1}
        .
      </p>
      <button className="saveMark" disabled={busy || !doc} onClick={run}>
        {busy ? "Recognizing…" : "Recognize page"}
      </button>
      <p>{error}</p>
      <div style={{ userSelect: "text", whiteSpace: "pre-wrap" }}>{text}</div>
    </>
  );
}
