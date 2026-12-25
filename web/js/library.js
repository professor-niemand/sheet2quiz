/**
 * library.js: how libraries are listed: their tile, their order, search, and dates in words.
 * Pure functions only (no DOM, no storage), covered by tests/library.test.mjs.
 *
 * Exports: TILE_COLOURS, tileLetters, tileColour, lastUsed, sortByUse, searchLibraries,
 *          daysAgo, dayText
 */

// ---------- The tile that marks a library ----------

export const TILE_COLOURS = 6; // the stylesheet has the classes tile-1 to tile-6

/**
 * One or two letters for a library's tile: the initials of the first and last word, or the
 * first two letters of a single word. "?" when the name has no letters or digits.
 */
export function tileLetters(name) {
  const words = name.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  if (!words.length) return "?";
  // Spread, not slice(): some letters take two places in a JavaScript string.
  const first = [...words[0]], last = [...words[words.length - 1]];
  return words.length > 1 ? (first[0] + last[0]).toUpperCase() : first[0].toUpperCase() + (first[1] ?? "");
}

/** The tile colour of a library, 1 to TILE_COLOURS. Worked out from its id, so it never changes. */
export function tileColour(id) {
  let hash = 0;
  for (const c of id) hash = (hash * 31 + c.codePointAt(0)) >>> 0; // >>> 0 keeps it a positive 32-bit number
  return (hash % TILE_COLOURS) + 1;
}

// ---------- Order and search ----------

/** Map of library id to the date of its newest session, of any kind. */
export function lastUsed(sessions) {
  const used = new Map();
  for (const { libraryId, date } of sessions) if (!(used.get(libraryId) >= date)) used.set(libraryId, date);
  return used;
}

/** The libraries, most recently used first. Importing one counts as using it. */
export function sortByUse(libs, sessions) {
  const used = lastUsed(sessions);
  const when = (lib) => Math.max(lib.createdAt, used.get(lib.id) ?? lib.createdAt);
  return libs.slice().sort((a, b) => when(b) - when(a));
}

/** Text without accents and capitals, so "elan" finds "Élan". */
const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** The libraries whose name contains `text`, in the order given. */
export const searchLibraries = (libs, text) => libs.filter((lib) => plain(lib.name).includes(plain(text)));

// ---------- Dates in words ----------

/** How many calendar days `ts` lies before `now`: 0 for today, 1 for yesterday, however late it was. */
export function daysAgo(ts, now = Date.now()) {
  const midnight = (t) => new Date(t).setHours(0, 0, 0, 0);
  return Math.round((midnight(now) - midnight(ts)) / 86400000); // rounded: a clock change makes a day 23 or 25 hours
}

/** "Today", "Yesterday", or a short date such as "20 Dec", with the year when it is another one. */
export function dayText(ts, now = Date.now()) {
  const days = daysAgo(ts, now);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  const sameYear = new Date(ts).getFullYear() === new Date(now).getFullYear();
  return new Date(ts).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}
