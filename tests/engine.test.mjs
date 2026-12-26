// Unit tests for web/js/engine.js (the pure quiz logic). Run with: npm test
// These need no browser: engine.js has no DOM or storage code. Add a test here for every
// change to the logic. The sample table below has a blank header, a short row, a blank
// line and a row with a missing answer, because real spreadsheets look like that.
import test from "node:test";
import assert from "node:assert/strict";
import { savedCount, questionsToAsk, guessedByName, normalizeTable, selectCards, buildQuestion, isCorrect, summarise, columnValues, columnsToShow,
  findCards, filterValues, valueLabel, guessColumns, questionCount, questionSize, quizKey, wrongColumns } from "../web/js/engine.js";

const grid = [
  ["Country", "Capital", "Continent", ""],
  ["France", "Paris", "Europe", "x"],
  ["Japan", "Tokyo", "Asia"],
  ["", "", ""],
  ["Peru", "Lima", "South America"],
  ["Spain", "Madrid", "Europe"],
  ["Kenya", "", "Africa"],
];
const lib = normalizeTable(grid);

test("normalizeTable handles blank header, ragged rows, blank lines", () => {
  assert.deepEqual(lib.headers, ["Country", "Capital", "Continent", "Column 4"]);
  assert.equal(lib.rows.length, 5);
  assert.equal(lib.rows[1][3], "");
});

test("normalizeTable de-duplicates header names", () => {
  const t = normalizeTable([["A", "A"], ["1", "2"]]);
  assert.deepEqual(t.headers, ["A", "A (2)"]);
});

test("normalizeTable rejects empty files", () => {
  assert.throws(() => normalizeTable([["A"]]));
});

test("selectCards skips empty answers and respects count", () => {
  const ids = selectCards(lib, { qCol: 0, aCol: 1, count: 10 });
  assert.equal(ids.length, 4); // Kenya has no capital
  assert.equal(selectCards(lib, { qCol: 0, aCol: 1, count: 2 }).length, 2);
});

test("selectCards filters by category values", () => {
  const ids = selectCards(lib, { qCol: 0, aCol: 1, count: 10, filters: [{ col: 2, values: ["europe"] }] });
  assert.deepEqual(ids.map((i) => lib.rows[i][0]).sort(), ["France", "Spain"]);
});

test("question can use any column pair", () => {
  const q = buildQuestion(lib, 0, { qCol: 1, aCol: 0 });
  assert.equal(q.question, "Paris");
  assert.equal(q.correct, "France");
});

test("buildQuestion: correct answer present once, options unique, max 4", () => {
  for (let i = 0; i < 50; i++) {
    const q = buildQuestion(lib, 0, { qCol: 0, aCol: 1, choices: 4 });
    assert.equal(q.options.length, 4);
    assert.equal(new Set(q.options.map((o) => o.toLowerCase())).size, 4);
    assert.equal(q.options.filter((o) => o === q.correct).length, 1);
  }
});

test("buildQuestion degrades gracefully with few distinct answers", () => {
  const small = normalizeTable([["Q", "A"], ["1", "yes"], ["2", "YES"], ["3", "no"]]);
  const q = buildQuestion(small, 0, { qCol: 0, aCol: 1, choices: 4 });
  assert.equal(q.options.length, 2);
});

test("isCorrect is case/space insensitive; summarise counts", () => {
  const q = { correct: "Paris" };
  assert.ok(isCorrect(q, " paris "));
  const s = summarise([{ ok: true, rowIdx: 0 }, { ok: false, rowIdx: 3 }, { ok: true, rowIdx: 4 }]);
  assert.deepEqual(s, { total: 3, correct: 2, percent: 67, missed: [3] });
});

test("columnValues returns distinct values", () => {
  assert.deepEqual(columnValues(lib, 2), ["Europe", "Asia", "South America", "Africa"]);
});

test("columnsToShow: null means all columns", () => {
  assert.deepEqual(columnsToShow(4, null, 0, 1), [0, 1, 2, 3]);
});

test("columnsToShow: question and answer columns are always included, order kept", () => {
  assert.deepEqual(columnsToShow(5, [3], 1, 0), [0, 1, 3]);
  assert.deepEqual(columnsToShow(5, [], 2, 4), [2, 4]);
});

test("columnsToShow: ignores stale or invalid indexes and duplicates", () => {
  assert.deepEqual(columnsToShow(3, [0, 0, 9, -1, 1.5, "2"], 0, 1), [0, 1]);
});

