export function sections(chapters) {
  return chapters.flatMap((c, page) => {
    const rows = [{ title: c.title, page, level: 0 }];
    c.blocks.forEach((b, block) => {
      if (b.level && (block !== 0 || b.text !== c.title))
        rows.push({
          page,
          block,
          title: b.text.slice(0, 180),
          level: Math.min(4, b.level),
        });
    });
    return rows;
  });
}
export function outline(items) {
  const out = [];
  const stack = [...(items || [])]
    .reverse()
    .map((item) => ({ item, level: 0 }));
  while (stack.length && out.length < 10000) {
    const { item, level } = stack.pop();
    if (item.dest)
      out.push({
        title: item.title || "Untitled",
        dest: item.dest,
        level: Math.min(level, 4),
      });
    for (let i = (item.items?.length || 0) - 1; i >= 0; i--)
      stack.push({ item: item.items[i], level: level + 1 });
  }
  return out;
}
export async function destination(doc, dest) {
  const a = typeof dest === "string" ? await doc.getDestination(dest) : dest;
  if (!Array.isArray(a) || a[0] == null) throw Error("Unavailable destination");
  const page = Number.isInteger(a[0]) ? a[0] : await doc.getPageIndex(a[0]);
  if (!Number.isInteger(page) || page < 0 || page >= doc.numPages)
    throw Error("Invalid page");
  return page;
}
export async function findInBook(doc, pdf, query, signal, report) {
  const q = query.trim().toLowerCase();
  const hits = [];
  if (!q) return hits;
  const count = pdf ? doc.numPages : doc.length;
  for (let page = 0; page < count; page++) {
    if (signal.aborted) return [];
    let parts;
    if (pdf) {
      const p = await doc.getPage(page + 1);
      const content = await p.getTextContent();
      if (doc.ocr?.[page])
        content.items = [...content.items, { str: doc.ocr[page] }];
      parts = [
        content.items
          .map((t) => t.str || "")
          .join(" ")
          .replace(/\s+/g, " "),
      ];
    } else parts = doc[page].blocks.map((b) => b.text);
    for (const [block, text] of parts.entries()) {
      const at = text.toLowerCase().indexOf(q);
      if (at < 0) continue;
      hits.push({
        page,
        block: pdf ? undefined : block,
        title:
          (at > 45 ? "…" : "") +
          text.slice(Math.max(0, at - 45), at + q.length + 65),
      });
      if (hits.length >= 200) return hits;
    }
    if (page % 10 === 0) {
      report([...hits]);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return hits;
}
