export function fit(width, height, maxW, maxH) {
  const scale = Math.min(maxW / width, maxH / height);
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  };
}
export async function pdfPreview(doc, createCanvas) {
  const { info, metadata } = await doc.getMetadata().catch(() => ({}));
  const clean = (value) =>
    typeof value === "string"
      ? value.replace(/\s+/g, " ").trim().slice(0, 512)
      : "";
  const result = {
    title: clean(info?.Title) || clean(metadata?.get("dc:title")),
    author:
      clean(info?.Author) ||
      clean([metadata?.get("dc:creator")].flat().join(", ")),
    cover: "",
  };
  try {
    const page = await doc.getPage(1);
    const unit = page.getViewport({ scale: 1 });
    const { width, height, scale } = fit(unit.width, unit.height, 480, 720);
    const canvas = createCanvas(width, height);
    await page.render({
      canvas,
      canvasContext: canvas.getContext("2d"),
      viewport: page.getViewport({ scale }),
    }).promise;
    result.cover = canvas.toDataURL("image/jpeg", 0.86);
    page.cleanup();
  } catch {
    /* Metadata is useful even if the first page cannot render. */
  }
  return result;
}
