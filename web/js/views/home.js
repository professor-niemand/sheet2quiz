/**
 * views/home.js: the Libraries tab, the first screen.
 *
 * Shows, top to bottom:
 *   1. Import, which adds a spreadsheet as a new library
 *   2. after an import with problems: what to check, until the user closes it
 *   3. a search box, from SEARCH_FROM libraries
 *   4. how many cards are to review, if any
 *   5. the libraries, most recently used first, each with a bar of its card states
 * Without libraries: how it works, Import, and "Try a sample".
 *
 * Opens: "setup" (tap a library). Registered as "home".
 */
import { h, mount, toast, plural } from "../ui.js";
import { icon } from "../icons.js";
import { go, refresh, leaveCheck, register } from "../router.js";
import * as db from "../db.js";
import { parseFile } from "../parse.js";
import { findCards, guessColumns } from "../engine.js";
import { groupCards } from "../stats.js";
import { tileLetters, tileColour, lastUsed, sortByUse, searchLibraries, dayText } from "../library.js";

const SEARCH_FROM = 6; // a shorter list is quicker to look through than to search
const SAMPLE = "samples/world-capitals.csv"; // part of the app, so it is there offline too

// What to check after an import: library id -> { name, warnings }. Kept here, not in the
// screen, so a message survives redraws and moving between screens until it is closed.
const notices = new Map();
let searchText = ""; // kept here for the same reason

/** The message listing one import's warnings, with a button that closes it. */
function notice(id, { name, warnings }) {
  const box = h("div", { class: "panel notice", role: "status" },
    h("h2", {}, `Check "${name}"`),
    h("ul", {}, warnings.map((w) => h("li", {}, w))),
    h("button", { type: "button", "aria-label": `Close the message about ${name}`,
      onclick: () => { notices.delete(id); box.remove(); } }, "Close"));
  return box;
}

// ---------- Importing ----------

/** Save a spreadsheet file as a new library. Shows a message when that fails. */
async function importFile(file) {
  try {
    const [{ headers, rows, warnings }] = (await parseFile(file)).sheets; // the first sheet
    const lib = { id: db.uid(), name: file.name.replace(/\.[^.]+$/, ""), headers, rows, createdAt: Date.now() };
    await db.saveLibrary(lib);
    if (warnings.length) notices.set(lib.id, { name: lib.name, warnings });
    searchText = ""; // or the new library could be hidden by an old search
    await db.protectStorage(); // a good moment to ask: the user now has something worth keeping
    toast(`Imported ${lib.name}: ${plural(rows.length, "card")}`);
    refresh("home");
  } catch (err) { toast(err.message); }
}

/** Import the example that comes with the app. */
async function trySample() {
  let blob;
  try {
    const response = await fetch(SAMPLE); // our own file, answered from the offline cache
    if (!response.ok) throw new Error(response.statusText);
    blob = await response.blob();
  } catch { return toast("The sample could not be loaded. Try again when you are online."); }
  await importFile(new File([blob], "World capitals.csv"));
}

// ---------- The list ----------

/**
 * The states of a library's cards, { known, review, unasked } as numbers, or null when it was
 * never studied. Uses the question and answer columns chosen last on the setup screen.
 */
function cardStates(lib, sessions) {
  if (!sessions.some((s) => s.libraryId === lib.id)) return null; // saves reading every row
  const saved = db.loadChoices(lib.id), guess = guessColumns(lib.headers);
  const column = (value, other) => (Number.isInteger(value) && value >= 0 && value < lib.headers.length ? value : other);
  const opts = { qCol: column(saved.qCol, guess.qCol), aCol: column(saved.aCol, guess.aCol) };
  const { known, review, unasked } = groupCards(lib, opts, findCards(lib, opts).ids, sessions);
  return { known: known.length, review: review.length, unasked: unasked.length };
}

/** The bar of a library: one part per card state, as wide as its number of cards. */
function stateBar(states) {
  const bar = h("span", { class: "states", role: "img",
    "aria-label": states ? `${states.known} known, ${states.review} to review, ${states.unasked} not asked yet` : "No cards asked yet" });
  for (const [name, count] of Object.entries(states ?? {})) {
    if (!count) continue;
    const part = h("span", { class: `state-${name}` });
    part.style.flexGrow = count; // the security rule blocks style attributes, but not this
    bar.append(part);
  }
  return bar;
}

