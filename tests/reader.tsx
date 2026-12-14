import Manager from "../Manager";
function fixture() {
  const stream =
    "1 0 0 rg 0 0 300 200 re f BT /F1 18 Tf 20 110 Td (Winter snow) Tj ET\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> /Contents 4 0 R >>",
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

import React from "react";
import { createRoot } from "react-dom/client";
import Reader from "../Reader";
import "../style.css";
import { defaults } from "../reading";
const pdf = location.search === "?pdf";
const chapters = ["Winter", "Spring"].map((title) => ({
  title,
  blocks: [
    { level: 1, text: title },
    ...Array.from({ length: 55 }, (_, i) => ({
      level: i === 30 ? 2 : 0,
      text: title + " line " + i,
    })),
  ],
}));
const state = { page: 0, fraction: 0, marks: [] };
window.__TAURI_INTERNALS__ = {
  invoke: async (cmd, { action: a }) => {
    if (cmd === "manage")
      return {
        roots: [],
        books: [
          {
            id: "fixture",
            title: "Sample",
            available: true,
            path: "sample.epub",
            hidden: false,
          },
        ],
      };
    if (a?.kind === "search")
      return [
        { id: "fixture", page: 1, text: "Spring passage", source: "Text" },
      ];
    if (location.search === "?rich") {
      if (cmd === "read_book")
        return new TextEncoder().encode(JSON.stringify(window.fixture.chapters))
          .buffer;
      if (cmd === "pictures") return { "OPS/art.png": window.fixture.art };
    }
    if (cmd === "read_book")
      return pdf
        ? fixture().buffer
        : new TextEncoder().encode(JSON.stringify(chapters)).buffer;
    if (cmd === "epub_sources")
      return { "OPS/one.xhtml": "<html><body><h1>Winter</h1></body></html>" };
    if (cmd === "epub_copy" || cmd === "save_copy") return true;
    if (a.kind === "note") return a.data ? [a.data] : [];
    if (a.kind === "open") return state;
    if (a.kind === "mark") {
      state.marks = a.label ? [a] : [];
      return state.marks;
    }
    if (a.kind === "progress") Object.assign(state, a);
  },
};
function Demo() {
  const [entry, open] = React.useState(null);

  const [prefs, set] = React.useState(defaults);
  return (
    <main>
      {location.search === "?search" && entry === null ? (
        <Manager close={(rows, id, index) => open(index)} />
      ) : (
        <Reader
          entryPage={entry ?? undefined}
          displayTitle="Sample"
          volume={{ id: "fixture", pdf, position: 0 }}
          prefs={prefs}
          preference={(k, v) => set({ ...prefs, [k]: v })}
          exit={() => {}}
          toggle={() => {}}
        />
      )}
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Demo />);
