/**
 * resume.js: the unfinished quiz, kept so it can be continued after an accidental refresh or a
 * closed tab. Pure functions only (tested in Node); db.js stores the text.
 *
 * The cards of a quiz are a "deck", [{ lib, opts, rowIdx }] (see stats.js). It can mix several
 * libraries, so what is stored is: the libraries with their settings (`parts`), and for each
 * card which part and row it is.
 *
 * What is stored is untrusted (other apps may share this address), so it is checked field by
 * field, and then against the libraries: a quiz is only continued when every card it was asking
 * is still in the same row under the same column names.
 *
 * Depends on: stats.js (cardKey). Exports: snapshot, readUnfinished, rebuildDeck
 */
import { cardKey } from "./stats.js";

const KINDS = ["quiz", "retry", "review"];

// One fingerprint per deck: it is needed again after every answer.
const prints = new WeakMap();

/** A short hash (FNV-1a) of the cards being asked, to notice that a library has changed. */
function fingerprint(deck) {
  let hash = 0x811c9dc5;
  for (const { lib, opts, rowIdx } of deck) {
    const text = cardKey(lib, opts, rowIdx);
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  }
  return hash >>> 0;
}

/** Everything needed to continue a quiz. `answers` is [{ rowIdx, picked, ok }] so far. */
export function snapshot(deck, kind, answers) {
  if (!prints.has(deck)) prints.set(deck, fingerprint(deck));
  const parts = [], partOf = new Map(); // library id -> position in `parts`
  const cards = deck.map(({ lib, opts: { qCol, aCol, filters, showCols }, rowIdx }) => {
    if (!partOf.has(lib.id)) partOf.set(lib.id, parts.push({ libraryId: lib.id, opts: { qCol, aCol, filters, showCols } }) - 1);
    return [partOf.get(lib.id), rowIdx];
  });
  return { kind, parts, cards, answers, check: prints.get(deck) };
}

const isIndex = (n) => Number.isInteger(n) && n >= 0;
const isIndexList = (list) => Array.isArray(list) && list.every(isIndex);
const isText = (t) => typeof t === "string";
const isFilter = (f) => isIndex(f?.col) && Array.isArray(f.values) && f.values.every(isText);
const isOpts = (o) => isIndex(o?.qCol) && isIndex(o.aCol)
  && (o.filters === undefined || (Array.isArray(o.filters) && o.filters.every(isFilter)))
  && (o.showCols === undefined || isIndexList(o.showCols));

/** The stored text as a snapshot, or null when there is none or any part of it is wrong. */
export function readUnfinished(text) {
  let s;
  try { s = JSON.parse(text); } catch { return null; }
  const ok = KINDS.includes(s?.kind)
    && Array.isArray(s.parts) && s.parts.every((p) => isText(p?.libraryId) && isOpts(p.opts))
    && Array.isArray(s.cards) && s.cards.length > 0 && s.cards.every((c) => isIndexList(c) && c.length === 2 && c[0] < s.parts.length)
    && Array.isArray(s.answers) && s.answers.length <= s.cards.length
    && s.answers.every((a, i) => a?.rowIdx === s.cards[i][1] && isText(a.picked) && typeof a.ok === "boolean");
  return ok ? s : null;
}

/**
 * The deck of the snapshot `s`, built from the saved libraries `libs` (entries may be
 * undefined). Null when a library is gone or no longer holds those cards.
 */
export function rebuildDeck(s, libs) {
  const parts = [];
  for (const { libraryId, opts } of s.parts) {
    const lib = libs.find((l) => l?.id === libraryId);
    if (!lib) return null;
    const columns = [opts.qCol, opts.aCol, ...(opts.showCols ?? []), ...(opts.filters ?? []).map((f) => f.col)];
    if (!columns.every((c) => c < lib.headers.length)) return null;
    parts.push({ lib, opts });
  }
  if (!s.cards.every(([p, row]) => row < parts[p].lib.rows.length)) return null;
  const deck = s.cards.map(([p, rowIdx]) => ({ ...parts[p], rowIdx }));
  return fingerprint(deck) === s.check ? deck : null;
}
