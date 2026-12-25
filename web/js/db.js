/**
 * db.js: all saving and loading. Data never leaves the device.
 *
 * Storage is the browser's IndexedDB (inside the Android app, the WebView's).
 * Two stores:
 *   libraries  one record per imported spreadsheet   { id, name, headers, rows, createdAt }
 *   sessions   one record per finished quiz           { id, libraryId, date, kind, total, correct, percent,
 *                                                       missed, answers, ... }   (see stats.js)
 *
 * The database keeps its original internal name "flashcards" (from an early build) so
 * libraries saved by older versions still load. Do not rename it.
 *
 * When saving or loading fails, the functions here reject with an Error whose message is
 * plain enough to show to the user. Callers must catch it.
 *
 * Depends on: backup.js (checks a backup file before it is saved), stats.js and library.js (keep
 * history and saved choices right when a library's cards are replaced).
 * Exports: uid, saveLibrary, updateLibrary, listLibraries, getLibrary, deleteLibrary, saveSession,
 *          saveSessions, deleteSession, listSessions, allSessions, loadChoices, saveChoices, exportAll, importAll,
 *          lastBackup, noteBackup, saveUnfinished, takeUnfinished, protectStorage, storageStatus
 */
import { parseBackup } from "./backup.js";
import { keepHistory } from "./stats.js";
import { remapChoices } from "./library.js";

const DB_NAME = "flashcards";
const VERSION = 1; // bump only together with a migration in onupgradeneeded below

/** Turn a browser storage error into an Error with a plain message. The original is kept as `cause`. */
function plainError(cause, mode) {
  const message = cause?.name === "QuotaExceededError" ? "Could not save: there is not enough free space on this device."
    : mode === "readonly" ? "Could not read the data saved on this device."
    : "Could not save: the browser did not store the change.";
  return new Error(message, { cause });
}

/** Open the database, creating the two stores the first time. */
function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore("libraries", { keyPath: "id" });
      const s = db.createObjectStore("sessions", { keyPath: "id" });
      s.createIndex("libraryId", "libraryId"); // lets us list one library's history quickly
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Run `fn(...stores)` inside one transaction: either everything it does is saved, or nothing.
 * `names` is one store name or a list of them. If `fn` returns an IDBRequest (for example
 * store.put(...)), its result is what this resolves with.
 */
async function tx(names, mode, fn) {
  let db;
  try { db = await open(); } catch (err) { throw plainError(err, mode); }
  return new Promise((resolve, reject) => {
    const t = db.transaction(names, mode);
    let out;
    t.oncomplete = () => resolve(out?.result);
    // A failed request arrives as "error", before t.error is set. A full disk can show up only
    // when the transaction is committed, and that arrives as "abort" alone. Both are needed.
    t.onerror = (e) => reject(plainError(e.target.error, mode));
    t.onabort = () => reject(plainError(t.error, mode));
    try {
      out = fn(...[names].flat().map((name) => t.objectStore(name)));
    } catch (err) {
      reject(plainError(err, mode));
      t.abort(); // without this, whatever fn saved before it threw would be kept
    }
  });
}

/** New unique id. crypto.randomUUID needs https or localhost, which the app requires anyway. */
export const uid = () => crypto.randomUUID();

// ---------- Libraries ----------
export const saveLibrary = (lib) => tx("libraries", "readwrite", (s) => s.put(lib));
export const listLibraries = () => tx("libraries", "readonly", (s) => s.getAll());
export const getLibrary = (id) => tx("libraries", "readonly", (s) => s.get(id));

/**
 * Replace the cards of a saved library with `table` ({ headers, rows }), keeping its id, name and
 * history. Old history is converted first (see keepHistory) in the same transaction, so it can
 * never point at the new rows. Rejects, changing nothing, when the library no longer exists.
 */
export async function updateLibrary(id, { headers, rows }) {
  let oldHeaders;
  await tx(["libraries", "sessions"], "readwrite", (libraries, sessions) => {
    const request = libraries.get(id);
    request.onsuccess = () => {
      const old = request.result;
      if (!old) return libraries.transaction.abort(); // deleted meanwhile, for example in another tab
      oldHeaders = old.headers;
      const history = sessions.index("libraryId").getAll(id);
      history.onsuccess = () => {
        for (const s of keepHistory(old, history.result)) sessions.put(s);
        libraries.put({ ...old, headers, rows });
      };
    };
  });
  // Saved setup choices name columns by number. A failure only means choosing again.
  try { saveChoices(id, remapChoices(loadChoices(id), oldHeaders, headers)); } catch { /* storage is full or blocked */ }
}

