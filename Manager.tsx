import { TextSearch } from "./TextSearch";
import { reading } from "./reading";
import { usePreview } from "./preview";
import React, { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { Volume } from "./library";
import { findBooks } from "./search.mjs";
type Catalog = { books: Volume[]; roots: string[] };
export default function Manager({
  close,
}: {
  close: (rows?: Volume[], id?: string, entry?: number) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, set] = useState<Catalog>();
  const [view, setView] = useState("All");
  const [collection, setCollection] = useState("");
  const [notice, tell] = useState("");
  async function archive(restore: boolean) {
    wait(true);
    fail("");
    tell("");
    try {
      const ok = await invoke("archive", { restore });
      if (ok && restore) {
        location.reload();
        return;
      }
      if (ok) tell("Library backup saved.");
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  const [query, search] = useState("");
  const [tab, select] = useState("Books");
  const [edit, editing] = useState<Volume>();
  const [source, confirmSource] = useState("");
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [limit, more] = useState(60);
  const [cover, setCover] = useState<string | null>(null);
  const preview = usePreview(
    edit && cover === "" ? { ...edit, cover_revision: "" } : edit,
  );
  const art = cover || preview?.image?.src;
  async function fileAction(command: "choose_cover" | "reveal", id: string) {
    wait(true);
    fail("");
    try {
      const result = await invoke<string | null>(
        command,
        command === "reveal" ? { id } : {},
      );
      if (command === "choose_cover" && result) setCover(result);
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  async function run(action: any) {
    wait(true);
    fail("");
    try {
      const result = await invoke<Catalog>("manage", { action });
      set(result);
      editing(undefined);
      confirmSource("");
    } catch (e) {
      fail(String(e));
    } finally {
      wait(false);
    }
  }
  useEffect(() => {
    dialog.current!.showModal();
    run({ kind: "list" });
  }, []);
  function leave(id?: string, entry?: number) {
    if (busy) return;
    if (edit || source) {
      editing(undefined);
      confirmSource("");
      return;
    }
    dialog.current?.close();
    close(
      data?.books.filter((v) => !v.hidden),
      id,
      entry,
    );
  }
  const results = findBooks(data?.books ?? [], query, tab === "Hidden").filter(
    (v) =>
      tab !== "Books" ||
      ((!collection || v.collection === collection) &&
        (view === "All" ||
          (view === "Recent" && v.opened) ||
          (view === "Favorites" && v.favorite) ||
          (view === "Finished" && v.finished) ||
          (view === "Reading" && v.opened && !v.finished))),
  );
  if (view === "Recent") results.sort((a, b) => b.opened - a.opened);
  const collections = Array.from(
    new Set(data?.books.map((v) => v.collection).filter(Boolean) || []),
  );
  return (
    <dialog
      className="manager"
      aria-label="Manage library"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
    >
      <div className="heading">
        <h2>{edit ? "Edit book" : source ? "Remove source?" : "Library"}</h2>
        <button aria-label="Close" disabled={busy} onClick={() => leave()}>
          ×
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {edit ? (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const values = new FormData(e.currentTarget);
              run({
                kind: "edit",
                id: edit.id,
                cover,
                title: values.get("title"),
                author: values.get("author"),
                organization: {
                  collection: values.get("collection"),
                  tags: values.get("tags"),
                  favorite: values.has("favorite"),
                  finished: values.has("finished"),
                },
              });
            }}
          >
            <p>
              Leave a field blank to use the original details. Changes stay in
              Folio.
            </p>
            <div className="coverEdit">
              {art ? (
                <img alt="Book cover" src={art} />
              ) : (
                <div className="cloth">
                  {edit.custom_title || edit.embedded_title || edit.title}
                </div>
              )}
              <div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => fileAction("choose_cover", edit.id)}
                >
                  Choose cover…
                </button>
                {(cover || (edit.cover_revision && cover !== "")) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setCover("")}
                  >
                    Use original
                  </button>
                )}
                <small>JPEG, PNG or WebP · Up to 16 MiB</small>
              </div>
            </div>
            <label>
              Title
              <input
                autoFocus
                name="title"
                maxLength={512}
                defaultValue={edit.custom_title}
                placeholder={edit.embedded_title || edit.title}
              />
            </label>
            <label>
              Author
              <input
                name="author"
                maxLength={512}
                defaultValue={edit.custom_author}
                placeholder={edit.embedded_author || "Unknown author"}
              />
            </label>
            <div className="organize">
              <h3>Organize</h3>
              <label>
                Collection
                <input
                  name="collection"
                  list="shelves"
                  maxLength={120}
                  defaultValue={edit.collection}
                />
              </label>
              <datalist id="shelves">
                {collections.map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </datalist>
              <label>
                Tags
                <input
                  name="tags"
                  defaultValue={edit.tags}
                  maxLength={450}
                  placeholder="History, travel"
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  defaultChecked={edit.favorite}
                  name="favorite"
                />{" "}
                Favorite
              </label>
              <label>
                <input
                  type="checkbox"
                  defaultChecked={edit.finished}
                  name="finished"
                />{" "}
                Finished
              </label>
              <button type="submit" className="primary" disabled={busy}>
                Save changes
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  try {
                    await reading({ kind: "unread", id: edit.id });
                    await run({ kind: "list" });
                  } catch (e) {
                    fail(String(e));
                  }
                }}
              >
                Mark unread
              </button>
              <button type="button" disabled={busy} onClick={() => leave()}>
                Cancel
              </button>
            </div>
          </form>
        </>
      ) : source ? (
        <div>
          <strong>{source}</strong>
          <p>
            Folio will stop watching this source. Books also in another source
            stay on the shelf. Your files, edits and reading progress are
            preserved.
          </p>
          <button disabled={busy} onClick={() => leave()}>
            Cancel
          </button>
          <button
            disabled={busy}
            className="primary"
            onClick={() => run({ kind: "detach", path: source })}
          >
            Remove source
          </button>
        </div>
      ) : (
        <>
          <nav>
            {["Books", "Text", "Hidden", "Sources", "Backup"].map((t) => (
              <button
                key={t}
                aria-pressed={tab === t}
                onClick={() => {
                  select(t);
                  more(60);
                  search("");
                }}
              >
                {t}
              </button>
            ))}
          </nav>
          {tab === "Text" ? (
            <TextSearch books={data?.books || []} open={leave} />
          ) : tab === "Backup" ? (
            <div>
              <p>
                Save library sources, reading history, notes, collections and
                covers in a private .folio file. Original books stay where they
                are. Keep the backup somewhere secure.
              </p>
              <button
                className="primary"
                disabled={busy}
                onClick={() => archive(false)}
              >
                Back up library…
              </button>
              <button disabled={busy} onClick={() => archive(true)}>
                Restore backup…
              </button>
              <p>
                Restoring replaces the current library after confirmation. Folio
                saves a recovery copy in its local data folder first. Only open
                your own trusted backups.
              </p>
              <p>{notice}</p>
            </div>
          ) : tab === "Sources" ? (
            <div className="entries">
              {data?.roots.map((path) => (
                <div className="entry" key={path}>
                  <div>{path}</div>
                  <button disabled={busy} onClick={() => confirmSource(path)}>
                    Remove
                  </button>
                </div>
              ))}
              {!data?.roots.length && !busy && (
                <p>No folders or individual files added.</p>
              )}
            </div>
          ) : (
            <>
              <input
                autoFocus
                type="search"
                aria-label="Search library"
                placeholder="Search title, author, filename, collection or tags"
                value={query}
                onChange={(e) => {
                  search(e.target.value);
                  more(60);
                }}
              />
              {tab === "Books" && (
                <div className="filters">
                  <select
                    aria-label="Reading status"
                    value={view}
                    onChange={(e) => setView(e.target.value)}
                  >
                    {["All", "Recent", "Reading", "Favorites", "Finished"].map(
                      (t) => (
                        <option key={t}>{t}</option>
                      ),
                    )}
                  </select>
                  <select
                    aria-label="Collection"
                    value={collection}
                    onChange={(e) => setCollection(e.target.value)}
                  >
                    <option value="">All collections</option>
                    {collections.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                </div>
              )}
              <div className="entries" key={tab + query}>
                {!busy && !results.length && (
                  <p>
                    {query
                      ? "No matches."
                      : tab === "Hidden"
                        ? "No hidden books."
                        : "Your shelf is empty."}
                  </p>
                )}
                {results.slice(0, limit).map((v) => (
                  <div className="entry" key={v.id}>
                    <div title={v.path}>
                      <strong>
                        {v.custom_title || v.embedded_title || v.title}
                      </strong>
                      <small>
                        {[
                          v.custom_author || v.embedded_author,
                          v.favorite && "★",
                          v.collection,
                          v.finished && "Finished",
                          v.seconds > 0 && Math.ceil(v.seconds / 60) + " min",
                          v.pdf ? "PDF" : "EPUB",
                          !v.available && "Unavailable",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </div>
                    {v.hidden ? (
                      <button
                        disabled={busy}
                        onClick={() => run({ kind: "restore", id: v.id })}
                      >
                        Restore
                      </button>
                    ) : (
                      <>
                        <button
                          disabled={busy}
                          onClick={() => {
                            fail("");
                            setCover(null);
                            editing(v);
                          }}
                        >
                          Edit
                        </button>
                        {v.available ? (
                          <button
                            disabled={busy}
                            onClick={() => fileAction("reveal", v.id)}
                          >
                            Show in Explorer
                          </button>
                        ) : (
                          <button
                            disabled={busy}
                            onClick={() => run({ kind: "locate", id: v.id })}
                          >
                            Locate file…
                          </button>
                        )}
                        <button disabled={busy} onClick={() => leave(v.id)}>
                          Show on shelf →
                        </button>
                      </>
                    )}
                  </div>
                ))}
                {results.length > limit && (
                  <button onClick={() => more(limit + 60)}>
                    Show more ({results.length - limit})
                  </button>
                )}
              </div>
            </>
          )}
          {busy && <p>Updating library…</p>}
        </>
      )}
    </dialog>
  );
}
