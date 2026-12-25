/**
 * views/home.js: the Libraries tab, the first screen.
 *
 * Shows, top to bottom:
 *   1. Import, which takes one or several spreadsheets (they can also be dropped on the screen)
 *   2. a search box, from SEARCH_FROM libraries
 *   3. how many cards are to review, if any, with Practise to ask them all, mixed
 *   4. the libraries, most recently used first, each with a bar of its card states
 * On a wide screen the search box sits beside the title, the libraries are in two columns, and a
 * drop area under them takes the place of the Import button (style.css decides which shows).
 * Without libraries: how it works, Import, and "Try a sample".
 *
 * Opens: "setup" (tap a library), "import" (chosen or dropped files), "quiz" (Practise).
 * Registered as "home".
 */
import { h, mount, toast, plural } from "../ui.js";
import { icon } from "../icons.js";
import { go, leaveCheck, register } from "../router.js";
import * as db from "../db.js";
import { shuffle } from "../engine.js";
import { libraryStates, reviewDeck } from "../stats.js";
import { brand, stateBar, legend } from "../parts.js";
import { tileLetters, tileColour, lastUsed, sortByUse, searchLibraries, dayText } from "../library.js";

const SEARCH_FROM = 6; // a shorter list is quicker to look through than to search
const SAMPLE = "samples/world-capitals.csv"; // part of the app, so it is there offline too

let searchText = ""; // kept here, not in the screen, so it survives moving between screens

// ---------- Importing ----------

/** Hand the files to the import screen. `direct` imports them without a check. */
function startImport(files, direct = false) {
  searchText = ""; // or the new library could be hidden by an old search
  go("import", { files, direct, index: 0, log: [] });
}

/** Import the example that comes with the app. */
async function trySample() {
  let blob;
  try {
    const response = await fetch(SAMPLE); // our own file, answered from the offline cache
    if (!response.ok) throw new Error(response.statusText);
    blob = await response.blob();
  } catch { return toast("The sample could not be loaded. Try again when you are online."); }
  startImport([new File([blob], "World capitals.csv")], true);
}

/** True when what is being dragged is files, not for example selected text. */
const dragsFiles = (e) => Boolean(e.dataTransfer?.types.includes("Files"));

// Files can be dropped anywhere on this screen. Elsewhere a drop is ignored: without this the
// browser would open the file in place of the app, and a running quiz would be lost.
window.addEventListener("dragover", (e) => { if (dragsFiles(e)) e.preventDefault(); });
window.addEventListener("drop", (e) => {
  if (!dragsFiles(e)) return;
  e.preventDefault();
  if (document.getElementById("importFiles") && e.dataTransfer.files.length) startImport([...e.dataTransfer.files]);
});

// ---------- The list ----------

/**
 * { lib, saved, states } of a library that has been studied, otherwise null (which saves
 * reading every row). The states use the question and answer columns chosen last on the setup
 * screen.
 */
function study(lib, sessions) {
  if (!sessions.some((s) => s.libraryId === lib.id)) return null;
  const saved = db.loadChoices(lib.id);
  return { lib, saved, states: libraryStates(lib, saved, sessions) };
}

/** The numbers for a library's bar, or null when it was never studied. */
const counts = (states) => states && { known: states.known.length, review: states.review.length, unasked: states.unasked.length };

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

/** "12 cards to review" with Practise, or null when there are none. `deck` holds those cards. */
const reviewBanner = (deck) => (!deck.length ? null : h("div", { class: "review-banner" }, icon("review", 24),
  h("div", {}, h("strong", {}, `${plural(deck.length, "card")} to review`), h("p", {}, "Missed the last time you were asked")),
  h("button", { type: "button", class: "primary", onclick: () => go("quiz", shuffle(deck), "review") }, "Practise")));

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

  // Hidden file picker; the Import button opens it. Its id also tells the drop handler where we are.
  const picker = h("input", { type: "file", id: "importFiles", accept: ".csv,.tsv,.txt,.xlsx", multiple: true, hidden: true, onchange: (e) => {
    const files = [...e.target.files];
    e.target.value = ""; // so choosing the same file again after an error works
    if (files.length) startImport(files);
  } });
  const openPicker = () => picker.click();
  const importButton = h("button", { type: "button", class: "primary import-btn", onclick: openPicker }, icon("plus"), "Import");

  const title = h("h1", {}, "Libraries");
  const lead = h("p", { class: "lead" }, "Turn a spreadsheet into a quiz. Everything stays on this device.");
  if (!libs.length) return mount(brand("page-brand"), title, lead, firstSteps(importButton), picker);

  const used = lastUsed(sessions);
  const rows = new Map();
  const studied = [];
  for (const lib of libs) {
    const found = study(lib, sessions);
    if (found) studied.push(found);
    rows.set(lib.id, libraryRow(lib, counts(found?.states), used.get(lib.id)));
  }
  const { box, list } = libraryList(libs, rows);
  // A button, so that the drop area also works with a click or the keyboard.
  const dropArea = h("button", { type: "button", class: "drop-area", onclick: openPicker }, icon("upload"), "Drop spreadsheets here, or choose files");
  mount(brand("page-brand"), h("div", { class: "page-head" }, title, importButton, box), picker,
    reviewBanner(reviewDeck(studied)), legend(), list, dropArea);
}

register("home", home);
