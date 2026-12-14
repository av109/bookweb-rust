import test from "node:test";
import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { pdfPreview, fit } from "./pdfPreview.mjs";
function fixture() {
  const stream = "1 0 0 rg 0 0 300 200 re f\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << >> /Contents 4 0 R >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream",
    "<< /Title (A red page) /Author (A. Writer) >>",
  ];
  let pdf = "%PDF-1.4\n";
  let xref = "xref\n0 6\n0000000000 65535 f \n";
  objects.forEach((obj, i) => {
    xref += String(pdf.length).padStart(10, "0") + " 00000 n \n";
    pdf += i + 1 + " 0 obj\n" + obj + "\nendobj\n";
  });
  return new TextEncoder().encode(
    pdf +
      xref +
      "trailer\n<< /Size 6 /Root 1 0 R /Info 5 0 R >>\nstartxref\n" +
      pdf.length +
      "\n%%EOF\n",
  );
}
test("PDF title, author and first-page pixels", async () => {
  const task = getDocument({ data: fixture(), useWasm: false });
  try {
    const result = await pdfPreview(await task.promise, createCanvas);
    assert.equal(result.title, "A red page");
    assert.equal(result.author, "A. Writer");
    const img = await loadImage(result.cover);
    assert.equal(img.width, 480);
    assert.equal(img.height, 320);
    const ctx = createCanvas(1, 1).getContext("2d");
    ctx.drawImage(img, 0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    assert.ok(r > 240 && g < 15 && b < 15);
  } finally {
    await task.destroy();
  }
});
test("tall art stays inside the cover", () => {
  assert.deepEqual(fit(100, 500, 480, 720), {
    width: 144,
    height: 720,
    scale: 1.44,
  });
});
