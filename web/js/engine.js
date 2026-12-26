/**
 * engine.js: the quiz logic. Pure functions only.
 *
 * No DOM, no storage, no network. Because of that, this file runs unchanged in the
 * browser and in Node, and it is covered by tests/engine.test.mjs. Keep it that way:
 * anything that touches the page belongs in a view, anything that saves data in db.js.
 *
 * Vocabulary used across the project:
 *   library  = { id, name, headers: string[], rows: string[][], createdAt }
 *              one imported spreadsheet. rows[r][c] is the cell in row r, column c.
 *   wrong column = an optional column headed "wrong 1", "wrong 2"...: a card's own wrong answers.
 *   card     = one row of a library (referred to by its row index, "rowIdx").
 *   qCol/aCol = the column indexes chosen as question and answer.
 *
 * Exports: norm, key, shuffle, normalizeTable, wrongColumns, guessColumns, guessedByName, questionCount,
 *          savedCount, questionsToAsk, columnValues, filterValues, valueLabel, findCards, selectCards, buildQuestion, columnsToShow,
 *          isCorrect, summarise, questionSize, quizKey
 */

/** Cell value to trimmed text. Numbers, dates and blanks all become strings. */
export const norm = (v) => String(v ?? "").trim();

/** Comparison key: answers match regardless of case and surrounding spaces. */
export const key = (v) => norm(v).toLowerCase();

/**
 * Fisher-Yates shuffle. Returns a new array and leaves the input alone.
 * `rng` is injectable (default Math.random) so tests can use a fixed sequence.
 */
