import { invoke } from "@tauri-apps/api/core";
const allowed = new Set(
  "p div h1 h2 h3 h4 h5 h6 b strong em i u s small sub sup ol ul li table tr th td tbody thead tfoot caption blockquote pre code br hr span dl dt dd ruby rt rp figure figcaption img a".split(
    " ",
  ),
);
export function resolve(file, href) {
  if (!href || /^(?:[a-z]+:|\/|\\)/i.test(href)) return null;
  try {
    const url = new URL(href, new URL(file, "https://book.invalid/"));
    if (url.origin !== "https://book.invalid") return null;
    return {
      file: decodeURIComponent(url.pathname.slice(1)),
      fragment: decodeURIComponent(url.hash.slice(1)),
    };
  } catch {
    return null;
  }
}
export function epubContents(chapters) {
  const index = new Map(chapters.map((c, i) => [c.file, i]));
  return (chapters[0]?.nav || []).flatMap((n) => {
    const target = resolve(n.file, n.href);
    const page = target && index.get(target.file);
    return page == null ? [] : [{ ...n, page, fragment: target.fragment }];
  });
}
export async function layout(article, chapters, page, id, go) {
  const c = chapters[page];
  const stack = [article];
  const images = new Map<string, HTMLImageElement[]>();
  for (const e of c.events) {
    if (e === null) {
      stack.pop();
      continue;
    }
    const parent = stack[stack.length - 1];
    if (typeof e === "string") {
      parent.append(document.createTextNode(e));
      continue;
    }
    const [tag, anchor, href, dir, alt] = e;
    const el = document.createElement(allowed.has(tag) ? tag : "div");
    if (anchor) el.dataset.anchor = anchor;
    if (dir === "rtl" || dir === "ltr") el.dir = dir;
    const target = resolve(c.file, href);
    if (tag === "img") {
      el.alt = alt || "";
      if (target) {
        if (!images.has(target.file)) images.set(target.file, []);
        images.get(target.file).push(el);
      }
    }
    if (tag === "a" && target) {
      const index = chapters.findIndex((row) => row.file === target.file);
      if (index !== -1) {
        el.href = "#";
        el.onclick = (event) => {
          event.preventDefault();
          go({ page: index, fragment: target.fragment });
        };
      }
    }
    parent.append(el);
    stack.push(el);
  }
  if (images.size) {
    const art = await invoke<Record<string, string>>("pictures", {
      id,
      names: [...images.keys()],
    }).catch(() => ({}));
    const work = [];
    for (const [name, nodes] of images) {
      if (art[name])
        for (const el of nodes) {
          el.src = art[name];
          work.push(el.decode().catch(() => {}));
        }
    }
    await Promise.all(work);
  }
}
export function blockTarget(article, block) {
  if (typeof block === "string")
    return Array.from(article.querySelectorAll("[data-anchor]")).find(
      (el) => el.dataset.anchor === block,
    );
  if (!block) return null;
  const clean = (s) => s.replace(/\s+/g, " ").trim();
  return Array.from(
    article.querySelectorAll("p,h1,h2,h3,h4,h5,h6,li,pre,blockquote,tr"),
  ).find((el) => clean(el.textContent) === block.text);
}
