/**
 * views/setup.js: choose what the next quiz will be.
 *
 * Top to bottom:
 *   What to ask              which column is the question and which you pick from
 *   Which cards              All, To review or Not asked (see stats.js), and optional filters
 *   How many questions       5, 10, 20, all, or another number
 *   Shown after each answer  opens a panel with the columns of the card
 * The button at the bottom says how many questions will really be asked.
 *
 * Filters: each filter is a column plus the values of that column to keep. A card is used
 * only if it passes EVERY filter ("match all"). Example: Continent = Europe or Asia, AND
 * Language = Spanish. A column can be used by one filter only. Blank cells can be ticked too,
 * as "No <column>".
 *
 * The first time, the question and answer columns are a guess from the headings.
 *
 * Columns headed "wrong 1", "wrong 2"... hold a card's own wrong answers (see wrongColumns() in
 * engine.js). They are not offered or counted anywhere on this screen.
 *
 * Every choice is remembered per library (db.js, saveChoices) and is
 * pre-filled next time, but can be changed before every quiz. It cannot change mid-quiz.
 *
 * The menu at the top right renames the library, opens its past quizzes, or deletes it.
 *
 * Opens: "quiz" (Start), "progress" (past quizzes), "home" (after deleting), and the
 * previous screen (back). Registered as "setup".
 */
import { h, mount, toast, plural } from "../ui.js";
import { icon } from "../icons.js";
import { go, back, refresh, leaveCheck, register } from "../router.js";
import * as db from "../db.js";
import { findCards, selectCards, columnValues, filterValues, valueLabel, wrongColumns, guessedByName, questionCount, savedCount, questionsToAsk, columnsToShow } from "../engine.js";
import { groupCards, studyColumns, deckOf } from "../stats.js";

const DEFAULT_COUNT = 10;     // number of questions until the user chooses another
const COUNT_CHOICES = [5, 10, 20];
const CARD_SETS = [["all", "All"], ["review", "To review"], ["unasked", "Not asked"]];
const MAX_FILTER_VALUES = 60; // a filter column with more distinct values is too long to tick through

/** The columns that can be chosen: all except the wrong columns. */
const ordinaryColumns = (lib) => {
  const hidden = wrongColumns(lib.headers);
  return lib.headers.map((_, c) => c).filter((c) => !hidden.includes(c));
};

/** A labelled <select>. `options` is [[value, text], ...]; `value` is the pre-selected one. */
function selectField(id, label, options, value, onchange) {
  return h("label", { class: "field" }, label,
    h("select", { id, onchange }, options.map(([v, t]) => h("option", { value: v, selected: String(v) === String(value) }, t))));
}

/** A pill to tick: a checkbox or radio button (`props`) with its text. */
const chip = (props, ...text) => h("label", { class: "chip" }, h("input", props), h("span", {}, ...text));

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
 * ({ filterCol }) so nobody loses their saved setup. Invalid, repeated and
 * wrong columns are dropped.
 */
function restoreFilters(lib, last) {
  const saved = Array.isArray(last.filters) ? last.filters : (Number.isInteger(last.filterCol) ? [{ col: last.filterCol }] : []);
  const columns = ordinaryColumns(lib);
  const used = new Set();
  const out = [];
  for (const f of saved) {
    if (columns.includes(f.col) && !used.has(f.col)) {
      used.add(f.col);
      out.push(makeFilter(lib, f.col, f.values));
    }
  }
  return out;
}

/** Why these settings leave nothing to ask, in words for the user. `found` comes from findCards(). */
function whyNothing(lib, qCol, aCol, found) {
  if (ordinaryColumns(lib).length < 2) return "This library has only one column. A quiz needs two: one for the question and one for the answer.";
  if (qCol === aCol) return "Choose two different columns for the question and the answer.";
  if (!found.complete) return "No cards to ask. No row has both a question and an answer in these columns.";
  if (!found.matching) return "No cards match. Every filter must match.";
  return `${plural(found.matching, "card")} found, but there is no wrong answer to offer: every answer in "${lib.headers[aCol]}" is right for the same question. Choose another question or answer column, or add your own wrong answers (see Help).`;
}

