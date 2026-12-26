/**
 * stats.test.mjs: unit tests for web/js/stats.js, which works out averages and card states
 * from past quizzes. Run with: npm test
 */
import test from "node:test";
import assert from "node:assert/strict";
import { kindOf, onlyQuizzes, latestQuiz, quizSummary, cardKey, savedAnswers, groupCards, keepHistory,
  studyColumns, libraryStates, reviewDeck, deckOf, deckSessions, knownGain, missedCards, categoryColumns, categoryStates, filterSummary } from "../web/js/stats.js";

const lib = { id: "lib1", name: "Capitals", createdAt: 1, headers: ["Country", "Capital", "Continent"],
  rows: [["France", "Paris", "Europe"], ["Spain", "Madrid", "Europe"], ["Japan", "Tokyo", "Asia"], ["Peru", "Lima", "America"]] };
const opts = { qCol: 0, aCol: 1 };
const all = [0, 1, 2, 3];

/** A saved quiz with answers. `results` maps row index to right (true) or wrong (false). */
const session = (date, results, extra = {}) => ({ id: "s" + date, libraryId: "lib1", date, qCol: 0, aCol: 1, qName: "Country", aName: "Capital", kind: "quiz",
  answers: Object.entries(results).map(([row, ok]) => ({ key: cardKey(lib, opts, row), ok, picked: "x" })), missed: [], ...extra });

/** A quiz saved before v0.7: no kind and no answers, only the missed row numbers. */
const oldSession = (date, missed, extra = {}) => {
  const { kind, answers, ...old } = session(date, {}, { missed, ...extra });
  return old;
};

// ---------- Kinds of quiz (7b) ----------

test("old sessions without a kind count as a quiz", () => {
  assert.equal(kindOf({}), "quiz");
  assert.equal(kindOf({ kind: "retry" }), "retry");
});

test("average, best and count use only quizzes, not retries or reviews", () => {
  const list = [{ percent: 75 }, { percent: 50, kind: "quiz" }, { percent: 100, kind: "retry" }, { percent: 0, kind: "review" }];
  assert.equal(onlyQuizzes(list).length, 2);
  assert.deepEqual(quizSummary(list), { count: 2, average: 63, best: 75 });
});

test("without any quiz there is no average or best score, rather than 0", () => {
  assert.deepEqual(quizSummary([{ percent: 100, kind: "retry" }]), { count: 0, average: null, best: null });
});

test("latestQuiz finds the newest quiz in any order and skips retries", () => {
  const list = [{ id: "b", date: 2 }, { id: "c", date: 3, kind: "retry" }, { id: "a", date: 1 }];
  assert.equal(latestQuiz(list).id, "b");
  assert.equal(latestQuiz([list[1]]), null);
});

// ---------- Saved answers (36) ----------

test("a card keeps its key when rows and columns move", () => {
  const moved = { ...lib, headers: ["Capital", "Country"], rows: [["Lima", "Peru"], ["Paris", "France"]] };
  assert.equal(cardKey(lib, opts, 0), cardKey(moved, { qCol: 1, aCol: 0 }, 1));
});

test("a key ignores case and outer spaces in the cells, as the duplicate check does", () => {
  const typed = { ...lib, rows: [[" france", "PARIS "]] };
  assert.equal(cardKey(lib, opts, 0), cardKey(typed, opts, 0));
});

test("different cards never share a key", () => {
  const keyOf = (headers, row) => cardKey({ headers, rows: [row] }, opts, 0);
  const keys = [keyOf(["Q", "A"], ["a b", "c"]), keyOf(["Q", "A"], ["a", "b c"]), keyOf(["Q", "A"], ['a","b', "c"]), keyOf(["Q", "A"], ["a", 'b","c']),
    keyOf(["q", "A"], ["a b", "c"]), keyOf(["Q", "B"], ["a b", "c"])];
  assert.equal(new Set(keys).size, keys.length);
  assert.notEqual(cardKey(lib, opts, 0), cardKey(lib, { qCol: 1, aCol: 0 }, 0), "the other direction is another card");
});

