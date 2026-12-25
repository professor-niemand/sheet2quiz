/**
 * views/setup.js: choose what the next quiz will be.
 *
 * Settings, in three groups:
 *   Question and answer  which column is shown as the question, which one you pick from
 *   Cards                optional filters (on one or several columns) and the number of questions
 *   After you answer     which columns appear on the card once you have answered
 *
 * Filters: each filter is a column plus the values of that column to keep. A card is used
 * only if it passes EVERY filter ("match all"). Example: Continent = Europe or Asia, AND
 * Language = Spanish. A column can be used by one filter only. Blank cells can be ticked too,
 * as "No <column>".
 *
 * The first time, the question and answer columns are a guess from the headings.
 *
 * Every choice is remembered per library (db.js, saveChoices) and is
 * pre-filled next time, but can be changed before every quiz. It cannot change mid-quiz.
 *
 * The menu at the top right opens this library's past quizzes, or deletes the library.
 *
 * Opens: "quiz" (Start quiz), "progress" (past quizzes), "home" (after deleting), and the
 * previous screen (back). Registered as "setup".
 */
import { h, mount, toast, plural } from "../ui.js";
import { icon } from "../icons.js";
import { go, back, register } from "../router.js";
import * as db from "../db.js";
import { findCards, selectCards, columnValues, filterValues, valueLabel, guessColumns, questionCount, columnsToShow } from "../engine.js";

const DEFAULT_COUNT = 10;     // number of questions until the user chooses another
const MAX_FILTER_VALUES = 60; // a filter column with more distinct values is too long to tick through

/** A labelled <select>. `options` is [[value, text], ...]; `value` is the pre-selected one. */
function selectField(id, label, options, value) {
  return h("label", { class: "field" }, label,
    h("select", { id }, options.map(([v, t]) => h("option", { value: v, ...(String(v) === String(value) ? { selected: true } : {}) }, t))));
}

/**
 * Build one filter object for column `col`.
 *   values  the distinct values of that column ("" for blank cells), or null when there are
 *           too many to list
 *   picked  the ticked values (a Set). Starts with `pickedValues` if given and still valid,
 *           otherwise with every value ticked.
 */
function makeFilter(lib, col, pickedValues) {
  if (columnValues(lib, col).length > MAX_FILTER_VALUES) return { col, values: null, picked: new Set() };
  const all = filterValues(lib, col);
  const keep = Array.isArray(pickedValues) ? pickedValues.filter((v) => all.includes(v)) : [];
  return { col, values: all, picked: new Set(keep.length ? keep : all) };
}

/**
 * Rebuild the saved filters. Also reads the single-filter format of earlier versions
 * ({ filterCol }) so nobody loses their saved setup. Invalid or repeated columns are dropped.
 */
function restoreFilters(lib, last) {
  const saved = Array.isArray(last.filters) ? last.filters : (Number.isInteger(last.filterCol) ? [{ col: last.filterCol }] : []);
  const used = new Set();
  const out = [];
  for (const f of saved) {
    if (Number.isInteger(f.col) && f.col >= 0 && f.col < lib.headers.length && !used.has(f.col)) {
      used.add(f.col);
      out.push(makeFilter(lib, f.col, f.values));
    }
  }
  return out;
}

/** Why these settings leave nothing to ask, in words for the user. `found` comes from findCards(). */
function whyNothing(lib, qCol, aCol, found) {
  if (lib.headers.length < 2) return "This library has only one column. A quiz needs two: one for the question and one for the answer.";
  if (qCol === aCol) return "Choose two different columns for the question and the answer.";
  if (!found.complete) return "No cards to ask. No row has both a question and an answer in these columns.";
  if (!found.matching) return "No cards match. Every filter must match.";
  return `${plural(found.matching, "card")} found, but there is no wrong answer to offer: every answer in "${lib.headers[aCol]}" is right for the same question. Choose another question or answer column.`;
}

/** Ask for confirmation, then delete a library with its history and go home. */
async function removeLibrary(lib) {
  if (!confirm(`Delete "${lib.name}" and its history? This cannot be undone. Back up first if you are unsure.`)) return;
  try { await db.deleteLibrary(lib.id); } catch { return toast(`"${lib.name}" could not be deleted. Nothing was changed.`); }
  toast(`"${lib.name}" deleted`);
  go("home");
}

/** The "more" menu of a library. A <details>, so it opens and closes by keyboard without a script. */
const libraryMenu = (lib) => h("details", { class: "menu" },
  h("summary", { "aria-label": `More for ${lib.name}`, title: "More" }, icon("menu", 22)),
  h("div", { class: "menu-items" },
    h("button", { type: "button", onclick: () => go("progress", lib.id) }, icon("chart"), "Past quizzes"),
    h("button", { type: "button", class: "danger", onclick: () => removeLibrary(lib) }, icon("trash"), "Delete library")));