/** Ask for confirmation, then delete a library with its history and go home. */
async function removeLibrary(lib) {
  if (!confirm(`Delete "${lib.name}" and its history? This cannot be undone. Back up first if you are unsure.`)) return;
  try { await db.deleteLibrary(lib.id); } catch { return toast(`"${lib.name}" could not be deleted. Nothing was changed.`); }
  toast(`"${lib.name}" deleted`);
  go("home");
}

/** Give a library another name. Saves the stored copy, then updates the one on screen. */
async function rename(lib, name) {
  try {
    const stored = await db.getLibrary(lib.id);
    if (!stored) return toast("This library no longer exists.");
    await db.saveLibrary({ ...stored, name });
  } catch (err) { return toast(err.message); }
  lib.name = name;
  toast("Renamed");
  refresh("setup");
}

/** The dialog that asks for the new name. */
function renameDialog(lib) {
  const input = h("input", { type: "text", id: "libName", value: lib.name,
    onkeydown: (e) => { if (e.key === "Enter") apply(); } });
  const apply = () => {
    const name = input.value.trim();
    if (!name) return toast("Type a name.");
    dialog.close();
    if (name !== lib.name) rename(lib, name);
  };
  const dialog = h("dialog", { class: "sheet", "aria-label": "Rename library" },
    h("label", { class: "field" }, "Library name", input),
    h("div", { class: "row end" },
      h("button", { type: "button", onclick: () => dialog.close() }, "Cancel"),
      h("button", { type: "button", class: "primary", onclick: apply }, "Save name")));
  return dialog;
}

/** The "more" menu of a library. A <details>, so it opens by keyboard without a script; Escape closes it. */
const libraryMenu = (lib, openRename) => h("details", { class: "menu", onkeydown: (e) => {
    if (e.key !== "Escape" || !e.currentTarget.open) return;
    e.currentTarget.open = false;
    e.currentTarget.querySelector("summary").focus(); // the focused item is now hidden
  } },
  h("summary", { "aria-label": `More for ${lib.name}`, title: "More" }, icon("menu", 22)),
  h("div", { class: "menu-items" },
    h("button", { type: "button", onclick: (e) => { e.target.closest("details").open = false; openRename(); } }, icon("edit"), "Rename"),
    h("button", { type: "button", onclick: () => go("progress", lib.id) }, icon("chart"), "Past quizzes"),
    h("button", { type: "button", class: "danger", onclick: () => removeLibrary(lib) }, icon("trash"), "Delete library")));

