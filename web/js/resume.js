/**
 * resume.js: the unfinished quiz, kept so it can be continued after an accidental refresh or a
 * closed tab. Pure functions only (tested in Node); db.js stores the text.
 *
 * What is stored is untrusted (other apps may share this address), so it is checked field by
 * field, and then against the library: a quiz is only continued when every card it was asking
 * is still in the same row under the same column names.
 *
 * Depends on: stats.js (cardKey). Exports: snapshot, readUnfinished, fitsLibrary
 */
import { cardKey } from "./stats.js";

const KINDS = ["quiz", "retry", "review"];

// One fingerprint per list of cards: it is needed again after every answer.
const prints = new WeakMap();

/** A short hash (FNV-1a) of the cards being asked, to notice that a library has changed. */
function fingerprint(lib, opts, ids) {
  let hash = 0x811c9dc5;
  for (const id of ids) {
    const text = cardKey(lib, opts, id);
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  return hash >>> 0;
}

/** Everything needed to continue a quiz. `answers` is [{ rowIdx, picked, ok }] so far. */
export function snapshot(lib, opts, ids, kind, answers) {
  if (!prints.has(ids)) prints.set(ids, fingerprint(lib, opts, ids));
  const { qCol, aCol, filters, showCols } = opts;
  return { libraryId: lib.id, kind, opts: { qCol, aCol, filters, showCols }, ids, answers, check: prints.get(ids) };
}

const isIndex = (n) => Number.isInteger(n) && n >= 0;
const isIndexList = (list) => Array.isArray(list) && list.every(isIndex);
const isText = (t) => typeof t === "string";
const isFilter = (f) => isIndex(f?.col) && Array.isArray(f.values) && f.values.every(isText);

/** The stored text as a snapshot, or null when there is none or any part of it is wrong. */
export function readUnfinished(text) {
  let s;
  try { s = JSON.parse(text); } catch { return null; }
  const o = s?.opts;
  const ok = isText(s?.libraryId) && KINDS.includes(s.kind) && isIndexList(s.ids) && s.ids.length > 0
    && isIndex(o?.qCol) && isIndex(o.aCol)
    && (o.filters === undefined || (Array.isArray(o.filters) && o.filters.every(isFilter)))
    && (o.showCols === undefined || isIndexList(o.showCols))
    && Array.isArray(s.answers) && s.answers.length <= s.ids.length
    && s.answers.every((a, i) => a?.rowIdx === s.ids[i] && isText(a.picked) && typeof a.ok === "boolean");
  return ok ? s : null;
}

/** True when `lib` is there and still holds the cards of the snapshot `s`. */
export function fitsLibrary(s, lib) {
  if (!lib) return false;
  const { qCol, aCol, filters = [], showCols = [] } = s.opts;
  const columns = [qCol, aCol, ...showCols, ...filters.map((f) => f.col)];
  return columns.every((c) => c < lib.headers.length) && s.ids.every((id) => id < lib.rows.length)
    && fingerprint(lib, s.opts, s.ids) === s.check;
}
