import test from "node:test";
import assert from "node:assert/strict";
import { sections, outline, destination, findInBook } from "./navigation.mjs";
const chapters = [
  {
    title: "Winter",
    blocks: [
      { level: 1, text: "Winter" },
      { level: 2, text: "Snow" },
      { level: 0, text: "A snowy day" },
    ],
  },
  { title: "Spring", blocks: [{ level: 0, text: "New leaves" }] },
];
test("EPUB contents preserve chapter and nested heading targets", () => {
  assert.deepEqual(
    sections(chapters).map((t) => [t.title, t.page, t.block]),
    [
      ["Winter", 0, undefined],
      ["Snow", 0, 1],
      ["Spring", 1, undefined],
    ],
  );
});
test("PDF named and explicit outline destinations", async () => {
  const rows = outline([
    { title: "Section", dest: "intro", items: [{ title: "Part", dest: [2] }] },
  ]);
  const doc = {
    numPages: 3,
    getDestination: async () => [{ num: 42 }],
    getPageIndex: async (ref) => (ref.num === 42 ? 1 : 0),
  };
  assert.equal(rows[1].level, 1);
  assert.equal(await destination(doc, rows[0].dest), 1);
  assert.equal(await destination(doc, rows[1].dest), 2);
  await assert.rejects(destination(doc, [3]));
});
test("Find locates EPUB blocks and split PDF text and respects cancellation", async () => {
  const controller = new AbortController();
  const find = (doc, pdf, q) =>
    findInBook(doc, pdf, q, controller.signal, () => {});
  assert.deepEqual(
    (await find(chapters, false, "SNOW")).map((h) => h.block),
    [1, 2],
  );
  const pdf = {
    numPages: 1,
    getPage: async () => ({
      getTextContent: async () => ({
        items: [{ str: "blue" }, { str: "sky" }],
      }),
    }),
  };
  assert.equal((await find(pdf, true, "blue sky"))[0].page, 0);
  controller.abort();
  assert.deepEqual(await find(chapters, false, "snow"), []);
});
