import { pdfOptions } from "./pdfOptions.mjs";
import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import worker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { pdfPreview, fit } from "./pdfPreview.mjs";
import type { Volume } from "./library";
type Preview = { title: string; author: string; cover: string };
type Detail = { title: string; author: string; image: HTMLImageElement | null };
function canvas(width: number, height: number) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  return c;
}
async function decode(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}
async function extract({ id, pdf }: Volume): Promise<Preview> {
  if (pdf) {
    const lib = await import("pdfjs-dist");
    lib.GlobalWorkerOptions.workerSrc = worker;
    const data = await invoke<ArrayBuffer>("read_book", { id });
    const task = lib.getDocument({
      data: new Uint8Array(data),
      ...pdfOptions(),
      isEvalSupported: false,
      useWasm: false,
    });
    try {
      return await pdfPreview(await task.promise, canvas);
    } finally {
      await task.destroy();
    }
  }
  const p = await invoke<Preview>("epub_preview", { id });
  if (p.cover) {
    const image = await decode(p.cover).catch(() => null);
    p.cover = "";
    if (image) {
      const { width, height } = fit(
        image.naturalWidth,
        image.naturalHeight,
        480,
        720,
      );
      const c = canvas(width, height),
        ctx = c.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(image, 0, 0, width, height);
      p.cover = c.toDataURL("image/jpeg", 0.86);
    }
  }
  return p;
}
async function load(v: Volume) {
  const id = v.id;
  let p = await invoke<Preview | null>("cached", { id });
  if (!p && v.available) {
    p = await extract(v).catch(() => null);
    if (p) await invoke("save_preview", { id, preview: p }).catch(() => {});
  }
  const custom = v.cover_revision
    ? await invoke<string>("custom_cover", { id }).catch(() => "")
    : "";
  const url = custom || p?.cover;
  return {
    title: p?.title || "",
    author: p?.author || "",
    image: url ? await decode(url).catch(() => null) : null,
  };
}
function previewKey(v: Volume) {
  return [v.id, v.cover_revision, v.available].join("/");
}
// Deduplicate the repeated models on a wrapping shelf. Only one source book
// is opened at a time, and unmounted requests are skipped before reading.
const pending = new Map<string, Promise<Detail | null>>();
const users = new Map<string, number>();
let tail = Promise.resolve();
function request(v: Volume) {
  const key = previewKey(v);
  let work = pending.get(key);
  if (!work) {
    work = tail.then(() => (users.has(key) ? load(v) : null)).catch(() => null);
    pending.set(key, work);
    tail = work.then(() => {
      if (!users.has(key)) pending.delete(key);
    });
  }
  return work;
}
export function usePreview(v?: Volume) {
  const [state, set] = useState<{ key: string; detail: Detail | null }>();
  useEffect(() => {
    if (!v) return;
    let live = true;
    const key = previewKey(v);
    users.set(key, (users.get(key) || 0) + 1);
    request(v).then((detail) => {
      if (live) set({ key, detail });
    });
    return () => {
      live = false;
      const remaining = users.get(key)! - 1;
      if (remaining) users.set(key, remaining);
      else {
        users.delete(key);
        pending.delete(key);
      }
    };
  }, [v?.id, v?.available, v?.cover_revision]);
  return v && state?.key === previewKey(v) ? state.detail : null;
}
