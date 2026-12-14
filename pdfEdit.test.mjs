import test from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { openPdf, createPdf, verifyPdf } from "./pdfEdit.mjs";
test("save a new PDF, inspect standard highlights, merged pages, rotation and text with PDF.js", async () => {
  const src = await PDFDocument.create();
  src.addPage([320, 520]);
  src.addPage([420, 520]);
  const input = await src.save();
  const model = await openPdf(input);
  model.title = "Edited";
  model.pages.reverse();
  model.pages[1].angle = 90;
  model.pages[1].objects.push({
    kind: "Text",
    text: "Folio",
    x: 25,
    y: 88,
    size: 18,
  });
  model.pages.push({ ...model.pages[0], src: 1 });
  const bytes = await createPdf([input, input], model, [
    {
      key: "a",
      page: 0,
      note: "Test",
      style: "yellow",
      quads: [[25, 106, 70, 106, 25, 88, 70, 88]],
    },
  ]);
  await verifyPdf(pdfjs, bytes, 3);
  const task = pdfjs.getDocument({ data: bytes, useWasm: false });
  try {
    const doc = await task.promise;
    assert.equal((await doc.getMetadata()).info.Title, "Edited");
    assert.equal((await doc.getPage(1)).view[2], 420);
    const page = await doc.getPage(2);
    assert.equal(page.rotate, 90);
    assert.equal((await page.getAnnotations())[0].subtype, "Highlight");
    assert.match((await page.getTextContent()).items[0].str, /Folio/);
    assert.equal((await openPdf(input)).pages.length, 2);
  } finally {
    await task.destroy();
  }
});