/** Render the setup screen for one library. */
function setup(lib) {
  const nCols = lib.headers.length;
  const colOpts = lib.headers.map((t, i) => [i, t]);
  const last = db.loadChoices(lib.id);
  const guess = guessColumns(lib.headers); // used only where nothing was saved
  const $ = (id) => document.getElementById(id);

  // ----- Section "Cards": filters and question count -----
  const filters = restoreFilters(lib, last);                    // [{ col, values, picked }]
  const filterList = h("div", { class: "filters" });            // one block per filter
  const filterHint = h("p", { class: "hint" });
  const addBtn = h("button", { type: "button", class: "quiet", onclick: () => addFilter() }, "Add filter");
  const countInput = h("input", { id: "count", type: "number", min: 1 }); // filled by updateAvailable()
  const available = h("p", { class: "hint", "aria-live": "polite" }); // "N cards match these settings."

  /** The filters that will actually be applied: [{ col, values }]. Filters on too-long columns are skipped. */
  const activeFilters = () => filters.filter((f) => f.values).map((f) => ({ col: f.col, values: [...f.picked] }));

  // `wanted` is the number the user asked for. The box shows fewer when fewer cards match, and
  // goes back to `wanted` when more match again. `shownCount` is what we last put in the box.
  let wanted = questionCount(last.count, DEFAULT_COUNT);
  let shownCount = "";

  /**
   * Take over a number the user typed. An empty or invalid box keeps the last valid number.
   * A box we filled ourselves is ignored: its number may be lower than what the user asked for.
   */
  const readCount = () => {
    if (countInput.value !== shownCount) wanted = questionCount(countInput.value, wanted);
  };

  /** Show how many cards can be asked with the current settings (or why none), and the question count. */
  const updateAvailable = () => {
    const qCol = Number($("qCol").value), aCol = Number($("aCol").value);
    const found = findCards(lib, { qCol, aCol, filters: activeFilters() });
    const n = qCol === aCol ? 0 : found.ids.length;
    available.textContent = n ? `${plural(n, "card")} match these settings.` : whyNothing(lib, qCol, aCol, found);
    countInput.max = n || wanted;
    shownCount = String(n ? Math.min(wanted, n) : wanted);
    countInput.value = shownCount;
  };

  /**
   * Pick a sensible column for a new filter: an unused column that is not the question or
   * answer column and has between 2 and 60 distinct values. Falls back to any unused column.
   */
  const suggestColumn = () => {
    const used = new Set(filters.map((f) => f.col));
    const q = Number($("qCol").value), a = Number($("aCol").value);
    const free = lib.headers.map((_, c) => c).filter((c) => !used.has(c));
    const good = free.filter((c) => c !== q && c !== a && columnValues(lib, c).length >= 2 && columnValues(lib, c).length <= MAX_FILTER_VALUES);
    return (good[0] ?? free[0]);
  };

  const addFilter = () => {
    const col = suggestColumn();
    if (col === undefined) return;
    filters.push(makeFilter(lib, col));
    renderFilters();
    updateAvailable();
  };

  /**
   * Redraw the list of filters. Called when a filter is added, removed or changes column.
   * Ticking a value does NOT redraw (it only updates the count), so keyboard focus stays put.
   */
  const renderFilters = () => {
    const used = new Set(filters.map((f) => f.col));
    filterList.replaceChildren(...filters.map((f, i) => {
      // Column chooser. Columns used by another filter are disabled so each column appears once.
      const colSelect = h("select", { class: "filter-col", "aria-label": `Filter ${i + 1}: column`,
        onchange: (e) => { filters[i] = makeFilter(lib, Number(e.target.value)); renderFilters(); updateAvailable(); } },
        lib.headers.map((t, c) => h("option", { value: c, ...(c === f.col ? { selected: true } : {}), ...(used.has(c) && c !== f.col ? { disabled: true } : {}) }, t)));
      const removeBtn = h("button", { type: "button", class: "icon-only quiet", title: "Remove this filter", "aria-label": `Remove the filter on ${lib.headers[f.col]}`,
        onclick: () => { filters.splice(i, 1); renderFilters(); updateAvailable(); } }, icon("trash", 18));
      // Tick boxes for the column's values (or a message when there are too many).
      const chips = f.values
        ? h("div", { class: "values" }, f.values.map((v) => h("label", { class: "chip" },
            h("input", { type: "checkbox", value: v, ...(f.picked.has(v) ? { checked: true } : {}),
              onchange: (e) => { if (e.target.checked) f.picked.add(v); else f.picked.delete(v); updateAvailable(); } }), valueLabel(lib.headers[f.col], v))))
        : h("p", { class: "muted" }, "This column has too many different values to filter on. Choose another column.");
      return h("div", { class: "filter" }, h("div", { class: "filter-head" }, colSelect, removeBtn), chips);
    }));
    addBtn.disabled = filters.length >= nCols;
    filterHint.textContent = filters.length > 1 ? "A card is used only if it matches every filter."
      : filters.length === 1 ? "Only cards with the ticked values are used."
      : "No filters: every card can be asked. Add a filter to practise one topic at a time.";
  };

  // ----- Section "After you answer": columns shown on the card -----
  // `shown` holds the ticked column indexes. The question and answer columns are always
  // shown and appear locked; the helper columnsToShow() in engine.js applies that rule.
  const shown = new Set(Array.isArray(last.show) ? last.show.filter((i) => Number.isInteger(i) && i >= 0 && i < nCols) : lib.headers.map((_, i) => i));
  const showSummary = h("summary", {});
  const showBox = h("div", { class: "values show-cols" });
  const forcedCols = () => new Set([Number($("qCol").value), Number($("aCol").value)]);

  const updateSummary = () => {
    const n = columnsToShow(nCols, [...shown], Number($("qCol").value), Number($("aCol").value)).length;
    showSummary.textContent = `Show after answering (${n} of ${nCols} columns)`;
  };

  // Rebuilt only when the question or answer column (or the buttons) change. Ticking a box
  // only updates the summary, so keyboard focus stays on the box.
  const renderShow = () => {
    const forced = forcedCols();
    showBox.replaceChildren(...lib.headers.map((hd, i) => h("label", { class: "chip" },
      h("input", { type: "checkbox", value: String(i), ...(forced.has(i) || shown.has(i) ? { checked: true } : {}), ...(forced.has(i) ? { disabled: true } : {}),
        onchange: (e) => { if (e.target.checked) shown.add(i); else shown.delete(i); updateSummary(); } }), hd)));
    updateSummary();
  };

  const showPanel = h("details", { class: "panel show-panel" }, showSummary,
    h("p", { class: "hint" }, "Applies after right and wrong answers alike. Empty cells are left out. The question and answer columns are always shown."),
    h("div", { class: "row" },
      h("button", { type: "button", onclick: () => { lib.headers.forEach((_, i) => shown.add(i)); renderShow(); } }, "All columns"),
      h("button", { type: "button", onclick: () => { shown.clear(); renderShow(); } }, "Only question and answer")),
    showBox);

  /** Validate, remember the choices and open the quiz. */
  const start = () => {
    const qCol = Number($("qCol").value), aCol = Number($("aCol").value);
    if (qCol === aCol) return toast(whyNothing(lib, qCol, aCol));
    for (const f of filters) {
      const name = lib.headers[f.col];
      if (!f.values) return toast(`The filter on "${name}" has too many values. Choose another column or remove it.`);
      if (f.picked.size === 0) return toast(`Tick at least one value for "${name}", or remove that filter.`);
    }
    const active = activeFilters();
    readCount(); // on some phones a tap on Start does not leave the box first, so "change" has not fired
    const ids = selectCards(lib, { qCol, aCol, count: wanted, filters: active });
    if (!ids.length) return toast(whyNothing(lib, qCol, aCol, findCards(lib, { qCol, aCol, filters: active })));
    try {
      db.saveChoices(lib.id, { qCol, aCol, count: wanted, filters: active, show: [...shown] });
    } catch { toast("These choices could not be saved for next time."); } // the quiz itself still works
    go("quiz", lib, { qCol, aCol, filters: active, showCols: columnsToShow(nCols, [...shown], qCol, aCol) }, ids);
  };

  mount(
    h("div", { class: "screen-head" },
      h("button", { type: "button", class: "icon-only quiet back", "aria-label": "Back", title: "Back", onclick: back }, icon("back", 24)),
      h("h1", {}, lib.name),
      libraryMenu(lib)),
    h("p", { class: "muted" }, `${plural(lib.rows.length, "card")}, ${plural(nCols, "column")}`),
    h("section", { class: "panel" },
      h("h2", {}, "Question and answer"),
      selectField("qCol", "Question column (what you are asked)", colOpts, last.qCol ?? guess.qCol),
      selectField("aCol", "Answer column (what you choose from)", colOpts, last.aCol ?? guess.aCol)),
    h("section", { class: "panel" },
      h("h2", {}, "Cards"),
      filterList,
      h("div", { class: "row" }, addBtn),
      filterHint,
      h("label", { class: "field" }, "Number of questions", countInput),
      available),
    showPanel,
    // Sticky bar so the main action is always reachable on a long page.
    h("div", { class: "actionbar" }, h("button", { type: "button", class: "primary big", onclick: start }, icon("play", 18), "Start quiz"))
  );

  // Wire up changes after the elements are in the page (they are looked up by id).
  for (const id of ["qCol", "aCol"]) $(id).addEventListener("change", () => { renderShow(); updateAvailable(); });
  countInput.addEventListener("change", () => { readCount(); updateAvailable(); });
  renderFilters();
  renderShow();
  updateAvailable();
}

register("setup", setup);