/** Render the setup screen for one library. */
async function setup(lib) {
  const left = leaveCheck();
  let sessions = [];
  // Without the history every card counts as not asked, and a quiz can still be started.
  try { sessions = await db.listSessions(lib.id); } catch (err) { toast(err.message); }
  if (left()) return;

  const ordinary = ordinaryColumns(lib);
  const nCols = ordinary.length;
  const colOpts = ordinary.map((c) => [c, lib.headers[c]]);
  const last = db.loadChoices(lib.id);
  const first = studyColumns(lib.headers, last); // the saved columns, or the guess

  // What the user has chosen so far.
  let set = CARD_SETS.some(([value]) => value === last.set) ? last.set : "all";
  // `wanted` is the number asked for, or "all". Fewer are asked when fewer cards match, and the
  // wish is kept for when more match again.
  let wanted = savedCount(last.count, DEFAULT_COUNT);
  let typing = wanted !== "all" && !COUNT_CHOICES.includes(wanted); // "Other" is chosen
  let pool = [];  // row indexes the quiz can ask, set by update()
  let found = {}; // what findCards() said, to explain an empty pool

  const filters = restoreFilters(lib, last);                    // [{ col, values, picked }]
  /** The filters that will actually be applied: [{ col, values }]. Filters on too-long columns are skipped. */
  const activeFilters = () => filters.filter((f) => f.values).map((f) => ({ col: f.col, values: [...f.picked] }));

  // ----- What to ask -----
  const columnsChanged = () => { renderShow(); update(); };
  const qField = selectField("qCol", "Question", colOpts, first.qCol, columnsChanged);
  const aField = selectField("aCol", "Answer", colOpts, first.aCol, columnsChanged);
  const qSelect = qField.querySelector("select"), aSelect = aField.querySelector("select");
  const columns = () => ({ qCol: Number(qSelect.value), aCol: Number(aSelect.value) });
  const guessed = last.qCol === undefined && guessedByName(lib.headers);

  // ----- Which cards -----
  const setChips = CARD_SETS.map(([value]) => chip({ type: "radio", name: "set", value, onchange: () => { set = value; update(); } }, ""));
  const status = h("p", { class: "hint status", "aria-live": "polite" }); // why there is nothing to ask
  const filterList = h("div", { class: "filters" });            // one block per filter
  const addBtn = h("button", { type: "button", class: "quiet add-filter", onclick: () => addFilter() });
  const filterHint = h("p", { class: "hint" });

  // ----- How many questions -----
  /** One choice of the question count: 5, 10, 20, "all" or "other". */
  const countChip = (value) => chip({ type: "radio", name: "amount", value, onchange: () => {
    typing = value === "other";
    if (!typing) wanted = value;
    else if (wanted === "all") wanted = DEFAULT_COUNT;
    if (wanted !== "all") countInput.value = wanted; // a number box cannot hold "all"
    update();
  } }, value === "other" ? "Other" : String(value));
  const countChips = [...COUNT_CHOICES, "all", "other"].map(countChip);
  const countInput = h("input", { id: "count", type: "number", min: 1, value: wanted === "all" ? DEFAULT_COUNT : wanted,
    // An empty or invalid box keeps the last valid number, and shows it again on leaving.
    oninput: (e) => { wanted = questionCount(e.target.value, wanted); update(); },
    onchange: (e) => { e.target.value = wanted; } });
  const countField = h("label", { class: "field" }, "Number of questions", countInput);
  const countNote = h("p", { class: "hint", "aria-live": "polite" });

  const startText = h("span", {});
  const startBtn = h("button", { type: "button", class: "primary big", onclick: () => start() }, icon("play", 18), startText);

  /** Count the cards for the current choices and show the numbers everywhere. */
  const update = () => {
    const opts = { ...columns(), filters: activeFilters() };
    found = findCards(lib, opts);
    const ids = opts.qCol === opts.aCol ? [] : found.ids;
    const groups = sessions.length ? groupCards(lib, opts, ids, sessions) : { review: [], unasked: ids };
    const sets = { all: ids, review: groups.review, unasked: groups.unasked };
    pool = sets[set];

    CARD_SETS.forEach(([value, label], i) => {
      const input = setChips[i].querySelector("input");
      input.checked = value === set;
      input.disabled = value !== "all" && value !== set && !sets[value].length;
      setChips[i].querySelector("span").textContent = `${label} ${sets[value].length}`;
    });

    const n = questionsToAsk(wanted, pool.length);
    status.textContent = !ids.length ? whyNothing(lib, opts.qCol, opts.aCol, found)
      : pool.length ? ""
      : set === "review" ? "No cards to review with these settings. Choose All." : "Every card with these settings has been asked. Choose All.";

    for (const label of countChips) {
      const input = label.querySelector("input");
      input.checked = typing ? input.value === "other" : input.value === String(wanted);
      if (input.value === "all") label.querySelector("span").textContent = `All ${pool.length}`;
    }
    countField.hidden = !typing;
    countNote.textContent = pool.length && wanted !== "all" && wanted > pool.length ? `Only ${plural(n, "card")} to ask, so that is what you get.` : "";
    startText.textContent = pool.length ? `Start ${plural(n, "question")}` : "Start quiz";
  };

  /**
   * Pick a sensible column for a new filter: an unused column that is not the question or
   * answer column and has between 2 and 60 distinct values. Falls back to any unused column.
   */
  const suggestColumn = () => {
    const used = new Set(filters.map((f) => f.col));
    const { qCol, aCol } = columns();
    const free = ordinary.filter((c) => !used.has(c));
    const good = free.filter((c) => c !== qCol && c !== aCol && columnValues(lib, c).length >= 2 && columnValues(lib, c).length <= MAX_FILTER_VALUES);
    return (good[0] ?? free[0]);
  };

  const addFilter = () => {
    const col = suggestColumn();
    if (col === undefined) return;
    filters.push(makeFilter(lib, col));
    renderFilters();
    update();
  };

  /**
   * Redraw the list of filters. Called when a filter is added, removed or changes column.
   * Ticking a value does NOT redraw (it only updates the counts), so keyboard focus stays put.
   */
  const renderFilters = () => {
    const used = new Set(filters.map((f) => f.col));
    filterList.replaceChildren(...filters.map((f, i) => {
      // Column chooser. Columns used by another filter are disabled so each column appears once.
      const colSelect = h("select", { class: "filter-col", "aria-label": `Filter ${i + 1}: column`,
        onchange: (e) => { filters[i] = makeFilter(lib, Number(e.target.value)); renderFilters(); update(); } },
        colOpts.map(([c, t]) => h("option", { value: c, selected: c === f.col, disabled: used.has(c) && c !== f.col }, t)));
      const removeBtn = h("button", { type: "button", class: "quiet remove-filter", "aria-label": `Remove the filter on ${lib.headers[f.col]}`,
        onclick: () => { filters.splice(i, 1); renderFilters(); update(); } }, "Remove");
      // Tick boxes for the column's values (or a message when there are too many).
      const chips = f.values
        ? h("div", { class: "values" }, f.values.map((v) => chip({ type: "checkbox", value: v, checked: f.picked.has(v),
            onchange: (e) => { if (e.target.checked) f.picked.add(v); else f.picked.delete(v); update(); } }, valueLabel(lib.headers[f.col], v))))
        : h("p", { class: "muted" }, "This column has too many different values to filter on. Choose another column.");
      return h("div", { class: "filter" },
        h("div", { class: "filter-head" }, h("span", {}, "Only where"), colSelect, h("span", {}, "is"), removeBtn), chips);
    }));
    addBtn.disabled = filters.length >= nCols;
    addBtn.replaceChildren(icon("plus", 18), filters.length ? "Add another filter" : "Add a filter");
    filterHint.textContent = filters.length > 1 ? "A card is used only if it matches every filter." : "";
  };

  // ----- Shown after each answer -----
  // `shown` holds the ticked column indexes. The question and answer columns are always
  // shown and appear locked; the helper columnsToShow() in engine.js applies that rule.
  const shown = new Set(Array.isArray(last.show) ? last.show.filter((c) => ordinary.includes(c)) : ordinary);
  const showSummary = h("span", { class: "hint" });
  const showBox = h("div", { class: "values show-cols" });

  /** The columns the card will show, by the rule in engine.js. */
  const cardColumns = () => columnsToShow(lib.headers.length, [...shown], columns().qCol, columns().aCol, wrongColumns(lib.headers));

  const updateSummary = () => {
    const n = cardColumns().length;
    showSummary.textContent = n === nCols ? `All ${plural(nCols, "column")}` : `${n} of ${plural(nCols, "column")}`;
  };

  // Rebuilt only when the question or answer column (or the buttons) change. Ticking a box
  // only updates the summary, so keyboard focus stays on the box.
  const renderShow = () => {
    const forced = new Set(Object.values(columns()));
    showBox.replaceChildren(...colOpts.map(([i, hd]) => chip({ type: "checkbox", value: i, checked: forced.has(i) || shown.has(i), disabled: forced.has(i),
      onchange: (e) => { if (e.target.checked) shown.add(i); else shown.delete(i); updateSummary(); } }, hd)));
    updateSummary();
  };

  const showDialog = h("dialog", { class: "sheet show-panel", "aria-labelledby": "showTitle" },
    h("h2", { id: "showTitle" }, "Shown after each answer"),
    h("p", { class: "hint" }, "Applies after right and wrong answers alike. Empty cells are left out. The question and answer columns are always shown."),
    h("div", { class: "row" },
      h("button", { type: "button", onclick: () => { ordinary.forEach((c) => shown.add(c)); renderShow(); } }, "All columns"),
      h("button", { type: "button", onclick: () => { shown.clear(); renderShow(); } }, "Only question and answer")),
    showBox,
    h("div", { class: "row end" }, h("button", { type: "button", class: "primary", onclick: () => showDialog.close() }, "Done")));

  /** Validate, remember the choices and open the quiz. */
  const start = () => {
    const { qCol, aCol } = columns();
    if (qCol === aCol) return toast(whyNothing(lib, qCol, aCol));
    for (const f of filters) {
      const name = lib.headers[f.col];
      if (!f.values) return toast(`The filter on "${name}" has too many values. Choose another column or remove it.`);
      if (f.picked.size === 0) return toast(`Tick at least one value for "${name}", or remove that filter.`);
    }
    if (!pool.length) return toast(status.textContent);
    const active = activeFilters();
    const ids = selectCards(lib, { ids: pool, count: questionsToAsk(wanted, pool.length) });
    try {
      db.saveChoices(lib.id, { qCol, aCol, set, count: wanted, filters: active, show: [...shown] });
    } catch { toast("These choices could not be saved for next time."); } // the quiz itself still works
    // Cards to review were chosen for being wrong, so their score must not count in the average.
    const opts = { qCol, aCol, filters: active, showCols: cardColumns() };
    go("quiz", deckOf(lib, opts, ids), set === "review" ? "review" : "quiz");
  };

  const renaming = renameDialog(lib);
  mount(
    h("div", { class: "screen-head" },
      h("button", { type: "button", class: "icon-only quiet back", "aria-label": "Back", title: "Back", onclick: back }, icon("back", 24)),
      h("h1", {}, lib.name),
      libraryMenu(lib, () => { renaming.querySelector("input").value = lib.name; renaming.showModal(); })),
    h("section", { class: "panel" },
      h("h2", {}, "What to ask"),
      h("div", { class: "pair" }, qField, aField),
      h("p", { class: "hint" }, guessed ? "Picked from your column names. Change them any time." : "Change them any time.")),
    h("section", { class: "panel" },
      h("h2", {}, "Which cards"),
      h("div", { class: "values sets", role: "radiogroup", "aria-label": "Which cards" }, setChips),
      status,
      filterList,
      addBtn,
      filterHint),
    h("section", { class: "panel" },
      h("h2", {}, "How many questions"),
      h("div", { class: "values amounts", role: "radiogroup", "aria-label": "How many questions" }, countChips),
      countField,
      countNote),
    h("button", { type: "button", class: "panel panel-row", "aria-haspopup": "dialog", onclick: () => showDialog.showModal() },
      h("span", {}, h("strong", {}, "Shown after each answer"), showSummary), icon("next")),
    showDialog,
    renaming,
    // Sticky bar so the main action is always reachable on a long page.
    h("div", { class: "actionbar" }, startBtn)
  );

  // A saved "To review" or "Not asked" with nothing left in it falls back to All.
  renderFilters();
  renderShow();
  update();
  if (!pool.length && set !== "all") { set = "all"; update(); }
}

register("setup", setup);