/** One library: tile, name, bar, size and when it was last used. The whole row opens its setup. */
function libraryRow(lib, states, usedAt) {
  return h("li", {}, h("button", { type: "button", class: "lib", onclick: () => go("setup", lib) },
    h("span", { class: `tile tile-${tileColour(lib.id)}`, "aria-hidden": "true" }, tileLetters(lib.name)),
    h("span", { class: "lib-text" },
      h("strong", { class: "lib-name" }, lib.name),
      stateBar(states),
      h("span", { class: "hint" }, `${plural(lib.rows.length, "card")} · ${usedAt ? dayText(usedAt) : "Not started"}`)),
    icon("next")));
}

/** "12 cards to review", or null when there are none. */
const reviewBanner = (count) => (!count ? null : h("div", { class: "review-banner" }, icon("review", 24),
  h("div", {}, h("strong", {}, `${plural(count, "card")} to review`), h("p", {}, "Missed the last time you were asked"))));

/** What the three colours of the bars mean. */
const legend = () => h("p", { class: "legend" },
  [["known", "Known"], ["review", "To review"], ["unasked", "Not asked yet"]].map(([name, label]) => h("span", {}, h("span", { class: `dot state-${name}` }), label)));

/** The search box and the list it narrows. Only the list is redrawn while typing. */
function libraryList(libs, rows) {
  const list = h("ul", { class: "libs" });
  const nothing = h("p", { class: "muted", role: "status" });
  const searching = libs.length >= SEARCH_FROM;
  const show = () => {
    const found = searching ? searchLibraries(libs, searchText) : libs;
    list.replaceChildren(...found.map((lib) => rows.get(lib.id)));
    nothing.textContent = found.length ? "" : "No library has that name.";
  };
  show();
  const box = searching ? h("div", { class: "search" }, icon("search"),
    h("input", { type: "search", id: "search", placeholder: "Search libraries", "aria-label": "Search libraries", value: searchText,
      oninput: (e) => { searchText = e.target.value; show(); } })) : null;
  return { box, list: [list, nothing] };
}

/** What a new user sees: the three steps, Import, and the sample. */
const firstSteps = (importButton) => h("div", { class: "panel" },
  h("h2", {}, "How it works"),
  // A real sequence, so a numbered list is the right element.
  h("ol", { class: "steps" },
    h("li", {}, "Import a spreadsheet (CSV or XLSX). The first row must hold your column names."),
    h("li", {}, "Choose which column is the question and which is the answer."),
    h("li", {}, "Answer multiple-choice questions and see the full card after each one.")),
  h("div", { class: "row" }, importButton, h("button", { type: "button", onclick: trySample }, icon("play", 18), "Try a sample")));

/** Render the Libraries tab. */
async function home() {
  const left = leaveCheck();
  const [all, sessions] = await Promise.all([db.listLibraries(), db.allSessions()]);
  if (left()) return;
  const libs = sortByUse(all, sessions);
  for (const id of notices.keys()) if (!libs.some((l) => l.id === id)) notices.delete(id); // deleted meanwhile

  // Hidden file picker; the Import button opens it.
  const picker = h("input", { type: "file", accept: ".csv,.tsv,.txt,.xlsx", hidden: true, onchange: (e) => {
    const file = e.target.files[0];
    e.target.value = ""; // so choosing the same file again after an error works
    if (file) importFile(file);
  } });
  const importButton = h("button", { type: "button", class: "primary", onclick: () => picker.click() }, icon("plus"), "Import");

  const title = h("h1", {}, "Libraries");
  const lead = h("p", { class: "lead" }, "Turn a spreadsheet into a quiz. Everything stays on this device.");
  if (!libs.length) return mount(title, lead, firstSteps(importButton), picker);

  const used = lastUsed(sessions);
  const rows = new Map();
  let toReview = 0;
  for (const lib of libs) {
    const states = cardStates(lib, sessions);
    toReview += states?.review ?? 0;
    rows.set(lib.id, libraryRow(lib, states, used.get(lib.id)));
  }
  const { box, list } = libraryList(libs, rows);
  mount(h("div", { class: "page-head" }, title, importButton), picker,
    [...notices].map(([id, n]) => notice(id, n)),
    box, reviewBanner(toReview), legend(), list);
}

register("home", home);
