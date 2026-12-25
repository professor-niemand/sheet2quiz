/**
 * backup.js: checks a backup file completely before anything is saved.
 *
 * A backup may come from a stranger or be damaged, so nothing in it is trusted. Every known
 * field must have the expected type; one wrong field refuses the whole file. Unknown fields
 * are dropped. Pure functions only (no DOM, no storage), covered by tests/backup.test.mjs.
 * The saving itself happens in db.js (importAll).
 *
 * When a new field is saved in a library or session, add it here too. Otherwise it is lost
 * when a backup is restored.
 *
 * Also works out when a new backup is due.
 *
 * Exports: parseBackup, backupStatus
 */

const NOT_A_BACKUP = "This is not a Sheet2Quiz backup file.";
const MAX_DATE = 8.64e15; // the largest time a JavaScript Date can hold; beyond it, formatting throws

// ---------- Type checks: each returns true or false ----------
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string";
const isId = (v) => isText(v) && v !== "";
const isTextList = (v) => Array.isArray(v) && v.every(isText);
const isCount = (v) => Number.isSafeInteger(v) && v >= 0; // also used for row and column numbers
const isDate = (v) => Number.isFinite(v) && Math.abs(v) <= MAX_DATE;
const isPercent = (v) => Number.isFinite(v) && v >= 0 && v <= 100;
const isAnswer = (v) => isObject(v) && isId(v.key) && typeof v.ok === "boolean" && isText(v.picked);
const isKind = (v) => ["quiz", "retry", "review"].includes(v);
const isFilter = (v) => isObject(v) && isText(v.col) && isTextList(v.values);

/** Throw a plain message. Every refusal ends by saying that nothing was changed. */
function refuse(message) {
  throw new Error(`${message} Nothing was changed.`);
}

/** Refuse the file unless `ok`. `where` is for example "Library 2", `field` what is wrong with it. */
function check(ok, where, field) {
  if (!ok) refuse(`This backup is damaged. ${where} has a missing or wrong ${field}.`);
}

/** Copy of a filter with only its known fields. */
const cleanFilter = (f) => ({ col: f.col, values: f.values });

/** Copy of an answer with only its known fields. */
const cleanAnswer = (a) => ({ key: a.key, ok: a.ok, picked: a.picked });

/** Check one library and return a copy with only the known fields. */
function cleanLibrary(l, where) {
  check(isObject(l), where, "record");
  check(isId(l.id), where, "id");
  check(isText(l.name), where, "name");
  check(isTextList(l.headers) && l.headers.length > 0, where, "list of column names");
  // Every row needs one text cell per column: the screens read cells without checking again.
  check(Array.isArray(l.rows) && l.rows.every((r) => isTextList(r) && r.length === l.headers.length), where, "list of rows");
  check(isDate(l.createdAt), where, "date");
  return { id: l.id, name: l.name, headers: l.headers, rows: l.rows, createdAt: l.createdAt };
}

/** Check one quiz result and return a copy with only the known fields. */
function cleanSession(s, where) {
  check(isObject(s), where, "record");
  check(isId(s.id), where, "id");
  check(isId(s.libraryId), where, "library id");
  check(isDate(s.date), where, "date");
  check(isCount(s.qCol) && isCount(s.aCol), where, "column number");
  check(isText(s.qName) && isText(s.aName), where, "column name");
  check(isCount(s.total), where, "number of questions");
  check(isCount(s.correct) && s.correct <= s.total, where, "number of correct answers");
  check(isPercent(s.percent), where, "percent");
  check(Array.isArray(s.missed) && s.missed.every(isCount), where, "list of missed cards");
  const out = {
    id: s.id, libraryId: s.libraryId, date: s.date, qCol: s.qCol, aCol: s.aCol, qName: s.qName, aName: s.aName,
    total: s.total, correct: s.correct, percent: s.percent, missed: s.missed,
  };
  // Quizzes saved before v0.7 have neither of these two (see stats.js for how they are read).
  if (s.kind !== undefined) {
    check(isKind(s.kind), where, "kind of quiz");
    out.kind = s.kind;
  }
  if (s.answers !== undefined) {
    check(Array.isArray(s.answers) && s.answers.every(isAnswer), where, "list of answers");
    out.answers = s.answers.map(cleanAnswer);
  }
  // Current versions save a `filters` list. Older ones saved a single `filter`, or null for none.
  if (s.filters !== undefined) {
    check(Array.isArray(s.filters) && s.filters.every(isFilter), where, "filter");
    out.filters = s.filters.map(cleanFilter);
  }
  if (s.filter !== undefined) {
    check(s.filter === null || isFilter(s.filter), where, "filter");
    out.filter = s.filter && cleanFilter(s.filter);
  }
  return out;
}

/**
 * Read the text of a backup file. Returns { libraries, sessions }, safe to save, or throws
 * an Error with a plain message when anything at all is wrong. A file without `sessions` is fine.
 */
export function parseBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { refuse(NOT_A_BACKUP); }
  if (!isObject(data) || data.version !== 1 || !Array.isArray(data.libraries)) refuse(NOT_A_BACKUP);
  const sessions = data.sessions ?? [];
  check(Array.isArray(sessions), "The file", "quiz history");
  return {
    libraries: data.libraries.map((l, i) => cleanLibrary(l, `Library ${i + 1}`)),
    sessions: sessions.map((s, i) => cleanSession(s, `Quiz result ${i + 1}`)),
  };
}

// ---------- When a backup is due ----------

const DUE_AFTER = 14 * 24 * 60 * 60 * 1000; // 14 days in milliseconds

/**
 * Is it time for a backup? `last` is the time of the last backup, or null when there is none.
 * Due means: there are quiz results that are in no backup, and the last backup is 14 days old
 * or more. Without any backup the oldest result is what counts. Returns { due }.
 */
export function backupStatus(last, sessions, now = Date.now()) {
  let oldestNew = null; // the oldest result made after the last backup
  for (const { date } of sessions) if ((last === null || date > last) && (oldestNew === null || date < oldestNew)) oldestNew = date;
  return { due: oldestNew !== null && now - (last ?? oldestNew) >= DUE_AFTER };
}
