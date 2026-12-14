import { Spine, Paragraphs } from "./EpubTools";
import Ink from "./Ink";
import { pdfOptions } from "./pdfOptions.mjs";
import React, { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import DOMPurify from "dompurify";
import { openPdf, createPdf, verifyPdf } from "./pdfEdit.mjs";

function PdfTools({ doc, model, change, sources, fail, wait }) {
  const [selected, select] = useState(0);
  const [kind, pick] = useState("Text");
  const [range, setRange] = useState("");
  const idx = Math.min(selected, model.pages.length - 1);
  const row = model.pages[idx];
  function pages(rows, index = idx) {
    if (!rows.length) return;
    change({ ...model, pages: rows });
    select(Math.min(index, rows.length - 1));
  }
  function patch(values) {
    pages(model.pages.map((p, i) => (i === idx ? { ...p, ...values } : p)));
  }
  function move(delta) {
    const target = idx + delta;
    const rows = model.pages.slice();
    rows.splice(idx, 1);
    rows.splice(target, 0, row);
    pages(rows, target);
  }
  async function append() {
    wait(true);
    try {
      const data = new Uint8Array(await invoke<ArrayBuffer>("pick_pdf"));
      if (!data.length) return;
      const other = await openPdf(data);
      if (other.fields.length)
        throw Error("Merging interactive forms is unsupported.");
      const src = sources.current.push(data) - 1;
      pages(
        [...model.pages, ...other.pages.map((p) => ({ ...p, src }))],
        model.pages.length,
      );
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  async function object(e) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget);
    const obj: any = {
      kind,
      text: fields.get("text"),
      x: Number(fields.get("x")),
      y: Number(fields.get("y")),
      size: Number(fields.get("size")),
    };
    try {
      if (kind === "Image") {
        obj.data = await invoke("choose_cover");
        if (!obj.data) return;
      }
      patch({ objects: [...row.objects, obj] });
    } catch (e) {
      fail(String(e));
    }
  }
  function extract() {
    const keep = new Set<number>();
    for (const part of range.split(",")) {
      const match = part.trim().match(/^(\d+)(?:-(\d+))?$/);
      const a = Number(match?.[1]),
        b = Number(match?.[2] || a);
      if (!match || a < 1 || b < a || b > model.pages.length) {
        fail("Use page ranges such as 1-3, 5.");
        return;
      }
      for (let i = a; i <= b; i++) keep.add(i - 1);
    }
    pages(
      Array.from(keep, (i) => model.pages[i]),
      0,
    );
    setRange("");
  }
  return (
    <div className="pdfTools">
      <div>
        <h3>Page order</h3>
        <select
          size={12}
          aria-label="Page order"
          value={idx}
          onChange={(e) => select(+e.target.value)}
        >
          {model.pages.map((p, i) => (
            <option key={i} value={i}>
              {i + 1} ·{" "}
              {p.src === -1
                ? "Blank"
                : (p.src ? "Merged " : "Original ") + (p.index + 1)}{" "}
              {p.angle ? "+" + p.angle + "°" : ""}
            </option>
          ))}
        </select>
        <button disabled={!idx} onClick={() => move(-1)}>
          ↑ Move
        </button>
        <button
          disabled={idx === model.pages.length - 1}
          onClick={() => move(1)}
        >
          ↓ Move
        </button>
        <button onClick={() => patch({ angle: (row.angle + 90) % 360 })}>
          Rotate 90°
        </button>
        <button
          disabled={model.pages.length === 1}
          onClick={() => pages(model.pages.filter((_, i) => i !== idx))}
        >
          Delete page
        </button>
        <button
          onClick={() =>
            pages(
              [
                ...model.pages.slice(0, idx + 1),
                { src: -1, angle: 0, crop: 0, objects: [] },
                ...model.pages.slice(idx + 1),
              ],
              idx + 1,
            )
          }
        >
          Insert blank
        </button>
        <button onClick={append}>Merge PDF…</button>
        <input
          placeholder="1-3, 5"
          aria-label="Extract page range"
          value={range}
          onChange={(e) => setRange(e.target.value)}
        />
        <button onClick={extract}>Keep only these pages</button>
      </div>
      <div>
        <h3>Page {idx + 1}</h3>
        <label>
          Crop margin (points on all sides)
          <input
            type="number"
            min="0"
            value={row.crop}
            onChange={(e) => patch({ crop: Math.max(0, +e.target.value) })}
          />
        </label>
        <p>Cropping hides content. It does not remove sensitive information.</p>
        {row.src === 0 && <Ink doc={doc} row={row} patch={patch} />}
        <h3>Place an object</h3>
        <form onSubmit={object}>
          <select value={kind} onChange={(e) => pick(e.target.value)}>
            {["Text", "Image", "Rectangle", "Circle", "Arrow"].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          {kind === "Text" && (
            <input name="text" required placeholder="New text" />
          )}
          <div className="coords">
            {["x", "y", "size"].map((k) => (
              <label key={k}>
                {k}
                <input
                  required
                  type="number"
                  name={k}
                  min={k === "size" ? 1 : 0}
                  defaultValue={k === "size" ? 18 : 48}
                />
              </label>
            ))}
          </div>
          <p>
            Use points from the unrotated bottom left. Size is font size or
            width. Images are reduced to 480 × 720 maximum.
          </p>
          <button className="saveMark">Add {kind.toLowerCase()}</button>
        </form>
        {row.objects.map((o, i) => (
          <div key={i}>
            {o.kind} {o.text}
            <div className="coords">
              {(o.kind === "Ink" ? ["size"] : ["x", "y", "size"]).map((k) => (
                <label key={k}>
                  {k}
                  <input
                    type="number"
                    value={o[k]}
                    onChange={(e) =>
                      patch({
                        objects: row.objects.map((other, j) =>
                          i === j ? { ...o, [k]: +e.target.value } : other,
                        ),
                      })
                    }
                  />
                </label>
              ))}
            </div>
            <button
              onClick={() =>
                patch({ objects: row.objects.filter((_, j) => i !== j) })
              }
            >
              Remove
            </button>
          </div>
        ))}
      </div>
      <div>
        <h3>Document details</h3>
        {["title", "author"].map((k) => (
          <label key={k}>
            {k}
            <input
              value={model[k]}
              onChange={(e) => change({ ...model, [k]: e.target.value })}
            />
          </label>
        ))}
        <label>
          <input
            type="checkbox"
            checked={model.annotations}
            onChange={(e) =>
              change({ ...model, annotations: e.target.checked })
            }
          />{" "}
          Include saved notes and highlights
        </label>
        {model.fields.length > 0 && <h3>Form fields</h3>}
        {model.fields.map((f, i) => {
          function update(value) {
            change({
              ...model,
              fields: model.fields.map((other, j) =>
                i === j ? { ...f, value } : other,
              ),
            });
          }
          return (
            <label key={f.name}>
              {f.name}
              {f.kind === "choice" ? (
                <select
                  value={f.value}
                  onChange={(e) => update(e.target.value)}
                >
                  {f.options.map((opt) => (
                    <option key={opt}>{opt}</option>
                  ))}
                </select>
              ) : f.kind === "check" ? (
                <input
                  type="checkbox"
                  checked={f.value}
                  onChange={(e) => update(e.target.checked)}
                />
              ) : (
                <input
                  value={f.value}
                  onChange={(e) => update(e.target.value)}
                />
              )}
            </label>
          );
        })}
        <p>
          Save As creates a new PDF. Page restructuring drops outlines and page
          labels and can invalidate links. Signed documents and existing text
          editing are unsupported.
        </p>
      </div>
    </div>
  );
}
function EpubTools({ model, change }) {
  const files = Object.keys(model);
  const [name, choose] = useState(
    files.find((k) => /\.x?html?$/i.test(k)) || files[0],
  );
  const [find, query] = useState(""),
    [sub, replace] = useState("");
  useEffect(() => {
    if (!(name in model)) choose(files[0]);
  }, [name, model]);
  const src = model[name] || "";
  const update = (value) => change({ ...model, [name]: value });
  const css = name?.toLowerCase().endsWith(".css");
  const parsed = css
    ? null
    : new DOMParser().parseFromString(src, "application/xml");
  const invalid = parsed?.querySelector("parsererror");
  const safe = DOMPurify.sanitize(src, {
    ALLOWED_TAGS: [
      "p",
      "br",
      "div",
      "h1",
      "h2",
      "h3",
      "h4",
      "h5",
      "h6",
      "span",
      "em",
      "strong",
      "b",
      "i",
      "blockquote",
      "pre",
      "li",
      "ol",
      "ul",
      "table",
      "td",
      "tr",
      "th",
      "hr",
      "sup",
      "sub",
    ],
    ALLOWED_ATTR: [],
  });
  return (
    <div className="epubTools">
      <div>
        <Spine model={model} change={change} choose={choose} />
        {parsed && !invalid && <Paragraphs doc={parsed} update={update} />}
        <label>
          Package resource
          <select value={name} onChange={(e) => choose(e.target.value)}>
            {files.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        <div className="coords">
          <input
            aria-label="Find literal text"
            value={find}
            onChange={(e) => query(e.target.value)}
            placeholder="Find"
          />
          <input
            aria-label="Replace with"
            value={sub}
            onChange={(e) => replace(e.target.value)}
            placeholder="Replace with"
          />
          <button
            disabled={!find}
            onClick={() => update(src.split(find).join(sub))}
          >
            Replace all
          </button>
        </div>
        <textarea
          spellCheck={false}
          aria-label="Resource source"
          value={src}
          onChange={(e) => update(e.target.value)}
        />
      </div>
      <div>
        <h3>{css ? "Stylesheet" : invalid ? "XML error" : "Text preview"}</h3>
        <p>
          Edit XHTML chapters, CSS, navigation files or OPF metadata. Preview
          omits publisher styling, scripts and images. Keep all resource names
          and references intact.
        </p>
        {css ? (
          <pre>{src}</pre>
        ) : invalid ? (
          <p>{invalid.textContent}</p>
        ) : (
          <div
            className="liveText"
            dangerouslySetInnerHTML={{ __html: safe }}
          />
        )}
      </div>
    </div>
  );
}
export default function Editor({ v, notes, close, doc }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const sources = useRef<Uint8Array[]>([]);
  const [history, record] = useState<any[]>([]);
  const [cursor, seek] = useState(0);
  const model = history[cursor];
  const [busy, wait] = useState(true);
  const [message, fail] = useState("");
  const [saved, stamp] = useState<any>();
  const [discard, ask] = useState(false);
  const [preview, render] = useState<string>("");
  const dirty = model && saved !== model;
  useEffect(() => {
    dialog.current!.showModal();
    async function open() {
      if (v.pdf) {
        const data = new Uint8Array(
          await invoke<ArrayBuffer>("read_book", { id: v.id }),
        );
        sources.current = [data];
        return { ...(await openPdf(data)), annotations: true };
      }
      return invoke("epub_sources", { id: v.id });
    }
    open()
      .then((initial) => {
        record([initial]);
        stamp(initial);
      })
      .catch((e) => fail(String(e)))
      .finally(() => wait(false));
  }, []);
  function change(next) {
    fail("");
    render("");
    const rows = [...history.slice(0, cursor + 1), next].slice(-50);
    record(rows);
    seek(rows.length - 1);
  }
  function leave() {
    if (busy) return;
    if (dirty && !discard) {
      ask(true);
      return;
    }
    close();
  }
  async function save(check = false) {
    wait(true);
    fail("Checking document…");
    try {
      let ok;
      if (v.pdf) {
        const bytes = await createPdf(
          sources.current,
          model,
          model.annotations ? notes : [],
        );
        const pdf = await import("pdfjs-dist");
        await verifyPdf(pdf, bytes, model.pages.length);
        if (check) {
          const task = pdf.getDocument({
            data: bytes,
            ...pdfOptions(),
            isEvalSupported: false,
            useWasm: false,
          });
          try {
            const doc = await task.promise;
            const output = [];
            for (let i = 1; i <= Math.min(20, doc.numPages); i++) {
              const p = await doc.getPage(i);
              const unit = p.getViewport({ scale: 1 });
              const viewport = p.getViewport({
                scale: 650 / Math.max(unit.width, unit.height),
              });
              const canvas = document.createElement("canvas");
              canvas.width = viewport.width;
              canvas.height = viewport.height;
              await p.render({
                canvas,
                canvasContext: canvas.getContext("2d"),
                viewport,
              }).promise;
              output.push(canvas.toDataURL("image/jpeg", 0.85));
            }
            render(output.join("|"));
            fail("Preview of first " + output.length + " pages");
            return;
          } finally {
            await task.destroy();
          }
        }
        ok = await invoke("save_copy", bytes);
      } else {
        ok = await invoke("epub_copy", { id: v.id, changes: model });
      }
      if (ok) stamp(model);
      fail(ok ? "Copy saved. The original is unchanged." : "Save cancelled.");
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <dialog
      className="documentEditor"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
    >
      <div className="editorTop">
        <strong>
          {v.pdf ? "PDF" : "EPUB"} editor {dirty ? "· unsaved" : ""}
        </strong>
        <button
          disabled={busy || cursor === 0}
          onClick={() => {
            seek(cursor - 1);
            render("");
          }}
        >
          Undo
        </button>
        <button
          disabled={busy || cursor >= history.length - 1}
          onClick={() => {
            seek(cursor + 1);
            render("");
          }}
        >
          Redo
        </button>
        {v.pdf && (
          <button
            disabled={!model || busy}
            onClick={() => (preview ? render("") : save(true))}
          >
            {preview ? "Edit" : "Preview"}
          </button>
        )}
        <button
          disabled={busy || !model}
          className="saveMark"
          onClick={() => save()}
        >
          Save As…
        </button>
        <button onClick={leave} disabled={busy}>
          {discard ? "Discard changes" : "Close"}
        </button>
        {discard && <button onClick={() => ask(false)}>Keep editing</button>}
      </div>
      {message && <p role="status">{message}</p>}
      <fieldset disabled={busy}>
        {preview ? (
          <div className="pagePreviews">
            {preview.split("|").map((src, i) => (
              <img key={i} src={src} alt={"Page " + (i + 1)} />
            ))}
          </div>
        ) : (
          model &&
          (v.pdf ? (
            <PdfTools
              doc={doc}
              model={model}
              sources={sources}
              change={change}
              fail={fail}
              wait={wait}
            />
          ) : (
            <EpubTools model={model} change={change} />
          ))
        )}
      </fieldset>
    </dialog>
  );
}
