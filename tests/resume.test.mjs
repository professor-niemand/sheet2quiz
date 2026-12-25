/**
 * resume.test.mjs: checks web/js/resume.js, which decides whether an unfinished quiz can be
 * continued. Run with: npm test
 */
import test from "node:test";
import assert from "node:assert/strict";
import { snapshot, readUnfinished, rebuildDeck } from "../web/js/resume.js";

const lib = { id: "l1", name: "Caps", headers: ["Country", "Capital"], rows: [["France", "Paris"], ["Spain", "Madrid"], ["Italy", "Rome"]] };
const words = { id: "l2", name: "Words", headers: ["Word", "Meaning"], rows: [["one", "uno"], ["two", "dos"]] };
const opts = { qCol: 0, aCol: 1, filters: [{ col: 0, values: ["France", "Spain"] }], showCols: [0, 1] };
const wordOpts = { qCol: 0, aCol: 1, showCols: [0, 1] };
const deck = [{ lib, opts, rowIdx: 1 }, { lib: words, opts: wordOpts, rowIdx: 0 }, { lib, opts, rowIdx: 0 }];
const answers = [{ rowIdx: 1, picked: "Madrid", ok: true }];
const libs = [lib, words];
const saved = () => snapshot(deck, "review", answers);
const read = (change = {}) => readUnfinished(JSON.stringify({ ...saved(), ...change }));

test("an unfinished quiz from two libraries reads back and gives the same deck", () => {
  const s = read();
  assert.deepEqual([s.kind, s.answers], ["review", answers]);
  assert.deepEqual(s.parts.map((p) => p.libraryId), ["l1", "l2"]);
  assert.deepEqual(rebuildDeck(s, libs), deck);
});

test("nothing is offered for missing, broken or wrongly typed data", () => {
  for (const text of [null, "", "not json", "null", "[]", "{}"]) assert.equal(readUnfinished(text), null, String(text));
  const part = (change) => ({ parts: [{ libraryId: "l1", opts: { ...opts, ...change } }, saved().parts[1]] });
  const bad = [
    { kind: "exam" }, { parts: [] }, { parts: "l1" }, { parts: [{ libraryId: 5, opts }] }, { parts: [{ libraryId: "l1", opts: null }] },
    part({ qCol: "0" }), part({ filters: [{ col: 0 }] }), part({ showCols: "all" }),
    { cards: [] }, { cards: [["0", 1]] }, { cards: [[0, -1]] }, { cards: [[2, 0]] }, { cards: [0] },
    { answers: [{ rowIdx: 0, picked: "Paris", ok: true }] }, // not the first card asked
    { answers: [{ rowIdx: 1, picked: 3, ok: true }] }, { answers: [{ rowIdx: 1, picked: "x", ok: "yes" }] },
  ];
  for (const change of bad) assert.equal(read(change), null, JSON.stringify(change));
});

test("a library that was deleted or whose cards changed gives no deck", () => {
  const s = read();
  const changed = (l) => rebuildDeck(s, [l, words]);
  assert.equal(rebuildDeck(s, [lib, undefined]), null, "one of the libraries is gone");
  assert.equal(changed({ ...lib, rows: [["Peru", "Lima"], ...lib.rows] }), null, "rows moved");
  assert.equal(changed({ ...lib, headers: ["Country", "City"] }), null, "column renamed");
  assert.equal(changed({ ...lib, rows: lib.rows.slice(0, 1) }), null, "rows gone");
  assert.equal(rebuildDeck(read({ parts: [{ libraryId: "l1", opts: { ...opts, showCols: [0, 7] } }, s.parts[1]] }), libs), null, "column gone");
});