export function shuffle(arr, rng = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Turn a raw 2D grid (first row = column names) into a library table { headers, rows, warnings }.
 * Copes with real-world spreadsheets: blank lines are dropped, short rows are padded, blank
 * headings become "Column N", repeated headings become "Name (2)", "Name (3)", and a column
 * with neither a heading nor data is dropped. `warnings` lists, in plain words, what the user
 * should check. Throws a readable Error when there is nothing usable to import.
 */
export function normalizeTable(grid) {
  // Row numbers are taken before blank lines are dropped, so warnings match the spreadsheet.
  const filled = (grid || []).map((cells, i) => ({ cells, line: i + 1 })).filter((r) => r.cells.some((c) => norm(c) !== ""));
  if (filled.length < 2) throw new Error("The file needs a row of column names and at least one row of data.");
  const [head, ...body] = filled;

  // Widest row decides the column count. A loop is used instead of Math.max(...rows):
  // spreading 100k+ items overflows the call stack.
  let width = 0;
  const hasData = [];
  for (const { cells } of filled) if (cells.length > width) width = cells.length;
  for (const { cells } of body) cells.forEach((c, i) => { if (norm(c) !== "") hasData[i] = true; });
  const kept = Array.from({ length: width }, (_, i) => i).filter((i) => norm(head.cells[i]) !== "" || hasData[i]);

  const used = new Set();
  const headers = kept.map((i) => uniqueName(norm(head.cells[i]) || `Column ${i + 1}`, used));
  const rows = body.map((r) => kept.map((i) => norm(r.cells[i])));
  return { headers, rows, warnings: tableWarnings(head, body, headers, rows) };
}

/** `name`, or "name (2)", "name (3)"... if it is taken. Adds the result to `used`. */
function uniqueName(name, used) {
  let unique = name;
  for (let n = 2; used.has(unique); n++) unique = `${name} (${n})`;
  used.add(unique);
  return unique;
}

/** "2 rows have X (first: row 4)." for the spreadsheet row numbers in `lines`, or null if none. */
function rowWarning(lines, one, many) {
  if (!lines.length) return null;
  return `${lines.length} ${lines.length === 1 ? `row ${one}` : `rows ${many}`} (first: row ${lines[0]}).`;
}

/** Warnings about rows that do not fit the headings, or have nothing to answer with. */
function tableWarnings(head, body, headers, rows) {
  // Empty cells after the last heading are only padding (Excel writes trailing commas).
  let named = head.cells.length;
  while (named > 0 && norm(head.cells[named - 1]) === "") named--;
  const fewer = body.filter((r) => r.cells.length < named).map((r) => r.line);
  const more = body.filter((r) => r.cells.some((c, i) => i >= named && norm(c) !== "")).map((r) => r.line);

  // No answer column is chosen yet, so check the one the setup screen will pre-pick.
  const { aCol } = guessColumns(headers);
  const unanswered = headers.length > 1 ? body.filter((_, i) => rows[i][aCol] === "").map((r) => r.line) : [];
  const column = `nothing in "${headers[aCol]}", the likely answer column`;

  return [
    rowWarning(fewer, "has fewer cells than the headings", "have fewer cells than the headings"),
    rowWarning(more, "has more cells than the headings", "have more cells than the headings"),
    rowWarning(unanswered, `has ${column}`, `have ${column}`),
  ].filter(Boolean);
}

// ---------- Columns with a card's own wrong answers ----------

/**
 * The indexes of the wrong columns: those whose whole heading is "wrong", a space and a number,
 * in any letter case. They are optional, and only ever used as answer options. When no other
 * column exists they are ordinary columns, because there would be nothing left to ask.
 */
export function wrongColumns(headers) {
  const found = headers.flatMap((heading, i) => (/^wrong [0-9]+$/i.test(norm(heading)) ? [i] : []));
  return found.length < headers.length ? found : [];
}

/**
 * The wrong columns that fit the answer column `aCol`. They were written for the answer that
 * guessColumns() finds; for any other column (question and answer swapped) there are none.
 */
const wrongColumnsFor = (headers, aCol) => (aCol === guessColumns(headers).aCol ? wrongColumns(headers) : []);

/** A card's own usable wrong answers: not empty, not repeated, and not in `right` (a Set of answer keys). */
function ownWrongAnswers(row, columns, right) {
  const own = new Map(); // answer key -> text; the first spelling is kept
  for (const c of columns) {
    const k = key(row[c]);
    if (k !== "" && !right.has(k) && !own.has(k)) own.set(k, norm(row[c]));
  }
  return [...own.values()];
}

// ---------- Setup defaults ----------

// Common headings for the two sides of a flashcard, most likely first.
const QUESTION_NAMES = ["question", "term", "word", "front"];
const ANSWER_NAMES = ["answer", "definition", "meaning", "back"];

/**
 * Guess the question and answer columns from the headings. Returns { qCol, aCol }.
 * Only a whole heading counts, in any letter case ("Question number" is not a question).
 * A side without a known name keeps its default: first column for the question, second for
 * the answer. Wrong columns are passed over, as if they were not there.
 * This pre-fills the setup screen and says which answers the wrong columns belong to; no
 * heading is ever required.
 */
export function guessColumns(headers) {
  const hidden = wrongColumns(headers);
  const columns = headers.map((_, i) => i).filter((i) => !hidden.includes(i));
  const names = columns.map((i) => key(headers[i])); // from here on, positions in `columns`
  const find = (known) => known.map((name) => names.indexOf(name)).find((i) => i >= 0);
  const q = find(QUESTION_NAMES), a = find(ANSWER_NAMES);
  let qCol = q ?? 0;
  let aCol = a ?? Math.min(1, names.length - 1);
  if (qCol === aCol && names.length > 1) {
    // One side was found where the other side's default is: move the side that was not found.
    if (a === undefined) aCol = qCol + 1 < names.length ? qCol + 1 : 0;
    else qCol = aCol + 1 < names.length ? aCol + 1 : 0;
  }
  return { qCol: columns[qCol], aCol: columns[aCol] };
}

/** The typed number of questions as a whole number, or `lastValid` if it is empty or not 1 or more. */
export function questionCount(typed, lastValid) {
  const n = Math.floor(Number(typed));
  return Number.isFinite(n) && n >= 1 ? n : lastValid;
}

/** True when a heading was recognised by guessColumns(), so the guess is more than "the first two". */
export const guessedByName = (headers) => headers.some((h) => QUESTION_NAMES.includes(key(h)) || ANSWER_NAMES.includes(key(h)));

/** A wanted number of questions: "all" or a whole number. `fallback` when `value` is neither. */
export const savedCount = (value, fallback) => (value === "all" ? "all" : questionCount(value, fallback));

/** How many questions are really asked when `wanted` (a number or "all") meets `available` cards. */
export const questionsToAsk = (wanted, available) => (wanted === "all" ? available : Math.min(wanted, available));

// ---------- Column values ----------

// Distinct values per column, cached per library object. Without the cache every
// question would rescan every row, which is slow for libraries with 100k+ rows.
// Libraries are never changed after import, so the cache never goes stale.
const valueCache = new WeakMap();

/** Distinct, non-empty values of one column in first-seen order (case-insensitive). */
export function columnValues(lib, col) {
  let perLib = valueCache.get(lib);
  if (!perLib) valueCache.set(lib, (perLib = new Map()));
  if (perLib.has(col)) return perLib.get(col);

  const seen = new Set();
  const out = [];
  for (const r of lib.rows) {
    const v = r[col];
    const k = key(v);
    if (k !== "" && !seen.has(k)) {
      seen.add(k);
      out.push(v);
    }
  }
  perLib.set(col, out);
  return out;
}

/** The values a filter on this column can offer: columnValues(), plus "" when it has blank cells. */
export function filterValues(lib, col) {
  const values = columnValues(lib, col);
  return lib.rows.some((r) => key(r[col]) === "") ? [...values, ""] : values;
}

/** How a filter value is shown. A blank cell reads "No <column>", because "" would show nothing. */
export const valueLabel = (columnName, value) => (norm(value) === "" ? `No ${columnName}` : value);

// ---------- Choosing cards ----------

// All right answers per question text, cached per library object and column pair, for the
// same reason as valueCache: scanning every row for every question would be slow.
const answerCache = new WeakMap();

/** Map of question key to the Set of answer keys that are right for it anywhere in the library. */
function answersByQuestion(lib, qCol, aCol) {
  let perLib = answerCache.get(lib);
  if (!perLib) answerCache.set(lib, (perLib = new Map()));
  const pair = `${qCol},${aCol}`;
  if (perLib.has(pair)) return perLib.get(pair);

  const index = new Map();
  for (const r of lib.rows) {
    const q = key(r[qCol]), a = key(r[aCol]);
    if (q === "" || a === "") continue;
    const answers = index.get(q);
    if (answers) answers.add(a);
    else index.set(q, new Set([a]));
  }
  perLib.set(pair, index);
  return index;
}

/**
 * Find every card that a quiz with these settings can ask, in spreadsheet order.
 * opts: { qCol, aCol, filters? }
 *  - rows with an empty question or empty answer are skipped
 *  - `filters` is a list of { col, values }. A card is used only if it passes EVERY filter
 *    ("match all"): its value in column `col` must be one of `values` (case-insensitive).
 *    Within one filter any listed value is accepted, and "" stands for a blank cell.
 *    A filter with no values is ignored.
 *    Example: [{ col: 2, values: ["Europe", "Asia"] }, { col: 3, values: ["Spanish"] }]
 *    means "continent is Europe or Asia, AND language is Spanish".
 *  - cards without a single fair wrong option, their own or from the answer column, are
 *    skipped: a choice of one is not a question
 *  - cards with the same question and the same answer are used once (the first one that matches)
 * Returns { ids, complete, matching }: the row indexes, how many rows had both a question and
 * an answer, and how many of those passed the filters. The counts explain an empty result.
 */
export function findCards(lib, opts) {
  const { qCol, aCol, filters = [] } = opts;
  // Pre-compute each filter's allowed set once instead of for every row.
  const active = filters
    .filter((f) => f.values?.length)
    .map((f) => ({ col: f.col, allowed: new Set(f.values.map(key)) }));
  const answers = answersByQuestion(lib, qCol, aCol);
  const answerCount = columnValues(lib, aCol).length;
  const ownColumns = wrongColumnsFor(lib.headers, aCol);
  const asked = new Map(); // question key -> Set of answer keys already in `ids`
  const ids = [];
  let complete = 0, matching = 0;

  lib.rows.forEach((r, idx) => {
    const q = key(r[qCol]), a = key(r[aCol]);
    if (q === "" || a === "") return;
    complete++;
    if (!active.every((f) => f.allowed.has(key(r[f.col])))) return;
    matching++;
    // Every answer in the column is right for this question, so only the card itself can have a wrong option.
    const right = answers.get(q);
    if (right.size >= answerCount && !ownWrongAnswers(r, ownColumns, right).length) return;
    const used = asked.get(q);
    if (used?.has(a)) return;
    if (used) used.add(a);
    else asked.set(q, new Set([a]));
    ids.push(idx);
  });
  return { ids, complete, matching };
}

/**
 * Choose which cards (row indexes) a quiz will ask about, in random order.
 * opts: the same as for findCards(), plus `count`: at most this many cards are returned.
 * With `ids`, the cards are taken from that list instead (for example the cards to review).
 */
export function selectCards(lib, opts, rng = Math.random) {
  return shuffle(opts.ids ?? findCards(lib, opts).ids, rng).slice(0, Math.max(0, opts.count));
}

// ---------- Questions and scores ----------

/**
 * Build one multiple-choice question for the card at `rowIdx`.
 * Wrong options ("distractors") are the card's own wrong answers (a random pick when it has too
 * many), then other distinct values from the same answer column to fill the gap. A value
 * that is a right answer to the same question text on any other row is never offered: the user
 * could pick it, be right, and be marked wrong. There may be fewer than `choices` options.
 * Returns { rowIdx, question, correct, options }.
 */
export function buildQuestion(lib, rowIdx, opts, rng = Math.random) {
  const { qCol, aCol, choices = 4 } = opts;
  const row = lib.rows[rowIdx];
  const correct = norm(row[aCol]);
  const all = columnValues(lib, aCol);
  const right = answersByQuestion(lib, qCol, aCol).get(key(row[qCol])) ?? new Set([key(correct)]);

  const own = shuffle(ownWrongAnswers(row, wrongColumnsFor(lib.headers, aCol), right), rng).slice(0, choices - 1);
  const gap = choices - 1 - own.length;
  const taken = new Set([...right, ...own.map(key)]); // may not be used to fill the gap

  // Big column: sample at random instead of shuffling every value for every question.
  // The Map keeps the picks unique.
  const picked = new Map();
  if (all.length > 50) {
    for (let tries = 0; picked.size < gap && tries < 200; tries++) {
      const v = all[Math.floor(rng() * all.length)];
      if (!taken.has(key(v))) picked.set(key(v), v);
    }
  }
  // Small column, or a big one where nearly every value is a right answer so that sampling
  // did not find enough: shuffle all the wrong values and take what we need.
  const fill = picked.size === gap ? [...picked.values()]
    : shuffle(all.filter((v) => !taken.has(key(v))), rng).slice(0, gap);
  const options = shuffle([correct, ...own, ...fill], rng);
  return { rowIdx, question: norm(row[qCol]), correct, options };
}

/**
 * Which columns to show on the card after an answer.
 * `show` is the user's saved choice (array of column indexes), or null for "all".
 * The question and answer columns are always included, indexes outside the library
 * (for example from an older save) are ignored, and spreadsheet column order is kept.
 * `hidden` columns (see wrongColumns) are left out even when `show` has them.
 */
export function columnsToShow(nCols, show, qCol, aCol, hidden = []) {
  const set = new Set(Array.isArray(show) ? show : Array.from({ length: nCols }, (_, i) => i));
  for (const c of hidden) set.delete(c);
  set.add(qCol);
  set.add(aCol);
  return [...set].filter((i) => Number.isInteger(i) && i >= 0 && i < nCols).sort((a, b) => a - b);
}

/** Is the picked option the right answer? Case and spacing are ignored. */
export const isCorrect = (q, picked) => key(q.correct) === key(picked);

/**
 * Summarise a finished quiz. `answers` is [{ rowIdx, ok }, ...].
 * Returns { total, correct, percent, missed } where `missed` lists the row indexes
 * answered wrongly (used by "Retry missed").
 */
export function summarise(answers) {
  const total = answers.length;
  const correct = answers.filter((a) => a.ok).length;
  return {
    total,
    correct,
    percent: total ? Math.round((correct / total) * 100) : 0,
    missed: answers.filter((a) => !a.ok).map((a) => a.rowIdx),
  };
}


// ---------- Quiz screen ----------

/** How large a question is written: "large", "medium" or "small", so a long one leaves room for the card. */
export const questionSize = (text) => (text.length <= 60 ? "large" : text.length <= 140 ? "medium" : "small");

const TYPING = ["INPUT", "SELECT", "TEXTAREA"];
const ENTER_WORKS = ["BUTTON", "A", "SUMMARY"]; // the browser already presses these on Enter

/**
 * What a key press means during a quiz. `e` is the keydown event; `count` the number of options.
 * Returns { pick: index } for keys 1 to 4, "next" to continue, "block" when the browser's own
 * action must be stopped, or null to leave the key alone.
 */
export function quizKey(e, { count, answered }) {
  const target = e.target ?? {};
  if (e.ctrlKey || e.altKey || e.metaKey || TYPING.includes(target.tagName) || target.isContentEditable) return null;
  if (e.key === "Enter") {
    // A held Enter would press each new "Next question" button and skip through the cards.
    if (e.repeat) return "block";
    return answered && !ENTER_WORKS.includes(target.tagName) ? "next" : null;
  }
  const n = /^[1-9]$/.test(e.key) ? Number(e.key) : 0;
  return n && n <= count && !answered && !e.repeat ? { pick: n - 1 } : null;
}
