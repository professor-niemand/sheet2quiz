/**
 * backup.test.mjs: unit tests for web/js/backup.js, the check every backup file must pass
 * before anything is saved. Run with: npm test
 */
import test from "node:test";
import assert from "node:assert/strict";
import { parseBackup, backupStatus } from "../web/js/backup.js";

/** A valid library; `extra` overrides or adds fields. */
const library = (extra = {}) => ({ id: "lib1", name: "Capitals", headers: ["Country", "Capital"], rows: [["France", "Paris"], ["Spain", ""]], createdAt: 1700000000000, ...extra });

/** A valid quiz result; `extra` overrides or adds fields. */
const session = (extra = {}) => ({ id: "s1", libraryId: "lib1", date: 1700000000001, qCol: 0, aCol: 1, qName: "Country", aName: "Capital", filters: [{ col: "Country", values: ["France"] }], total: 2, correct: 1, percent: 50, missed: [1], ...extra });

/** The text of a backup file. */
const file = (libraries = [library()], sessions = [session()]) => JSON.stringify({ version: 1, libraries, sessions });

/** Assert that a backup is refused with a message matching `pattern`, which also says nothing changed. */
const refused = (text, pattern) => assert.throws(() => parseBackup(text), (e) => {
  assert.match(e.message, pattern);
  assert.match(e.message, /Nothing was changed\.$/);
  return true;
});

test("parseBackup: a good file comes back unchanged", () => {
  assert.deepEqual(parseBackup(file()), { libraries: [library()], sessions: [session()] });
});

test("parseBackup: a file without history is accepted", () => {
  assert.deepEqual(parseBackup(JSON.stringify({ version: 1, libraries: [library()] })).sessions, []);
});

test("parseBackup: older files with a single filter, or filter null, still load", () => {
  const { filters, ...old } = session();
  const single = { ...old, filter: { col: "Country", values: ["France"] } };
  const none = { ...old, id: "s2", filter: null };
  assert.deepEqual(parseBackup(file([library()], [single, none])).sessions, [single, none]);
});

test("parseBackup: not JSON, or JSON that is not a backup", () => {
  refused("hello, not json", /not a Sheet2Quiz backup/);
  for (const v of [null, 5, [], {}, { version: 2, libraries: [] }, { version: 1 }]) refused(JSON.stringify(v), /not a Sheet2Quiz backup/);
  refused(JSON.stringify({ version: 1, libraries: [], sessions: "x" }), /history/);
});

test("parseBackup: a library without rows is refused, even after a good one", () => {
  refused(file([library(), library({ id: "lib2", rows: undefined })]), /Library 2.*rows/);
});

test("parseBackup: wrong types in a library are refused", () => {
  const bad = [{ id: 5 }, { id: "" }, { name: null }, { headers: "Country" }, { headers: [] }, { headers: ["Country", 2] },
    { rows: {} }, { rows: ["France"] }, { rows: [["France", 7]] }, { rows: [["France"]] }, { createdAt: "today" }, { createdAt: 1e300 }];
  for (const extra of bad) refused(file([library(extra)]), /Library 1/);
  refused(file([null]), /Library 1/);
});

test("parseBackup: wrong types in a quiz result are refused", () => {
  const bad = [{ id: 1 }, { libraryId: null }, { date: "x" }, { date: 9e15 }, { qCol: "0" }, { aCol: -1 }, { qName: 3 }, { aName: {} },
    { total: "2" }, { correct: 1.5 }, { correct: 3 }, { missed: "1" }, { missed: ["1"] }, { missed: [-1] },
    { filters: {} }, { filters: [null] }, { filters: [{ col: 1, values: [] }] }, { filters: [{ col: "A", values: "B" }] }, { filter: { col: "A" } }];
  for (const extra of bad) refused(file([library()], [session(extra)]), /Quiz result 1/);
});

test("parseBackup: percent must be a number from 0 to 100, never CSS", () => {
  for (const percent of ["50", "1%;background:url(http://evil.example/x.png)", -1, 101, null]) {
    refused(file([library()], [session({ percent })]), /Quiz result 1.*percent/);
  }
  for (const percent of [0, 100]) assert.equal(parseBackup(file([library()], [session({ percent })])).sessions[0].percent, percent);
});

test("parseBackup: unknown fields are dropped at every level", () => {
  const text = file([library({ evil: 1 })], [session({ evil: 1, filters: [{ col: "Country", values: ["France"], evil: 1 }] })]);
  assert.deepEqual(parseBackup(text), { libraries: [library()], sessions: [session()] });
});

test("parseBackup: the kind of quiz and its answers are kept", () => {
  const answers = [{ key: '["Country","Capital","france","paris"]', ok: true, picked: "Paris" }, { key: "k", ok: false, picked: "Lima" }];
  const list = ["quiz", "retry", "review"].map((kind, i) => session({ id: "s" + i, kind, answers }));
  assert.deepEqual(parseBackup(file([library()], list)).sessions, list);
});

test("parseBackup: wrong kinds and answers are refused, unknown fields in an answer dropped", () => {
  const good = { key: "k", ok: true, picked: "Paris" };
  for (const kind of ["exam", 1, null, "toString"]) refused(file([library()], [session({ kind })]), /Quiz result 1.*kind/);
  for (const answers of [null, {}, "x", [null], [{ ...good, key: "" }], [{ ...good, key: 1 }], [{ ...good, ok: "true" }], [{ ...good, picked: undefined }]]) {
    refused(file([library()], [session({ answers })]), /Quiz result 1.*answers/);
  }
  assert.deepEqual(parseBackup(file([library()], [session({ answers: [{ ...good, evil: 1 }] })])).sessions[0].answers, [good]);
});

// ---------- When a backup is due (18) ----------

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1800000000000;
const quizAt = (days) => ({ date: NOW - days * DAY });

test("backupStatus: due after 14 days, but only with new history", () => {
  const last = NOW - 14 * DAY;
  assert.equal(backupStatus(last, [quizAt(3)], NOW).due, true);
  assert.equal(backupStatus(last, [quizAt(20)], NOW).due, false, "that quiz is already in the backup");
  assert.equal(backupStatus(last + 1, [quizAt(3)], NOW).due, false, "not 14 days yet");
  assert.equal(backupStatus(last, [], NOW).due, false);
});

test("backupStatus: without any backup, counts from the oldest quiz", () => {
  assert.equal(backupStatus(null, [], NOW).due, false);
  assert.equal(backupStatus(null, [quizAt(2), quizAt(13)], NOW).due, false);
  assert.equal(backupStatus(null, [quizAt(2), quizAt(14)], NOW).due, true);
});
