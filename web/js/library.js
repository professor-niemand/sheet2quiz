/**
 * library.js: how libraries are listed (tile, order, search, dates in words), and how a library
 * with the same name as another is named or updated.
 * Pure functions only (no DOM, no storage), covered by tests/library.test.mjs.
 *
 * Exports: TILE_COLOURS, tileLetters, tileColour, lastUsed, sortByUse, searchLibraries,
 *          daysAgo, dayText, findSameName, freeName, remapChoices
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

// ---------- Same names and updates ----------

/** How names are compared: letter case and outer spaces do not make two libraries different. */
const sameAs = (name) => name.trim().toLowerCase();

/** The library called `name`, or null. Of several, the one imported last. */
export const findSameName = (libs, name) => libs.filter((l) => sameAs(l.name) === sameAs(name))
  .reduce((newest, l) => (!newest || l.createdAt > newest.createdAt ? l : newest), null);

/** `name`, or "name (2)", "name (3)"... if a library already has it. */
export function freeName(name, libs) {
  let free = name;
  for (let n = 2; findSameName(libs, free); n++) free = `${name} (${n})`;
  return free;
}

/**
 * The saved setup choices (see views/setup.js) after the columns of a library changed. Columns
 * are saved as numbers, so each one is found again by its name. A column that is gone is
 * dropped, and the setup screen then guesses. A new column is shown after answering.
 */
export function remapChoices(choices, oldHeaders, newHeaders) {
  const move = (col) => {
    const at = newHeaders.indexOf(oldHeaders[col]);
    return at < 0 ? undefined : at;
  };
  const out = { ...choices };
  for (const side of ["qCol", "aCol"]) {
    if (move(choices[side]) === undefined) delete out[side];
    else out[side] = move(choices[side]);
  }
  // Versions before v0.7 saved one `filterCol` instead of a `filters` list.
  const filters = choices.filters ?? (Number.isInteger(choices.filterCol) ? [{ col: choices.filterCol }] : null);
  delete out.filterCol;
  if (Array.isArray(filters)) out.filters = filters.filter((f) => move(f.col) !== undefined).map((f) => ({ ...f, col: move(f.col) }));
  if (Array.isArray(choices.show)) {
    out.show = newHeaders.flatMap((name, i) => (!oldHeaders.includes(name) || choices.show.includes(oldHeaders.indexOf(name)) ? [i] : []));
  }
  return out;
}
