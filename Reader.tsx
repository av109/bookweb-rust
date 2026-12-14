import { IndexBook } from "./TextSearch";
import { pdfOptions } from "./pdfOptions.mjs";
import { layout, blockTarget, epubContents } from "./layout";
import { useNotes, highlightPage, scrollNote, Ocr } from "./Notes";
import Editor from "./Editor";
import React, { useEffect, useState, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { reading } from "./reading";
import { outline, sections, destination, findInBook } from "./navigation.mjs";
import "./reading.css";

export default function Reader({
  volume: v,
  entryPage,
  displayTitle,
  exit,
  dark,
  toggle,
  prefs,
  preference,
  prefError,
}) {
  const [place, setPlace] = useState({ page: v.position });
  const page = place.page;
  const [total, setTotal] = useState(0);
  const [toc, setToc] = useState<any[]>([]);
  const [marks, setMarks] = useState<any[]>([]);
  const [panel, show] = useState("");
  const [error, fail] = useState("");
  const [warning, warn] = useState("");
  const [query, search] = useState("");
  const [hits, results] = useState<any[]>([]);
  const [searching, busy] = useState(false);
  const [width, resize] = useState(0);
  const [progress, track] = useState(0);
  const area = useRef<HTMLDivElement>(null);
  const doc = useRef<any>(null);
  const engine = useRef<any>(null);
  const spot = useRef({ page: v.position, fraction: 0 });
  const anchor = useRef<number | string | null>(null);
  const ready = useRef(false);
  const timer = useRef<number>(0);
  const unit = v.pdf ? "Page" : "Chapter";
  const current = unit + " " + (page + 1);
  const [notes, setNotes] = useState<any[]>([]);
  const [editor, editBook] = useState(false);
  const [painted, redraw] = useState(0);
  const pendingNote = useRef<any>(null);
  const annotations = useNotes({
    id: v.id,
    area,
    page,
    spot,
    notes,
    setNotes,
    warn,
    show,
    search,
  });
  useEffect(() => {
    if (!total) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible")
        reading({ kind: "time", id: v.id, seconds: 15 }).catch(() => {});
    }, 15000);
    return () => clearInterval(timer);
  }, [total]);
  useEffect(() => {
    if (ready.current) {
      highlightPage(area.current, notes, page, query);
      if (pendingNote.current?.page === page) {
        scrollNote(area.current, pendingNote.current);
        pendingNote.current = null;
      }
    }
  }, [painted, notes, query, page]);
  function persist() {
    clearTimeout(timer.current);
    reading({ kind: "progress", id: v.id, ...spot.current }).catch(() =>
      warn("Could not save your position."),
    );
  }
  function onScroll() {
    const el = area.current!;
    if (!ready.current) return;
    const distance = el.scrollHeight - el.clientHeight;
    if (distance <= 0) return;
    const fraction = Math.max(0, Math.min(1, el.scrollTop / distance));
    spot.current.fraction = fraction;
    track(fraction);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(persist, 350);
  }
  function go(n: number, fraction = 0, block?: number | string) {
    if (!Number.isInteger(n) || n < 0 || n >= total) return;
    ready.current = false;
    anchor.current = block ?? null;
    spot.current = { page: n, fraction };
    track(fraction);
    v.position = n;
    setPlace({ page: n });
    persist();
  }
  async function jump(row) {
    try {
      const n = row.dest ? await destination(doc.current, row.dest) : row.page;
      go(n, row.fraction || 0, row.fragment || row.block);
      show("");
    } catch {
      warn("This destination could not be opened.");
    }
  }
  async function bookmark(label: string | null, position = spot.current) {
    try {
      const saved = await reading({
        kind: "mark",
        id: v.id,
        page: position.page,
        fraction: Math.round(position.fraction * 10000) / 10000,
        label,
      });
      setMarks(saved);
    } catch {
      warn("Could not update bookmarks.");
    }
  }
  useEffect(() => {
    let closed = false,
      task;
    async function open() {
      const [data, state] = await Promise.all([
        invoke<ArrayBuffer>("read_book", { id: v.id }),
        reading({ kind: "open", id: v.id }),
      ]);
      if (closed) return;
      let count;
      if (v.pdf) {
        const pdf = await import("pdfjs-dist");
        if (closed) return;
        engine.current = pdf;
        pdf.GlobalWorkerOptions.workerSrc = worker;
        task = pdf.getDocument({
          data: new Uint8Array(data),
          ...pdfOptions(),
          isEvalSupported: false,
          useWasm: false,
        });
        doc.current = await task.promise;
        if (closed) return;
        count = doc.current.numPages;
        doc.current
          .getOutline()
          .then((items) => {
            if (!closed) setToc(outline(items));
          })
          .catch(() => {});
      } else {
        doc.current = JSON.parse(new TextDecoder().decode(data));
        count = doc.current.length;
        const embedded = epubContents(doc.current);
        setToc(embedded.length ? embedded : sections(doc.current));
      }
      const page = Math.min(entryPage ?? state.page, count - 1);
      if (entryPage !== undefined) state.fraction = 0;
      spot.current = { page, fraction: state.fraction };
      track(state.fraction);
      setMarks(state.marks);
      setNotes(state.notes || []);
      if (v.pdf) doc.current.ocr = state.ocr || {};
      setPlace({ page });
      setTotal(count);
    }
    open().catch((e) => {
      if (!closed) fail(String(e));
    });
    const observer = new ResizeObserver(() =>
      resize(area.current?.clientWidth || 0),
    );
    observer.observe(area.current!);
    return () => {
      closed = true;
      observer.disconnect();
      clearTimeout(timer.current);
      if (doc.current) persist();
      task?.destroy();
    };
  }, []);
  useEffect(() => {
    if (!total || !width) return;
    const el = area.current!;
    let stopped = false,
      render,
      layer;
    ready.current = false;
    fail("");
    el.replaceChildren();
    el.scrollLeft = 0;
    async function paint() {
      if (!v.pdf) {
        const article = document.createElement("article");
        const chapter = doc.current[page];
        if (chapter.events) {
          await layout(article, doc.current, page, v.id, jump);
          if (stopped) return;
        } else
          for (const block of chapter.blocks) {
            const node = document.createElement(
              block.level ? "h" + block.level : "p",
            );
            node.textContent = block.text;
            article.append(node);
          }
        el.append(article);
        if (anchor.current !== null) {
          const node = chapter.events
            ? blockTarget(
                article,
                typeof anchor.current === "string"
                  ? anchor.current
                  : chapter.blocks[anchor.current],
              )
            : article.children[anchor.current];
          if (node) {
            el.scrollTop = 0;
            el.scrollTop =
              node.getBoundingClientRect().top -
              el.getBoundingClientRect().top -
              24;
            spot.current.fraction =
              el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight);
            track(spot.current.fraction);
            persist();
          }
          anchor.current = null;
        }
      } else {
        const p = await doc.current.getPage(page + 1);
        if (stopped) return;
        const base = p.getViewport({ scale: 1 });
        const scale =
          (Math.min(1150, Math.max(100, width - 40)) * prefs.zoom) /
          100 /
          base.width;
        const view = p.getViewport({ scale });
        const raster = p.getViewport({
          scale: Math.min(
            scale * devicePixelRatio,
            5000 / Math.max(base.width, base.height),
          ),
        });
        const sheet = document.createElement("div");
        sheet.className = "pdfSheet";
        (sheet as any).view = view;
        sheet.style.width = view.width + "px";
        sheet.style.height = view.height + "px";
        sheet.style.setProperty(
          "--total-scale-factor",
          String(scale * base.userUnit),
        );
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(raster.width);
        canvas.height = Math.ceil(raster.height);
        const text = document.createElement("div");
        text.className = "folioText";
        sheet.append(canvas, text);
        el.append(sheet);
        render = p.render({
          canvas,
          canvasContext: canvas.getContext("2d"),
          viewport: raster,
        });
        await render.promise;
        if (stopped) return;
        try {
          layer = new engine.current.TextLayer({
            textContentSource: p.streamTextContent(),
            container: text,
            viewport: view,
          });
          await layer.render();
        } catch {
          if (!stopped) warn("Text selection is unavailable on this page.");
        }
        p.cleanup();
      }
      if (stopped) return;
      el.scrollTop =
        spot.current.fraction * Math.max(0, el.scrollHeight - el.clientHeight);
      ready.current = true;
      redraw((n) => n + 1);
    }
    paint().catch((e) => {
      if (!stopped) fail(String(e));
    });
    return () => {
      stopped = true;
      ready.current = false;
      render?.cancel();
      layer?.cancel();
    };
  }, [total, place, width, prefs.zoom, prefs.font, prefs.leading, prefs.size]);
  useEffect(() => {
    const abort = new AbortController();
    results([]);
    if (!total || panel !== "Find" || !query.trim()) {
      busy(false);
      return;
    }
    busy(true);
    const delay = setTimeout(() => {
      findInBook(doc.current, v.pdf, query, abort.signal, (rows) => {
        if (!abort.signal.aborted) results(rows);
      })
        .then((rows) => {
          if (!abort.signal.aborted) results(rows);
        })
        .catch(() => {
          if (!abort.signal.aborted)
            warn("Could not search the entire document.");
        })
        .finally(() => {
          if (!abort.signal.aborted) busy(false);
        });
    }, 300);
    return () => {
      clearTimeout(delay);
      abort.abort();
    };
  }, [panel, query, total]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (editor) return;
      if (annotations.draft) {
        if (e.key === "Escape") annotations.edit(undefined);
        return;
      }
      if (e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "Escape") {
        panel ? show("") : exit();
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        show("Find");
        return;
      }
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement
      )
        return;
      if (e.ctrlKey && e.key.toLowerCase() === "d" && total) {
        e.preventDefault();
        show("Bookmarks");
        return;
      }
      if (e.key === "ArrowLeft") go(page - 1);
      if (e.key === "ArrowRight") go(page + 1);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const setting = v.pdf ? "zoom" : "size";
  const step = v.pdf ? 10 : 1;
  const size = prefs[setting];
  return (
    <div className="readingDesk">
      {annotations.toolbar}
      {editor && (
        <Editor
          v={v}
          notes={notes}
          doc={doc.current}
          close={() => editBook(false)}
        />
      )}
      <nav className="readingBar">
        <button onClick={exit}>← Back</button>
        <strong title={displayTitle}>{displayTitle}</strong>
        {[
          "Contents",
          "Find",
          "Bookmarks",
          "Notes",
          ...(v.pdf ? ["OCR"] : []),
          "Appearance",
        ].map((name) => (
          <button
            key={name}
            aria-pressed={panel === name}
            onClick={() => show(panel === name ? "" : name)}
          >
            {name}
          </button>
        ))}
        <button disabled={!total} onClick={() => editBook(true)}>
          Edit copy
        </button>
        <button onClick={toggle}>{dark ? "Light" : "Dark"}</button>
      </nav>
      {(error || warning || prefError || !total) && (
        <div className="readingNotice" role="alert">
          {error || warning || prefError || "Opening…"}
        </div>
      )}
      <div className="readingBody">
        {panel && (
          <aside className="readingPanel">
            <div className="panelTitle">
              <b>{panel}</b>
              <button aria-label="Close panel" onClick={() => show("")}>
                ×
              </button>
            </div>
            {panel === "Notes" && (
              <>
                {annotations.panel}
                {notes
                  .filter((n) =>
                    (n.quote + " " + n.note)
                      .toLowerCase()
                      .includes(annotations.filter.toLowerCase()),
                  )
                  .map((n) => (
                    <div key={n.key}>
                      <button
                        className="rowLink"
                        onClick={() => {
                          pendingNote.current = n;
                          jump(n);
                        }}
                      >
                        <small>
                          {unit} {n.page + 1} · {n.style}
                        </small>
                        <div className="excerpt">{n.quote}</div>
                        <b>{n.note}</b>
                      </button>
                      <button onClick={() => annotations.edit(n)}>Edit</button>
                      <button onClick={() => annotations.save(n, true)}>
                        Remove
                      </button>
                    </div>
                  ))}
              </>
            )}
            {panel === "OCR" && (
              <Ocr key={page} id={v.id} page={page} doc={doc.current} />
            )}
            {panel === "Contents" && (
              <>
                {!toc.length && total > 0 && (
                  <p>
                    No outline is available. Enter a {unit.toLowerCase()} number
                    below.
                  </p>
                )}
                {toc.map((row, i) => (
                  <button
                    className="rowLink"
                    key={i}
                    style={{ paddingLeft: 10 + row.level * 13 }}
                    aria-current={row.page === page ? true : undefined}
                    onClick={() => jump(row)}
                  >
                    {row.title}
                  </button>
                ))}
              </>
            )}
            {panel === "Find" && (
              <>
                <IndexBook
                  id={v.id}
                  pdf={v.pdf}
                  total={total}
                  doc={doc.current}
                />
                <input
                  autoFocus
                  type="search"
                  aria-label="Find in book"
                  placeholder="Find in book"
                  value={query}
                  maxLength={150}
                  onChange={(e) => search(e.target.value)}
                />
                {query.trim() && (
                  <p>
                    {searching
                      ? "Searching…"
                      : hits.length === 200
                        ? "First 200 results"
                        : hits.length + " results"}
                  </p>
                )}
                {hits.map((row, i) => (
                  <button key={i} className="rowLink" onClick={() => jump(row)}>
                    <small>
                      {unit} {row.page + 1}
                    </small>
                    {row.title}
                  </button>
                ))}
              </>
            )}
            {panel === "Bookmarks" && (
              <>
                {total > 0 && (
                  <form
                    key={page}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const label = String(
                        new FormData(e.currentTarget).get("label"),
                      ).trim();
                      if (label) bookmark(label);
                    }}
                  >
                    <input
                      aria-label="Bookmark name"
                      name="label"
                      required
                      maxLength={160}
                      defaultValue={v.pdf ? current : doc.current[page].title}
                    />
                    <button className="saveMark">Save current place</button>
                  </form>
                )}
                {marks.map((row) => (
                  <div className="markRow" key={row.page + "-" + row.fraction}>
                    <button className="rowLink" onClick={() => jump(row)}>
                      <small>
                        {unit} {row.page + 1} · {Math.round(row.fraction * 100)}
                        %
                      </small>
                      {row.label}
                    </button>
                    <button
                      aria-label={"Remove bookmark " + row.label}
                      onClick={() => bookmark(null, row)}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </>
            )}
            {panel === "Appearance" && (
              <>
                <label>
                  Brightness · {prefs.brightness}%
                  <input
                    type="range"
                    min={40}
                    max={120}
                    value={prefs.brightness}
                    onChange={(e) => preference("brightness", +e.target.value)}
                  />
                </label>
                <label>
                  {v.pdf ? "PDF zoom" : "Text size"} · {size}
                  {v.pdf ? "%" : " px"}
                  <input
                    type="range"
                    min={v.pdf ? 50 : 14}
                    max={v.pdf ? 300 : 36}
                    step={step}
                    value={size}
                    onChange={(e) => preference(setting, +e.target.value)}
                  />
                </label>
                {!v.pdf && (
                  <>
                    <label>
                      Typeface
                      <select
                        value={prefs.font}
                        onChange={(e) => preference("font", +e.target.value)}
                      >
                        <option value={0}>Georgia</option>
                        <option value={1}>Segoe UI</option>
                        <option value={2}>Cambria</option>
                      </select>
                    </label>
                    <label>
                      Line spacing · {prefs.leading / 10}
                      <input
                        type="range"
                        min={13}
                        max={22}
                        value={prefs.leading}
                        onChange={(e) => preference("leading", +e.target.value)}
                      />
                    </label>
                  </>
                )}
                <button
                  onClick={() => {
                    preference(setting, v.pdf ? 100 : 20);
                    if (!v.pdf) {
                      preference("font", 0);
                      preference("leading", 17);
                    }
                  }}
                >
                  Reset {v.pdf ? "zoom" : "typography"}
                </button>
              </>
            )}
          </aside>
        )}
        <div
          ref={area}
          tabIndex={0}
          aria-label="Reading area"
          className="readingArea"
          onScroll={onScroll}
          style={{
            filter: "brightness(" + (prefs.brightness ?? 100) + "%)",
            fontFamily: ["Georgia", "Segoe UI", "Cambria"][prefs.font],
            fontSize: prefs.size,
            lineHeight: prefs.leading / 10,
          }}
        />
      </div>
      <div className="readingBottom">
        <button
          disabled={!page}
          aria-label="Previous"
          onClick={() => go(page - 1)}
        >
          ←
        </button>
        {total > 0 && (
          <form
            key={page}
            onSubmit={(e) => {
              e.preventDefault();
              go(Number(new FormData(e.currentTarget).get("n")) - 1);
            }}
          >
            {unit}{" "}
            <input
              aria-label={"Go to " + unit.toLowerCase()}
              name="n"
              type="number"
              min={1}
              max={total}
              required
              defaultValue={page + 1}
            />{" "}
            of {total}
            <button>Go</button>
          </form>
        )}
        <button
          disabled={page + 1 >= total}
          aria-label="Next"
          onClick={() => go(page + 1)}
        >
          →
        </button>
        <progress
          aria-label="Reading progress"
          value={page + progress}
          max={total || 1}
        />
      </div>
    </div>
  );
}
