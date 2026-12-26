/**
 * stats.js: what past quizzes say about scores and cards, and the sessions they are saved as.
 * A "deck" is the cards of one quiz, [{ lib, opts, rowIdx }]; they can come from several
 * libraries (Practise). Pure functions only (no DOM, no
 * storage), covered by tests/stats.test.mjs.
 *
 * Every session has a `kind`:
 *   quiz    a normal quiz. Only these count for averages, best score, trend and "last time".
 *   retry   the missed cards of a quiz, asked again. A much easier or harder set, so its
 *           percentage says nothing about the library as a whole.
 *   review  cards to review, chosen because they were wrong before.
 * All kinds count for the state of a card, because every answer shows what the user knows now:
 *   Known (right last time), To review (wrong last time) or Not asked yet.
 *
 * Sessions saved before v0.7 have no `kind` (they count as quiz) and no `answers`, only the
 * row numbers in `missed`.
 *
 * Depends on: engine.js (how cell texts are compared and cards are chosen).
 * Exports: kindOf, onlyQuizzes, latestQuiz, quizSummary, cardKey, savedAnswers, groupCards,
 *          studyColumns, libraryStates, reviewDeck, deckOf, deckSessions, knownGain,
 *          missedCards, filterSummary, categoryColumns, categoryStates, keepHistory
 */
import { key as cellKey, norm, findCards, guessColumns, columnsToShow, wrongColumns, columnValues, valueLabel, summarise } from "./engine.js";

// ---------- Scores ----------

/** The kind of a session: "quiz", "retry" or "review". */
export const kindOf = (session) => session.kind ?? "quiz";

/** Only the sessions whose score counts, in the order given. */
export const onlyQuizzes = (sessions) => sessions.filter((s) => kindOf(s) === "quiz");

/** The newest session of kind "quiz", or null when there is none. */
export const latestQuiz = (sessions) => onlyQuizzes(sessions).reduce((latest, s) => (!latest || s.date > latest.date ? s : latest), null);

/** { count, average, best } over the quizzes. Average and best are null when there is no quiz. */
export function quizSummary(sessions) {
  const percents = onlyQuizzes(sessions).map((s) => s.percent);
  const count = percents.length;
  if (!count) return { count, average: null, best: null };
  return {
    count,
    average: Math.round(percents.reduce((sum, p) => sum + p, 0) / count),
    best: percents.reduce((best, p) => Math.max(best, p), 0),
  };
}

// ---------- Answers and card states ----------

/**
 * A text that identifies a card by its content: column names, question and answer. Unlike a
 * row number it still fits after rows move or a library is replaced.
 * Case is ignored in the cells, as in findCards(), but not in the column names: "A" and "a"
 * can be two different columns. JSON keeps the four parts apart whatever they contain.
 */
export function cardKey(lib, { qCol, aCol }, rowIdx) {
  const row = lib.rows[rowIdx];
  return JSON.stringify([norm(lib.headers[qCol]), norm(lib.headers[aCol]), cellKey(row[qCol]), cellKey(row[aCol])]);
}

/** The answers of a finished quiz, [{ rowIdx, ok, picked }], in the form a session stores: [{ key, ok, picked }]. */
export const savedAnswers = (lib, opts, answers) => answers.map(({ rowIdx, ok, picked }) => ({ key: cardKey(lib, opts, rowIdx), ok, picked }));

/**
 * What one session says about cards: [{ key, ok }].
 * An old session gives only its missed cards. The rest are left out: it does not say which
 * other cards were asked. It is ignored if its columns or rows are no longer in the library.
 * That cannot detect other rows under the same headings, so whatever replaces the rows of a
 * library must first call keepHistory().
 */
function sessionAnswers(lib, session) {
  if (session.answers) return session.answers;
  const { qCol, aCol, qName, aName } = session;
  if (lib.headers[qCol] !== qName || lib.headers[aCol] !== aName) return [];
  return session.missed.filter((row) => row < lib.rows.length).map((row) => ({ key: cardKey(lib, session, row), ok: false }));
}