test("selectCards: several filters must ALL match", () => {
  // Continent is Europe (France, Spain) AND column 4 is "x" (only France has it)
  const ids = selectCards(lib, { qCol: 0, aCol: 1, count: 10, filters: [{ col: 2, values: ["Europe"] }, { col: 3, values: ["x"] }] });
  assert.deepEqual(ids.map((i) => lib.rows[i][0]), ["France"]);
});

test("selectCards: a column accepts any of its ticked values, across filters", () => {
  const ids = selectCards(lib, { qCol: 0, aCol: 1, count: 10, filters: [{ col: 2, values: ["Europe", "Asia"] }] });
  assert.deepEqual(ids.map((i) => lib.rows[i][0]).sort(), ["France", "Japan", "Spain"]);
});

test("selectCards: no filters, or a filter without values, means no filtering", () => {
  assert.equal(selectCards(lib, { qCol: 0, aCol: 1, count: 10 }).length, 4);
  assert.equal(selectCards(lib, { qCol: 0, aCol: 1, count: 10, filters: [{ col: 2, values: [] }] }).length, 4);
});

test("selectCards: filters that exclude everything give an empty quiz", () => {
  assert.deepEqual(selectCards(lib, { qCol: 0, aCol: 1, count: 10, filters: [{ col: 2, values: ["Africa"] }, { col: 3, values: ["x"] }] }), []);
});

// ---------- Fair options (2, 29) ----------

/** All options offered over many random questions about one card, as one Set. */
const optionsSeen = (table, rowIdx, opts) => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) for (const o of buildQuestion(table, rowIdx, opts).options) seen.add(o);
  return seen;
};

test("buildQuestion never offers another right answer to the same question", () => {
  const t = normalizeTable([["Language", "Country"], ["Spanish", "Spain"], ["spanish", "Peru"], ["Spanish ", "Chile"], ["French", "France"], ["Thai", "Thailand"]]);
  assert.deepEqual([...optionsSeen(t, 0, { qCol: 0, aCol: 1 })].sort(), ["France", "Spain", "Thailand"]);
});

test("buildQuestion finds the few fair wrong options in a big column", () => {
  // 500 right answers to "many" and only two wrong ones: random sampling alone would miss them.
  const rows = Array.from({ length: 500 }, (_, i) => ["many", `right ${i}`]);
  const t = normalizeTable([["Q", "A"], ...rows, ["x", "wrong 1"], ["y", "wrong 2"]]);
  for (let i = 0; i < 20; i++) assert.deepEqual(buildQuestion(t, 0, { qCol: 0, aCol: 1 }).options.sort(), ["right 0", "wrong 1", "wrong 2"]);
});

test("findCards skips cards that cannot have two options, and says so", () => {
  const same = normalizeTable([["Q", "A"], ["1", "yes"], ["2", "YES"]]);
  assert.deepEqual(findCards(same, { qCol: 0, aCol: 1 }), { ids: [], complete: 2, matching: 2 });
  assert.deepEqual(selectCards(same, { qCol: 0, aCol: 1, count: 10 }), []);
  // Every answer in the column is right for "a", so only "b" can be asked.
  const mixed = normalizeTable([["Q", "A"], ["a", "1"], ["a", "2"], ["b", "1"]]);
  assert.deepEqual(findCards(mixed, { qCol: 0, aCol: 1 }).ids, [2]);
});

test("findCards tells empty cells and filters apart", () => {
  const blank = normalizeTable([["Q", "A", "T"], ["1", "", "x"], ["", "2", "x"]]);
  assert.deepEqual(findCards(blank, { qCol: 0, aCol: 1 }), { ids: [], complete: 0, matching: 0 });
  assert.deepEqual(findCards(lib, { qCol: 0, aCol: 1, filters: [{ col: 2, values: ["Africa"] }] }), { ids: [], complete: 4, matching: 0 });
});

// ---------- Repeated cards (27) ----------

test("identical cards are asked once, different answers are kept", () => {
  const t = normalizeTable([["Q", "A", "T"], ["dog", "Hund", "x"], ["Dog ", "hund", "y"], ["dog", "Köter", "x"], ["cat", "Katze", "x"]]);
  assert.deepEqual(findCards(t, { qCol: 0, aCol: 1 }).ids, [0, 2, 3]);
  assert.equal(selectCards(t, { qCol: 0, aCol: 1, count: 10 }).length, 3);
  // A copy that passes the filter is still asked when the first one does not.
  assert.deepEqual(findCards(t, { qCol: 0, aCol: 1, filters: [{ col: 2, values: ["y"] }] }).ids, [1]);
});

