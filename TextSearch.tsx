import React, { useState, useEffect, useRef } from "react";
import { reading } from "./reading";
export function TextSearch({ books, open }) {
  const [q, query] = useState("");
  const [rows, set] = useState([]);
  const [status, report] = useState("");
  const byId = new Map(books.filter((b) => !b.hidden).map((b) => [b.id, b]));
  useEffect(() => {
    let cancelled = false;
    set([]);
    report("");
    if (!q.trim()) return;
    const t = setTimeout(async () => {
      try {
        const results = await reading({ kind: "search", query: q });
        if (cancelled) return;
        const matches = results.filter((r) => byId.has(r.id));
        if (!matches.length) report("No matching notes or indexed passages.");
        set(matches);
      } catch (e) {
        if (!cancelled) report(String(e));
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q, books]);
  return (
    <>
      <p>
        Find notes and indexed passages across your library. Use Find inside a
        book to index it for offline search.
      </p>
      <input
        type="search"
        autoFocus
        value={q}
        onChange={(e) => query(e.target.value)}
        placeholder="Search notes and book text"
        maxLength={160}
      />
      <div className="entries">
        {status}
        {rows.map((row, i) => {
          const book = byId.get(row.id);
          if (!book) return null;
          return (
            <div className="entry" key={i}>
              <div>
                <strong>
                  {book.custom_title || book.embedded_title || book.title}
                </strong>
                <small>
                  {row.source} · {book.pdf ? "Page" : "Chapter"} {row.page + 1}
                </small>
                <p>{row.text}</p>
              </div>
              <button
                disabled={!book.available}
                onClick={() => open(book.id, row.page)}
              >
                {book.available ? "Open" : "Unavailable"}
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
}
export function IndexBook({ id, doc, pdf, total }) {
  const [status, report] = useState("");
  const [running, start] = useState(false);
  const cancel = useRef(false);
  useEffect(
    () => () => {
      cancel.current = true;
    },
    [],
  );
  async function run() {
    cancel.current = false;
    start(true);
    try {
      for (let page = 0; page < total; page++) {
        if (cancel.current) return;
        let text;
        if (pdf) {
          const p = await doc.getPage(page + 1);
          const content = await p.getTextContent();
          text =
            content.items.map((t) => t.str || "").join(" ") +
            " " +
            (doc.ocr?.[page] || "");
          p.cleanup();
        } else {
          text = doc[page].blocks.map((b) => b.text).join(" ");
        }
        if (cancel.current) return;
        await reading({ kind: "index", id, page, text });
        report(page + 1 + " / " + total);
      }
      report("Indexed for library search.");
    } catch (e) {
      report(String(e));
    } finally {
      start(false);
    }
  }
  return (
    <div>
      <button
        disabled={!total}
        onClick={() => {
          if (running) {
            cancel.current = true;
            report("Stopped");
          } else run();
        }}
      >
        {running ? "Stop indexing" : "Index book for library search"}
      </button>
      <small>{status}</small>
    </div>
  );
}
