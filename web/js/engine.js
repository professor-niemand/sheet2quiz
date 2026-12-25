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
 *   card     = one row of a library (referred to by its row index, "rowIdx").
 *   qCol/aCol = the column indexes chosen as question and answer.
 *
 * Exports: norm, shuffle, normalizeTable, guessColumns, questionCount, columnValues,
 *          filterValues, valueLabel, findCards, selectCards, buildQuestion, columnsToShow,
 *          isCorrect, summarise
 */

/** Cell value to trimmed text. Numbers, dates and blanks all become strings. */
export const norm = (v) => String(v ?? "").trim();

/** Comparison key: answers match regardless of case and surrounding spaces. */
const key = (v) => norm(v).toLowerCase();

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
 * Turn a raw 2D grid (first row = column names) into a library table.
 * Copes with real-world spreadsheets: blank lines are dropped, short rows are padded,
 * blank headings become "Column N" and repeated headings become "Name (2)".
 * Throws a readable Error when there is nothing usable to import.
 */
export function normalizeTable(grid) {
  const rows2d = (grid || []).filter((r) => r.some((c) => norm(c) !== ""));
  if (rows2d.length < 2) throw new Error("The file needs a row of column names and at least one row of data.");

  // Widest row decides the column count. A loop is used instead of Math.max(...rows):
  // spreading 100k+ items overflows the call stack.
  let width = 0;
  for (const r of rows2d) if (r.length > width) width = r.length;

  const seen = new Map(); // heading -> how many times we have used it
  const headers = Array.from({ length: width }, (_, i) => {
    const h = norm(rows2d[0][i]) || `Column ${i + 1}`;
    const n = (seen.get(h) || 0) + 1;
    seen.set(h, n);
    return n > 1 ? `${h} (${n})` : h;
  });
  const rows = rows2d.slice(1).map((r) => headers.map((_, i) => norm(r[i])));
  return { headers, rows };
}

// ---------- Setup defaults ----------

// Common headings for the two sides of a flashcard, most likely first.
const QUESTION_NAMES = ["question", "term", "word", "front"];
const ANSWER_NAMES = ["answer", "definition", "meaning", "back"];

/**
 * Guess the question and answer columns from the headings. Returns { qCol, aCol }.
 * Only a whole heading counts, in any letter case ("Question number" is not a question).
 * A side without a known name keeps its default: first column for the question, second for
 * the answer. This only pre-fills the setup screen; no heading is ever required.
 */
export function guessColumns(headers) {
  const names = headers.map(key);
  const find = (known) => known.map((name) => names.indexOf(name)).find((i) => i >= 0);
  const q = find(QUESTION_NAMES), a = find(ANSWER_NAMES);
  let qCol = q ?? 0;
  let aCol = a ?? Math.min(1, headers.length - 1);
  if (qCol === aCol && headers.length > 1) {
    // One side was found where the other side's default is: move the side that was not found.
    if (a === undefined) aCol = qCol + 1 < headers.length ? qCol + 1 : 0;
    else qCol = aCol + 1 < headers.length ? aCol + 1 : 0;
  }
  return { qCol, aCol };
}

/** The typed number of questions as a whole number, or `lastValid` if it is empty or not 1 or more. */
export function questionCount(typed, lastValid) {
  const n = Math.floor(Number(typed));
  return Number.isFinite(n) && n >= 1 ? n : lastValid;
}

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
 *  - cards without a single fair wrong option are skipped: a choice of one is not a question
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
  const asked = new Map(); // question key -> Set of answer keys already in `ids`
  const ids = [];
  let complete = 0, matching = 0;

  lib.rows.forEach((r, idx) => {
    const q = key(r[qCol]), a = key(r[aCol]);
    if (q === "" || a === "") return;
    complete++;
    if (!active.every((f) => f.allowed.has(key(r[f.col])))) return;
    matching++;
    // Every answer in the column is right for this question, so no wrong option exists.
    if (answers.get(q).size >= answerCount) return;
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
 */
export function selectCards(lib, opts, rng = Math.random) {
  return shuffle(findCards(lib, opts).ids, rng).slice(0, Math.max(0, opts.count));
}

// ---------- Questions and scores ----------

/**
 * Build one multiple-choice question for the card at `rowIdx`.
 * Wrong options ("distractors") are other distinct values from the same answer column. A value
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

  // Big column: sample at random instead of shuffling every value for every question.
  // The Map keeps the picks unique.
  const picked = new Map();
  if (all.length > 50) {
    for (let tries = 0; picked.size < choices - 1 && tries < 200; tries++) {
      const v = all[Math.floor(rng() * all.length)];
      if (!right.has(key(v))) picked.set(key(v), v);
    }
  }
  // Small column, or a big one where nearly every value is a right answer so that sampling
  // did not find enough: shuffle all the wrong values and take what we need.
  const distractors = picked.size === choices - 1 ? [...picked.values()]
    : shuffle(all.filter((v) => !right.has(key(v))), rng).slice(0, choices - 1);
  const options = shuffle([correct, ...distractors], rng);
  return { rowIdx, question: norm(row[qCol]), correct, options };
}

/**
 * Which columns to show on the card after an answer.
 * `show` is the user's saved choice (array of column indexes), or null for "all".
 * The question and answer columns are always included, indexes outside the library
 * (for example from an older save) are ignored, and spreadsheet column order is kept.
 */
export function columnsToShow(nCols, show, qCol, aCol) {
  const set = new Set(Array.isArray(show) ? show : Array.from({ length: nCols }, (_, i) => i));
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