/**
 * Sort cards by state. opts: { qCol, aCol }. `ids` are the row indexes to sort, usually from
 * findCards(). `sessions` may be in any order; those of other libraries are ignored.
 * Returns { known, review, unasked }: three lists of row indexes, each in the order of `ids`.
 */
export function groupCards(lib, opts, ids, sessions) {
  const last = new Map(); // card key -> was the most recent answer right?
  const oldestFirst = sessions.filter((s) => s.libraryId === lib.id).sort((a, b) => a.date - b.date);
  for (const s of oldestFirst) for (const { key, ok } of sessionAnswers(lib, s)) last.set(key, ok);

  const groups = { known: [], review: [], unasked: [] };
  for (const id of ids) {
    const ok = last.get(cardKey(lib, opts, id));
    groups[ok === undefined ? "unasked" : ok ? "known" : "review"].push(id);
  }
  return groups;
}

// ---------- Studying a whole library ----------

/**
 * The question and answer columns of a library: the saved choice, otherwise the guess. A wrong
 * column (see wrongColumns), which 0.8.0 could save, counts as no choice.
 */
export function studyColumns(headers, saved) {
  const guess = guessColumns(headers), hidden = wrongColumns(headers);
  const column = (value, other) => (Number.isInteger(value) && value >= 0 && value < headers.length && !hidden.includes(value) ? value : other);
  const qCol = column(saved.qCol, guess.qCol), aCol = column(saved.aCol, guess.aCol);
  // Replacing one side can give the column the other side already uses. Then neither choice is kept.
  const replaced = hidden.includes(saved.qCol) || hidden.includes(saved.aCol);
  return replaced && qCol === aCol ? guess : { qCol, aCol };
}

/** { opts, known, review, unasked } of every card a library can ask. `saved` is its setup choices. */
export function libraryStates(lib, saved, sessions) {
  const opts = studyColumns(lib.headers, saved);
  return { opts, ...groupCards(lib, opts, findCards(lib, opts).ids, sessions) };
}

/** The cards of one library as a deck, in the order of `ids`. */
export const deckOf = (lib, opts, ids) => ids.map((rowIdx) => ({ lib, opts, rowIdx }));

/**
 * Every card to review, as one deck (not shuffled). `studied` is a list of { lib, saved, states }:
 * a library, its saved setup choices and its libraryStates(), which the caller has already
 * worked out for its bar (for a very large library that is not free).
 */
export const reviewDeck = (studied) => studied.flatMap(({ lib, saved, states: { opts, review } }) => {
  const showCols = columnsToShow(lib.headers.length, saved.show, opts.qCol, opts.aCol, wrongColumns(lib.headers));
  return deckOf(lib, { ...opts, showCols }, review);
});

// ---------- A finished quiz ----------

/**
 * The sessions to save for a finished quiz, one per library in the deck. `answers` is
 * [{ rowIdx, ok, picked }] in the order of the deck. `newId` makes a unique id.
 */
export function deckSessions(deck, answers, kind, date, newId) {
  const perLib = new Map(); // library id -> { lib, opts, answers }
  answers.forEach((answer, i) => {
    const { lib, opts } = deck[i];
    if (!perLib.has(lib.id)) perLib.set(lib.id, { lib, opts, answers: [] });
    perLib.get(lib.id).answers.push(answer);
  });
  return [...perLib.values()].map(({ lib, opts, answers: own }) => ({
    id: newId(), libraryId: lib.id, date, kind,
    qCol: opts.qCol, aCol: opts.aCol, qName: lib.headers[opts.qCol], aName: lib.headers[opts.aCol],
    // The filters used, with column names (not indexes) so history stays readable.
    filters: (opts.filters ?? []).map((f) => ({ col: lib.headers[f.col], values: f.values })),
    ...summarise(own), // total, correct, percent, missed
    answers: savedAnswers(lib, opts, own),
  }));
}

