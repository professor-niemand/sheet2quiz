/**
 * stats.js: what past quizzes say about scores and cards. Pure functions only (no DOM, no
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
 * Depends on: engine.js (how cell texts are compared).
 * Exports: kindOf, onlyQuizzes, latestQuiz, quizSummary, cardKey, savedAnswers, groupCards,
 *          keepHistory
 */
import { key as cellKey, norm } from "./engine.js";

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

// ---------- Replacing a library's cards ----------

/**
 * Call before the rows of a library are replaced. Sessions saved before v0.7 name their missed
 * cards by row number, which would then point at other cards. This returns copies of those
 * sessions with `answers` worked out from the old rows; sessions that have answers already are
 * not returned. `picked` is "" because it was never saved.
 */
export const keepHistory = (oldLib, sessions) => sessions.filter((s) => !s.answers)
  .map((s) => ({ ...s, answers: sessionAnswers(oldLib, s).map((a) => ({ ...a, picked: "" })) }));
