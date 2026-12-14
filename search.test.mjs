import test from "node:test";
import assert from "node:assert/strict";
import { findBooks } from "./search.mjs";
const item = {
  path: "D:\\Books\\alpha.PDF",
  custom_title: "Café",
  embedded_title: "First volume",
  embedded_author: "N. Sen",
  hidden: false,
};
test("matches words across author, original title and Unicode edits", () => {
  assert.deepEqual(findBooks([item], "sen FIRST Cafe\u0301", false), [item]);
  assert.deepEqual(findBooks([item], "alpha.pdf", false), [item]);
  assert.deepEqual(findBooks([item], "second", false), []);
});
test("search keeps hidden results separate", () => {
  const hidden = { ...item, hidden: true };
  assert.deepEqual(findBooks([item, hidden], "", false), [item]);
  assert.deepEqual(findBooks([item, hidden], "café", true), [hidden]);
});