// ---------- Setup defaults (23, 24, 25) ----------

test("guessColumns finds common names in any letter case", () => {
  assert.deepEqual(guessColumns(["Topic", "QUESTION", "Answer"]), { qCol: 1, aCol: 2 });
  assert.deepEqual(guessColumns(["Meaning", "Word"]), { qCol: 1, aCol: 0 });
  assert.deepEqual(guessColumns(["Id", " front ", "Back"]), { qCol: 1, aCol: 2 });
});

test("guessColumns keeps first and second otherwise, and never one column twice", () => {
  assert.deepEqual(guessColumns(["Country", "Capital", "Question number"]), { qCol: 0, aCol: 1 });
  assert.deepEqual(guessColumns(["Topic", "Term", "Notes"]), { qCol: 1, aCol: 2 });
  assert.deepEqual(guessColumns(["Topic", "Term"]), { qCol: 1, aCol: 0 });
  assert.deepEqual(guessColumns(["Answer", "Clue"]), { qCol: 1, aCol: 0 });
  assert.deepEqual(guessColumns(["Only"]), { qCol: 0, aCol: 0 });
});

test("questionCount falls back to the last valid number", () => {
  assert.equal(questionCount("25", 10), 25);
  assert.equal(questionCount("2.9", 10), 2);
  for (const bad of ["", " ", "0", "-3", "abc", "Infinity", undefined, null]) assert.equal(questionCount(bad, 10), 10);
});

// ---------- Blank cells in filters (26) ----------

test("filterValues adds a blank only when the column has blank cells", () => {
  assert.deepEqual(filterValues(lib, 1), ["Paris", "Tokyo", "Lima", "Madrid", ""]);
  assert.deepEqual(filterValues(lib, 2), columnValues(lib, 2));
  assert.equal(columnValues(lib, 1).includes(""), false, "a blank is never an answer option");
});

test("valueLabel names a blank after its column", () => {
  assert.equal(valueLabel("Topic", ""), "No Topic");
  assert.equal(valueLabel("Topic", "Algebra"), "Algebra");
});

test("a blank filter value matches blank cells; older filters without it do not", () => {
  const ids = (values) => findCards(lib, { qCol: 0, aCol: 1, filters: [{ col: 3, values }] }).ids;
  assert.deepEqual(ids([""]), [1, 2, 3]);
  assert.deepEqual(ids(["x"]), [0]);
  assert.deepEqual(ids(["x", ""]), [0, 1, 2, 3]);
});

// ---------- Reading tables: headings and warnings (28, 4b) ----------

test("repeated headings always become unique", () => {
  assert.deepEqual(normalizeTable([["A", "A", "A (2)"], ["1", "2", "3"]]).headers, ["A", "A (2)", "A (2) (2)"]);
  assert.deepEqual(normalizeTable([["A", "A", "A"], ["1", "2", "3"]]).headers, ["A", "A (2)", "A (3)"]);
  assert.deepEqual(normalizeTable([["A (2)", "A", "A"], ["1", "2", "3"]]).headers, ["A (2)", "A", "A (3)"]);
  assert.deepEqual(normalizeTable([["Column 2", ""], ["1", "2"]]).headers, ["Column 2", "Column 2 (2)"]);
});

test("columns with no heading and no data are dropped", () => {
  const t = normalizeTable([["Q", "", "A", "", "Empty", ""], ["1", "", "x", "n", "", ""]]);
  assert.deepEqual(t.headers, ["Q", "A", "Column 4", "Empty"]);
  assert.deepEqual(t.rows, [["1", "x", "n", ""]]);
});

test("rows with more or fewer cells than the headings are reported by spreadsheet row", () => {
  const t = normalizeTable([["Q", "A", "Note"], ["1", "x", ""], [""], ["2", "y"], ["3", "z", "n", "extra"], ["4", "w", "n", ""], ["5", "v"]]);
  assert.deepEqual(t.warnings, [
    "2 rows have fewer cells than the headings (first: row 4).",
    "1 row has more cells than the headings (first: row 5).",
  ]);
});

test("empty cells past the last heading are not a warning", () => {
  assert.deepEqual(normalizeTable([["Q", "A", "", ""], ["1", "x"], ["2", "y", "", ""]]).warnings, []);
});