test("savedAnswers stores key, ok and picked, and no row number", () => {
  assert.deepEqual(savedAnswers(lib, opts, [{ rowIdx: 1, ok: false, picked: "Lima" }]), [{ key: cardKey(lib, opts, 1), ok: false, picked: "Lima" }]);
});

// ---------- Card states (14a) ----------

test("cards are Known, To review or Not asked yet", () => {
  assert.deepEqual(groupCards(lib, opts, all, [session(1, { 0: true, 1: false })]), { known: [0], review: [1], unasked: [2, 3] });
  assert.deepEqual(groupCards(lib, opts, all, []), { known: [], review: [], unasked: all });
});

test("the last answer decides, whatever the order of the list or the kind of quiz", () => {
  const list = [session(3, { 1: true }, { kind: "retry" }), session(1, { 0: true, 1: false }), session(2, { 0: false }, { kind: "review" })];
  assert.deepEqual(groupCards(lib, opts, all, list), { known: [1], review: [0], unasked: [2, 3] });
});

test("only the given cards are grouped, and only this library and column pair count", () => {
  const list = [session(1, { 0: true, 1: true }), session(2, { 0: false }, { libraryId: "other" })];
  assert.deepEqual(groupCards(lib, opts, [0, 2], list), { known: [0], review: [], unasked: [2] });
  assert.deepEqual(groupCards(lib, { qCol: 1, aCol: 0 }, all, list).unasked, all);
});

test("old sessions: missed cards are To review and nothing else is Known", () => {
  assert.deepEqual(groupCards(lib, opts, all, [oldSession(1, [2])]), { known: [], review: [2], unasked: [0, 1, 3] });
});

test("old and new sessions together: the newest answer wins", () => {
  assert.deepEqual(groupCards(lib, opts, all, [oldSession(1, [2, 3]), session(2, { 2: true })]), { known: [2], review: [3], unasked: [0, 1] });
  assert.deepEqual(groupCards(lib, opts, all, [oldSession(3, [2]), session(2, { 2: true })]).review, [2]);
});

test("old sessions that no longer fit the library are ignored", () => {
  const list = [oldSession(1, [99]), oldSession(2, [0], { qName: "Land" }), oldSession(3, [0], { aCol: 9 })];
  assert.deepEqual(groupCards(lib, opts, all, list).unasked, all);
});

test("row numbers are not used when a session has answers", () => {
  assert.deepEqual(groupCards(lib, opts, all, [session(1, { 0: false }, { missed: [3] })]), { known: [], review: [0], unasked: [1, 2, 3] });
});

test("200,000 cards are grouped quickly", () => {
  const big = { ...lib, rows: Array.from({ length: 200000 }, (_, i) => ["q" + i, "a" + i, ""]) };
  const start = Date.now();
  assert.equal(groupCards(big, opts, big.rows.map((_, i) => i), [oldSession(1, [5])]).unasked.length, 199999);
  assert.ok(Date.now() - start < 3000);
});

// ---------- Replacing the cards of a library (12) ----------

/** The same library after an update: rows moved, one new row, columns in another order. */
const updated = { ...lib, headers: ["Capital", "Country"], rows: [["Rome", "Italy"], ["Madrid", "Spain"], ["Paris", "France"]] };

test("keepHistory: old sessions get answers from the old rows, so they follow the card, not the row number", () => {
  const [kept] = keepHistory(lib, [oldSession(5, [1])]);
  assert.deepEqual(kept.answers, [{ key: cardKey(lib, opts, 1), ok: false, picked: "" }]);
  const groups = groupCards(updated, { qCol: 1, aCol: 0 }, [0, 1, 2], [kept]);
  assert.deepEqual(groups, { known: [], review: [1], unasked: [0, 2] });
});