/**
 * How many more cards are Known because of `session`: negative when more were lost than gained.
 * `sessions` are the library's sessions including that one.
 */
export function knownGain(lib, opts, sessions, session) {
  const { ids } = findCards(lib, opts);
  const known = (list) => groupCards(lib, opts, ids, list).known.length;
  return known(sessions) - known(sessions.filter((s) => s.id !== session.id));
}

// ---------- Past quizzes ----------

/**
 * The missed cards of a saved session, found in the library as it is now. Returns
 * { opts: { qCol, aCol }, cards: [{ rowIdx, picked }], gone }. `picked` is "" when it was never
 * saved; `gone` counts missed cards that are no longer in the library.
 */
export function missedCards(lib, session) {
  const opts = { qCol: lib.headers.indexOf(session.qName), aCol: lib.headers.indexOf(session.aName) };
  const missed = session.answers ? session.answers.filter((a) => !a.ok) : null;
  const total = missed ? missed.length : session.missed.length;
  let cards = [];
  if (opts.qCol >= 0 && opts.aCol >= 0) {
    if (missed) {
      const rows = new Map(); // card key -> first row that has it
      lib.rows.forEach((_, i) => {
        const k = cardKey(lib, opts, i);
        if (!rows.has(k)) rows.set(k, i);
      });
      cards = missed.filter((a) => rows.has(a.key)).map((a) => ({ rowIdx: rows.get(a.key), picked: a.picked }));
    } else if (opts.qCol === session.qCol && opts.aCol === session.aCol) {
      cards = session.missed.filter((row) => row < lib.rows.length).map((rowIdx) => ({ rowIdx, picked: "" }));
    }
  }
  return { opts, cards, gone: total - cards.length };
}

/**
 * The filter values of a session in one short line: at most `max` of them, then "and 12 more".
 * "" when it had no filter. Versions before v0.7 saved one `filter` instead of a list.
 */
export function filterSummary(session, max = 3) {
  const list = session.filters ?? (session.filter ? [session.filter] : []);
  const values = list.flatMap((f) => f.values.map((v) => valueLabel(f.col, v)));
  const more = values.length - max;
  return values.slice(0, max).join(", ") + (more > 0 ? ` and ${more} more` : "");
}

// ---------- Progress by category ----------

const MAX_CATEGORIES = 60; // more bars than this are too long to read

/** The columns that can group cards: those with 2 to 60 different values, except wrong columns. */
export function categoryColumns(lib) {
  const hidden = wrongColumns(lib.headers);
  return lib.headers.map((_, c) => c).filter((c) => {
    if (hidden.includes(c)) return false;
    const n = columnValues(lib, c).length;
    return n >= 2 && n <= MAX_CATEGORIES;
  });
}

/**
 * Card states for each value of column `col`: [{ value, known, review, unasked }] with numbers,
 * in the order the values appear in the library; blank cells ("") come last.
 */
export function categoryStates(lib, opts, ids, sessions, col) {
  const bars = new Map([...columnValues(lib, col), ""].map((value) => [cellKey(value), { value, known: 0, review: 0, unasked: 0 }]));
  for (const [state, rows] of Object.entries(groupCards(lib, opts, ids, sessions))) {
    for (const row of rows) bars.get(cellKey(lib.rows[row][col]))[state]++;
  }
  return [...bars.values()].filter((b) => b.known + b.review + b.unasked > 0);
}

// ---------- Replacing a library's cards ----------

/**
 * Call before the rows of a library are replaced. Sessions saved before v0.7 name their missed
 * cards by row number, which would then point at other cards. This returns copies of those
 * sessions with `answers` worked out from the old rows; sessions that have answers already are
 * not returned. `picked` is "" because it was never saved.
 */
export const keepHistory = (oldLib, sessions) => sessions.filter((s) => !s.answers)
  .map((s) => ({ ...s, answers: sessionAnswers(oldLib, s).map((a) => ({ ...a, picked: "" })) }));
