import { pdfOptions } from "./pdfOptions.mjs";
import {
  PDFDocument,
  PDFName,
  PDFHexString,
  PDFTextField,
  PDFCheckBox,
  PDFDropdown,
  degrees,
  rgb,
} from "pdf-lib";
export async function openPdf(data) {
  const pdf = await PDFDocument.load(data, { updateMetadata: false });
  if (pdf.isEncrypted) throw Error("Encrypted PDF editing is unavailable");
  const fields = pdf
    .getForm()
    .getFields()
    .flatMap((f) => {
      const name = f.getName();
      if (f.isReadOnly()) return [];
      if (f instanceof PDFTextField && !f.isPassword())
        return [{ name, value: f.getText() || "", kind: "text" }];
      if (f instanceof PDFCheckBox)
        return [{ name, value: f.isChecked(), kind: "check" }];
      if (f instanceof PDFDropdown)
        return [
          {
            name,
            value: f.getSelected()[0],
            kind: "choice",
            options: f.getOptions(),
          },
        ];
      return [];
    });
  return {
    title: pdf.getTitle() || "",
    author: pdf.getAuthor() || "",
    fields,
    pages: pdf
      .getPages()
      .map((p, index) => ({ index, src: 0, angle: 0, crop: 0, objects: [] })),
  };
}
function annotate(pdf, page, n) {
  const quads = n.quads?.flat() || [];
  const points = quads.length > 0;
  const subtype = points
    ? { underline: "Underline", strike: "StrikeOut" }[n.style] || "Highlight"
    : "Text";
  const xs = quads.filter((_, i) => i % 2 === 0),
    ys = quads.filter((_, i) => i % 2 === 1);
  const rect = points
    ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
    : [14, page.getHeight() - 42, 34, page.getHeight() - 22];
  const props = {
    Type: "Annot",
    Subtype: subtype,
    Rect: rect,
    F: 4,
    C: { mint: [0.3, 0.85, 0.68], rose: [1, 0.55, 0.66] }[n.style] || [
      1, 0.84, 0.22,
    ],
    Contents: PDFHexString.fromText(n.note || n.quote || ""),
    NM: PDFHexString.fromText(n.key),
  };
  if (points) props.QuadPoints = quads;
  page.node.addAnnot(pdf.context.register(pdf.context.obj(props)));
}
export async function createPdf(sources, model, notes) {
  if (!model.pages.length) throw Error("Keep at least one page.");
  const docs = await Promise.all(
    sources.map((data) => PDFDocument.load(data, { updateMetadata: false })),
  );
  const pdf = docs[0];
  const original = pdf.getPages().slice();
  const form = pdf.getForm();
  for (const field of model.fields) {
    const f = form.getField(field.name);
    if (field.kind === "text" && field.value !== (f.getText() || ""))
      f.setText(field.value);
    if (field.kind === "check" && field.value !== f.isChecked())
      field.value ? f.check() : f.uncheck();
    if (
      field.kind === "choice" &&
      field.value &&
      field.value !== f.getSelected()[0]
    )
      f.select(field.value);
  }
  if (model.title !== pdf.getTitle()) pdf.setTitle(model.title);
  if (model.author !== pdf.getAuthor()) pdf.setAuthor(model.author);
  const reorganized =
    model.pages.length !== original.length ||
    model.pages.some((row, i) => row.src !== 0 || row.index !== i);
  if (reorganized) {
    if (form.getFields().length)
      throw Error(
        "Page restructuring is unavailable for forms. Use rotation or edit the fields.",
      );
    pdf.catalog.delete(PDFName.of("Outlines"));
    pdf.catalog.delete(PDFName.of("PageLabels"));
    for (let i = original.length - 1; i >= 0; i--) pdf.removePage(i);
  }
  for (const row of model.pages) {
    let p;
    if (row.src === -1) p = pdf.addPage([595, 842]);
    else if (row.src === 0) {
      p = original[row.index];
      if (reorganized) pdf.addPage(p);
    } else {
      const [copy] = await pdf.copyPages(docs[row.src], [row.index]);
      p = pdf.addPage(copy);
    }
    if (row.angle)
      p.setRotation(degrees((p.getRotation().angle + row.angle) % 360));
    if (row.crop) {
      const b = p.getCropBox(),
        m = row.crop;
      if (Math.min(b.width, b.height) <= m * 2)
        throw Error("Crop exceeds page size");
      p.setCropBox(b.x + m, b.y + m, b.width - m * 2, b.height - m * 2);
    }
    for (const obj of row.objects) {
      const { x, y, size } = obj;
      if (![x, y, size].every(Number.isFinite) || size <= 0)
        throw Error("Check drawing dimensions");
      const color = rgb(0.1, 0.26, 0.46);
      if (obj.kind === "Ink") {
        for (let i = 1; i < obj.points.length; i++) {
          const [a, b] = obj.points[i - 1],
            [c, d] = obj.points[i];
          p.drawLine({
            start: { x: a, y: b },
            end: { x: c, y: d },
            thickness: size,
            color,
          });
        }
      }
      if (obj.kind === "Text") p.drawText(obj.text, { x, y, size, color });
      if (obj.kind === "Rectangle")
        p.drawRectangle({
          x,
          y,
          width: size,
          height: size * 0.65,
          borderWidth: 2,
          borderColor: color,
        });
      if (obj.kind === "Circle")
        p.drawCircle({
          x,
          y,
          size: size / 2,
          borderWidth: 2,
          borderColor: color,
        });
      if (obj.kind === "Arrow") {
        for (const [a, b, c, d] of [
          [0, 0, size, 0],
          [size - 8, 5, size, 0],
          [size - 8, -5, size, 0],
        ])
          p.drawLine({
            start: { x: x + a, y: y + b },
            end: { x: x + c, y: y + d },
            thickness: 2,
            color,
          });
      }
      if (obj.kind === "Image") {
        const img = await pdf.embedJpg(obj.data);
        p.drawImage(img, {
          x,
          y,
          width: size,
          height: (size * img.height) / img.width,
        });
      }
    }
    if (row.src === 0)
      for (const n of notes.filter((n) => n.page === row.index))
        annotate(pdf, p, n);
  }
  return pdf.save({ useObjectStreams: false });
}
export async function verifyPdf(pdfjs, bytes, count) {
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    ...pdfOptions(),
    isEvalSupported: false,
    useWasm: false,
  });
  try {
    const doc = await task.promise;
    if (doc.numPages !== count) throw Error("Page count verification failed.");
    for (let i = 1; i <= count; i++) {
      const page = await doc.getPage(i);
      await page.getOperatorList();
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
}