test("keepHistory: an old session that no longer fits says nothing, also about the new rows", () => {
  const [kept] = keepHistory(lib, [oldSession(5, [1], { qName: "Gone" })]);
  assert.deepEqual(kept.answers, []);
});

test("keepHistory: returns only the sessions that had to change", () => {
  assert.deepEqual(keepHistory(lib, [session(1, { 0: true })]), []);
});

// ---------- Practise: cards to review from several libraries (42) ----------

const words = { id: "lib2", name: "Words", createdAt: 1, headers: ["Note", "Meaning", "Word"],
  rows: [["a", "uno", "one"], ["b", "dos", "two"], ["c", "tres", "three"]] };
const wordOpts = { qCol: 2, aCol: 1 };
const wordSession = (results) => ({ id: "w", libraryId: "lib2", date: 5, qCol: 2, aCol: 1, qName: "Word", aName: "Meaning", missed: [],
  answers: Object.entries(results).map(([row, ok]) => ({ key: cardKey(words, wordOpts, row), ok, picked: "x" })) });

test("saved question and answer columns win; otherwise they are guessed", () => {
  assert.deepEqual(studyColumns(words.headers, {}), { qCol: 2, aCol: 1 });
  assert.deepEqual(studyColumns(words.headers, { qCol: 0, aCol: 2 }), { qCol: 0, aCol: 2 });
  assert.deepEqual(studyColumns(words.headers, { qCol: 9, aCol: -1 }), { qCol: 2, aCol: 1 });
});

test("the practice deck mixes the cards to review, each library with its own columns", () => {
  const choices = { lib1: { show: [2] }, lib2: {} };
  const sessions = [session(1, { 0: false, 1: true }), wordSession({ 2: false })];
  const deck = reviewDeck([lib, words].map((l) => ({ lib: l, saved: choices[l.id], states: libraryStates(l, choices[l.id], sessions) })));
  assert.deepEqual(deck.map((c) => [c.lib.id, c.rowIdx, c.opts.qCol, c.opts.aCol]), [["lib1", 0, 0, 1], ["lib2", 2, 2, 1]]);
  assert.deepEqual(deck[0].opts.showCols, [0, 1, 2]);
});

test("a finished quiz is saved as one session per library", () => {
  const deck = [...deckOf(lib, opts, [0, 1]), ...deckOf(words, wordOpts, [2])];
  const answers = [{ rowIdx: 0, ok: true, picked: "Paris" }, { rowIdx: 1, ok: false, picked: "Lima" }, { rowIdx: 2, ok: true, picked: "tres" }];
  let n = 0;
  const [first, second, ...rest] = deckSessions(deck, answers, "review", 100, () => "id" + ++n);
  assert.equal(rest.length, 0);
  assert.deepEqual([first.id, first.libraryId, first.kind, first.date, first.total, first.correct, first.percent, first.missed], ["id1", "lib1", "review", 100, 2, 1, 50, [1]]);
  assert.deepEqual([second.libraryId, second.qName, second.aName, second.total, second.correct], ["lib2", "Word", "Meaning", 1, 1]);
  assert.deepEqual(first.answers, savedAnswers(lib, opts, answers.slice(0, 2)));
});

test("a session keeps its filters by column name", () => {
  const [s] = deckSessions(deckOf(lib, { ...opts, filters: [{ col: 2, values: ["Europe"] }] }, [0]), [{ rowIdx: 0, ok: true, picked: "Paris" }], "quiz", 1, () => "a");
  assert.deepEqual(s.filters, [{ col: "Continent", values: ["Europe"] }]);
});

// ---------- Results and past quizzes (32, 33, 41) ----------

test("known gain counts the cards one quiz moved to Known", () => {
  const before = session(1, { 0: false, 1: true });
  const now = session(2, { 0: true, 2: true, 1: false });
  assert.equal(knownGain(lib, opts, [before, now], now), 1); // two became known, one stopped being known
});

