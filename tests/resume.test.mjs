/**
 * resume.test.mjs: checks web/js/resume.js, which decides whether an unfinished quiz can be
 * continued. Run with: npm test
 */
import test from "node:test";
import assert from "node:assert/strict";
import { snapshot, readUnfinished, fitsLibrary } from "../web/js/resume.js";

const lib = { id: "l1", name: "Caps", headers: ["Country", "Capital"], rows: [["France", "Paris"], ["Spain", "Madrid"], ["Italy", "Rome"]] };
const opts = { qCol: 0, aCol: 1, filters: [{ col: 0, values: ["France", "Spain"] }], showCols: [0, 1] };
const answers = [{ rowIdx: 1, picked: "Madrid", ok: true }];
const saved = () => snapshot(lib, opts, [1, 0], "quiz", answers);
const read = (change = {}) => readUnfinished(JSON.stringify({ ...saved(), ...change }));

test("an unfinished quiz reads back as it was saved and fits its library", () => {
  const s = read();
  assert.deepEqual([s.libraryId, s.kind, s.opts, s.ids, s.answers], ["l1", "quiz", opts, [1, 0], answers]);
  assert.ok(fitsLibrary(s, lib));
});

test("nothing is offered for missing, broken or wrongly typed data", () => {
  for (const text of [null, "", "not json", "null", "[]", "{}"]) assert.equal(readUnfinished(text), null, String(text));
  const bad = [
    { libraryId: 5 }, { kind: "exam" }, { ids: [] }, { ids: ["1"] }, { ids: [-1] }, { opts: null },
    { opts: { ...opts, qCol: "0" } }, { opts: { ...opts, filters: [{ col: 0 }] } }, { opts: { ...opts, showCols: "all" } },
    { answers: [{ rowIdx: 0, picked: "Paris", ok: true }] }, // not the first card asked
    { answers: [{ rowIdx: 1, picked: 3, ok: true }] }, { answers: [{ rowIdx: 1, picked: "x", ok: "yes" }] },
  ];
  for (const change of bad) assert.equal(read(change), null, JSON.stringify(change));
});

test("a library that was deleted or whose cards changed does not fit", () => {
  const s = read();
  assert.ok(!fitsLibrary(s, undefined));
  assert.ok(!fitsLibrary(s, { ...lib, rows: [["Peru", "Lima"], ...lib.rows] }), "rows moved");
  assert.ok(!fitsLibrary(s, { ...lib, headers: ["Country", "City"] }), "column renamed");
  assert.ok(!fitsLibrary(s, { ...lib, rows: lib.rows.slice(0, 1) }), "rows gone");
  assert.ok(!fitsLibrary(read({ opts: { ...opts, showCols: [0, 7] } }), lib), "column gone");
});