test("rows with nothing in the likely answer column are reported", () => {
  const t = normalizeTable([["Id", "Term", "Definition"], ["1", "a", ""], ["2", "b", "B"]]);
  assert.deepEqual(t.warnings, ['1 row has nothing in "Definition", the likely answer column (first: row 2).']);
  assert.deepEqual(normalizeTable([["Only"], ["1"]]).warnings, [], "one column has no answer column");
});

// ---------- Question count chips ----------

test("savedCount keeps all and whole numbers, and falls back for anything else", () => {
  assert.equal(savedCount("all", 10), "all");
  assert.equal(savedCount(15, 10), 15);
  assert.equal(savedCount("", 10), 10);
  assert.equal(savedCount(undefined, "all"), "all");
});

test("questionsToAsk: never more than the cards available", () => {
  assert.equal(questionsToAsk("all", 31), 31);
  assert.equal(questionsToAsk(10, 7), 7);
  assert.equal(questionsToAsk(5, 7), 5);
});

test("guessedByName is true only when a heading was recognised", () => {
  assert.equal(guessedByName(["Topic", "QUESTION"]), true);
  assert.equal(guessedByName(["Country", "Capital"]), false);
});

// ---------- Quiz screen ----------

test("a longer question gets smaller type", () => {
  assert.equal(questionSize("x".repeat(60)), "large");
  assert.equal(questionSize("x".repeat(61)), "medium");
  assert.equal(questionSize("x".repeat(140)), "medium");
  assert.equal(questionSize("x".repeat(141)), "small");
});

test("keys 1 to 4 pick an option, only while unanswered and only for options that exist", () => {
  const state = { count: 3, answered: false };
  assert.deepEqual(quizKey({ key: "1" }, state), { pick: 0 });
  assert.deepEqual(quizKey({ key: "3" }, state), { pick: 2 });
  assert.equal(quizKey({ key: "4" }, state), null);
  assert.equal(quizKey({ key: "0" }, state), null);
  assert.equal(quizKey({ key: "1" }, { count: 3, answered: true }), null);
});

test("Enter continues after an answer, but a focused button keeps its own Enter", () => {
  const answered = { count: 4, answered: true };
  assert.equal(quizKey({ key: "Enter", target: { tagName: "BODY" } }, answered), "next");
  assert.equal(quizKey({ key: "Enter", target: { tagName: "BUTTON" } }, answered), null);
  assert.equal(quizKey({ key: "Enter" }, { count: 4, answered: false }), null);
  assert.equal(quizKey({ key: "Enter", repeat: true, target: { tagName: "BUTTON" } }, answered), "block", "a held key must not skip cards");
});

test("quiz keys are ignored while typing and with Ctrl, Alt or Cmd", () => {
  const state = { count: 4, answered: false };
  for (const tagName of ["INPUT", "SELECT", "TEXTAREA"]) assert.equal(quizKey({ key: "1", target: { tagName } }, state), null);
  assert.equal(quizKey({ key: "1", target: { isContentEditable: true } }, state), null);
  for (const mod of ["ctrlKey", "altKey", "metaKey"]) assert.equal(quizKey({ key: "1", [mod]: true }, state), null);
  assert.equal(quizKey({ key: "1", repeat: true }, state), null);
});

// ---------- Cards that bring their own wrong answers (0.8.1) ----------

const OWN_HEAD = ["Question", "Answer", "Wrong 1", "wrong 2", "wrong 3", "Explanation"];
/** A library with OWN_HEAD and these rows, plus four plain cards to draw random options from. */
const ownLib = (...rows) => normalizeTable([OWN_HEAD, ...rows, ...["r1", "r2", "r3", "r4"].map((a, i) => [`plain ${i}`, a])]);
const qa = { qCol: 0, aCol: 1 };
/** Run `check` on the options of 50 random questions about the first card. */
const fiftyTimes = (table, opts, check) => {
  for (let i = 0; i < 50; i++) {
    const { options } = buildQuestion(table, 0, opts);
    assert.equal(new Set(options.map((o) => o.trim().toLowerCase())).size, options.length, "no option twice: " + options);
    check(options);
  }
};

test("wrongColumns: only a whole heading of wrong, a space and a number counts", () => {
  assert.deepEqual(wrongColumns(["Q", "Wrong 1", "A", "wrong 12", " WRONG 3 "]), [1, 3, 4]);
  assert.deepEqual(wrongColumns(["wrong", "wrong answer", "what went wrong 1", "wrong 1a", "wrong1", "wrong 1 (2)", "wrong -1"]), []);
  assert.deepEqual(wrongColumns(["wrong 1", "wrong 2"]), [], "with no other column they are ordinary columns");
});