test("the missed cards of a past quiz are found by content, with what was picked", () => {
  const s = session(1, { 0: true, 2: false });
  const moved = { ...lib, rows: [lib.rows[3], ...lib.rows] };
  assert.deepEqual(missedCards(moved, s), { opts: { qCol: 0, aCol: 1 }, cards: [{ rowIdx: 3, picked: "x" }], gone: 0 });
  assert.equal(missedCards({ ...lib, rows: lib.rows.slice(0, 2) }, s).gone, 1);
  assert.equal(missedCards({ ...lib, headers: ["Country", "City", "Continent"] }, s).gone, 1);
});

test("an old quiz gives its missed cards by row, without a pick", () => {
  assert.deepEqual(missedCards(lib, oldSession(1, [1, 9])), { opts: { qCol: 0, aCol: 1 }, cards: [{ rowIdx: 1, picked: "" }], gone: 1 });
});

test("at most three filter values are listed", () => {
  const filters = [{ col: "Continent", values: ["Europe", "Asia"] }, { col: "Language", values: ["", ...Array.from({ length: 12 }, (_, i) => "v" + i)] }];
  assert.equal(filterSummary({ filters }), "Europe, Asia, No Language and 12 more");
  assert.equal(filterSummary({ filters: [] }), "");
  assert.equal(filterSummary({ filter: { col: "Continent", values: ["Asia"] } }), "Asia"); // saved by an earlier version
});

// ---------- Progress by category (40) ----------

test("only columns with 2 to 60 values can be a category", () => {
  const rows = Array.from({ length: 61 }, (_, i) => ["q" + i, "same", i % 2 ? "x" : "y", "v" + (i % 60)]);
  assert.deepEqual(categoryColumns({ headers: ["many", "one", "two", "sixty"], rows }), [2, 3]);
});

test("card states are counted for each value of the category, blanks included", () => {
  const blank = { ...lib, rows: [...lib.rows, ["Chile", "Santiago", ""]] };
  assert.deepEqual(categoryStates(blank, opts, [0, 1, 2, 3, 4], [session(1, { 0: true, 1: false })], 2), [
    { value: "Europe", known: 1, review: 1, unasked: 0 },
    { value: "Asia", known: 0, review: 0, unasked: 1 },
    { value: "America", known: 0, review: 0, unasked: 1 },
    { value: "", known: 0, review: 0, unasked: 1 },
  ]);
});

// ---------- Cards that bring their own wrong answers (0.8.1) ----------

const sums = { id: "lib3", name: "Sums", createdAt: 1, headers: ["Question", "Answer", "wrong 1", "Wrong 2", "Topic"],
  rows: [["1+1", "2", "3", "11", "add"], ["2x3", "6", "5", "23", "times"]] };

test("a saved question or answer that is a wrong column falls back to the guess", () => {
  assert.deepEqual(studyColumns(sums.headers, { qCol: 0, aCol: 2 }), { qCol: 0, aCol: 1 });
  assert.deepEqual(studyColumns(sums.headers, { qCol: 3, aCol: 4 }), { qCol: 0, aCol: 4 });
  assert.deepEqual(studyColumns(sums.headers, { qCol: 1, aCol: 2 }), { qCol: 0, aCol: 1 }, "never one column twice");
  assert.deepEqual(studyColumns(sums.headers, { qCol: 1, aCol: 0 }), { qCol: 1, aCol: 0 }, "a normal choice is kept");
});

test("the practice deck does not show wrong columns, even when they were saved", () => {
  const states = { opts: { qCol: 0, aCol: 1 }, review: [0] };
  for (const show of [undefined, [0, 1, 2, 3, 4]]) assert.deepEqual(reviewDeck([{ lib: sums, saved: { show }, states }])[0].opts.showCols, [0, 1, 4]);
});

test("a wrong column is never a category", () => {
  assert.deepEqual(categoryColumns(sums), [0, 1, 4]);
});