/** Delete a library together with all of its quiz history and its remembered setup choices. */
export async function deleteLibrary(id) {
  await tx(["libraries", "sessions"], "readwrite", (libraries, sessions) => {
    libraries.delete(id);
    const keys = sessions.index("libraryId").getAllKeys(id);
    keys.onsuccess = () => { for (const k of keys.result) sessions.delete(k); };
  });
  // The remembered setup choices (see loadChoices). Only after the delete worked, so a failure loses nothing.
  try { localStorage.removeItem("last:" + id); } catch { /* localStorage is blocked, so nothing was stored */ }
}

// ---------- Quiz history ----------
export const saveSession = (sess) => tx("sessions", "readwrite", (s) => s.put(sess));
/** Save several sessions, all or none: a mixed practice has one per library. */
export const saveSessions = (list) => tx("sessions", "readwrite", (s) => { for (const sess of list) s.put(sess); });
export const deleteSession = (id) => tx("sessions", "readwrite", (s) => s.delete(id));
export const listSessions = (libraryId) => tx("sessions", "readonly", (s) => s.index("libraryId").getAll(libraryId));
export const allSessions = () => tx("sessions", "readonly", (s) => s.getAll());

// ---------- Remembered setup choices ----------
// Small settings live in localStorage, one entry per library.

/** The setup choices remembered for a library ({} if none or unreadable). See views/setup.js. */
export function loadChoices(id) {
  try { return JSON.parse(localStorage.getItem("last:" + id)) ?? {}; } catch { return {}; }
}

/** Remember the setup choices of a library. Throws when localStorage is full or blocked. */
export const saveChoices = (id, choices) => localStorage.setItem("last:" + id, JSON.stringify(choices));

// ---------- Unfinished quiz ----------
const UNFINISHED_KEY = "sheet2quiz-unfinished";

/** Keep the running quiz (see resume.js), or forget it with null. */
export function saveUnfinished(quiz) {
  try {
    if (quiz) localStorage.setItem(UNFINISHED_KEY, JSON.stringify(quiz));
    else localStorage.removeItem(UNFINISHED_KEY);
  } catch {
    // Full or blocked: the quiz still works. An older copy must not be offered in its place.
    try { localStorage.removeItem(UNFINISHED_KEY); } catch { /* blocked, so nothing is stored */ }
  }
}

/** The stored text of an unfinished quiz, or null. Removes it, so it is offered only once. */
export function takeUnfinished() {
  try {
    const text = localStorage.getItem(UNFINISHED_KEY);
    localStorage.removeItem(UNFINISHED_KEY);
    return text;
  } catch { return null; }
}

// ---------- Backup and restore ----------
const BACKUP_KEY = "sheet2quiz-last-backup"; // our own prefix: other apps may share this address

/** When the user last made a backup on this device (a timestamp), or null. */
export function lastBackup() {
  try { return Number(localStorage.getItem(BACKUP_KEY)) || null; } catch { return null; }
}

/** Remember that a backup was made at `time`. */
export function noteBackup(time) {
  try { localStorage.setItem(BACKUP_KEY, String(time)); } catch { /* the date is only a reminder */ }
}

/** Everything (libraries and history) as one JSON string, ready to save as a file. */
export async function exportAll() {
  return JSON.stringify({ version: 1, libraries: await listLibraries(), sessions: await allSessions() });
}

/**
 * Load a backup made by exportAll(). The whole file is checked first (see backup.js), then
 * saved in one transaction, so a bad file or a failed save changes nothing. Records with the
 * same id are overwritten, everything else is kept: restoring never deletes existing libraries.
 */
export async function importAll(json) {
  const data = parseBackup(json);
  await tx(["libraries", "sessions"], "readwrite", (libraries, sessions) => {
    for (const l of data.libraries) libraries.put(l);
    for (const s of data.sessions) sessions.put(s);
  });
}

// ---------- Protection against automatic cleanup ----------
// Browsers may delete a site's data when the device runs low on space. "Persistent
// storage" asks the browser not to. It is a request, not a guarantee, so backups still matter.

/**
 * Ask the browser to keep our data. Resolves to "protected", "unprotected" (the browser
 * said no) or "unknown" (not supported). Call it after a user action: some browsers
 * (Firefox) show a permission prompt, others decide silently.
 */
export async function protectStorage() {
  if (!navigator.storage?.persist) return "unknown";
  try { return (await navigator.storage.persist()) ? "protected" : "unprotected"; } catch { return "unknown"; }
}

/** Current protection state, same three values as protectStorage(), without asking. */
export async function storageStatus() {
  if (!navigator.storage?.persisted) return "unknown";
  try { return (await navigator.storage.persisted()) ? "protected" : "unprotected"; } catch { return "unknown"; }
}