test("guessColumns never picks a wrong column", () => {
  assert.deepEqual(guessColumns(["Frage", "wrong 1", "Antwort"]), { qCol: 0, aCol: 2 });
  assert.deepEqual(guessColumns(["wrong 1", "wrong 2", "Frage", "Antwort"]), { qCol: 2, aCol: 3 });
  assert.deepEqual(guessColumns(["Topic", "Term", "wrong 1", "Notes"]), { qCol: 1, aCol: 3 });
  assert.deepEqual(guessColumns(["wrong 1", "Answer", "Clue"]), { qCol: 2, aCol: 1 });
  assert.deepEqual(guessColumns(["wrong 1", "Only"]), { qCol: 1, aCol: 1 });
});

test("a card with three wrong answers shows exactly those and the right one", () => {
  const t = ownLib(["Increase £80 by 15%", "£92", "£12", "£95", "£68", "15% of £80 is £12."]);
  fiftyTimes(t, qa, (options) => assert.deepEqual(options.slice().sort(), ["£12", "£68", "£92", "£95"]));
});

test("a card with one wrong answer shows it plus two random ones, also in a big column", () => {
  const big = normalizeTable([OWN_HEAD, ["q", "right", "own"], ...Array.from({ length: 80 }, (_, i) => [`q${i}`, i ? `a${i}` : "OWN"])]);
  for (const t of [ownLib(["q", "right", "own"]), big]) fiftyTimes(t, qa, (options) => {
    assert.equal(options.length, 4);
    assert.ok(options.includes("right") && options.includes("own"));
  });
});

test("with more than three wrong answers, three are picked at random", () => {
  const own = ["w1", "w2", "w3", "w4", "w5"];
  const t = normalizeTable([["Q", "A", ...own.map((_, i) => `wrong ${i + 1}`)], ["q", "right", ...own], ["p", "other"]]);
  fiftyTimes(t, qa, (options) => {
    assert.equal(options.length, 4);
    assert.ok(options.every((o) => o === "right" || own.includes(o)));
  });
  assert.equal(optionsSeen(t, 0, qa).size, 6, "every one gets its turn");
});

test("empty and repeated wrong answers, and those equal to a right one, are skipped", () => {
  fiftyTimes(ownLib(["q", "Right", " rIGHT ", "own", " OWN"]), qa, (options) => {
    assert.equal(options.length, 4);
    assert.equal(options.filter((o) => isCorrect({ correct: "Right" }, o)).length, 1);
    assert.ok(options.includes("own"));
  });
  // "Peru" is right for the same question on another row.
  const spanish = ownLib(["Spanish", "Spain", "Peru", "France", ""], [" spanish", "peru"]);
  fiftyTimes(spanish, qa, (options) => {
    assert.ok(options.includes("France"));
    assert.ok(!options.some((o) => o.toLowerCase() === "peru"), String(options));
  });
});

test("with question and answer swapped, options come from the question column only", () => {
  const t = ownLib(["q", "right", "w1", "w2", "w3"]);
  fiftyTimes(t, { qCol: 1, aCol: 0 }, (options) => {
    assert.equal(options.length, 4);
    assert.ok(options.every((o) => o === "q" || o.startsWith("plain ")), String(options));
  });
});

test("findCards asks a card that has a usable wrong answer, even the only one", () => {
  const only = (...wrong) => normalizeTable([OWN_HEAD, ["q", "right", ...wrong]]);
  assert.deepEqual(findCards(only("own"), qa).ids, [0]);
  assert.deepEqual(buildQuestion(only("own"), 0, qa).options.sort(), ["own", "right"]);
  assert.deepEqual(findCards(only("", " RIGHT"), qa).ids, [], "none of its own is usable");
  assert.deepEqual(findCards(only("own"), { qCol: 1, aCol: 0 }).ids, [], "swapped: its own do not count");
});

test("columnsToShow leaves out hidden columns, also from a list saved by 0.8.0", () => {
  const hidden = wrongColumns(OWN_HEAD);
  assert.deepEqual(columnsToShow(6, null, 0, 1, hidden), [0, 1, 5]);
  assert.deepEqual(columnsToShow(6, undefined, 0, 1, hidden), [0, 1, 5], "an unfinished quiz without a list");
  assert.deepEqual(columnsToShow(6, [0, 1, 2, 3, 4, 5], 0, 1, hidden), [0, 1, 5]);
  assert.deepEqual(columnsToShow(6, [], 0, 2, hidden), [0, 2], "an old quiz that asked for a wrong column still shows its answer");
});
