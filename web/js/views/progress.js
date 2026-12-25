/**
 * views/progress.js: the Progress tab, for one library at a time.
 *
 * Top to bottom: which library, the average with a small trend line of the latest quizzes
 * (retries and reviews do not count there), the card states for each value of a column such as
 * a category, and every past quiz of any kind, newest first. A past quiz opens on its own screen.
 * Results live only on this device (see db.js); use Back up in Settings to keep them.
 *
 * Receives: libraryId (optional; without it, the library used most recently).
 * Opens: "session" (one past quiz), "setup", "home". Registered as "progress".
 */
import { h, svgEl, mount, fmtTime, plural } from "../ui.js";
import { icon } from "../icons.js";
import { go, register, leaveCheck } from "../router.js";
import * as db from "../db.js";
import { findCards, valueLabel } from "../engine.js";
import { sortByUse, dayText } from "../library.js";
import { kindOf, onlyQuizzes, quizSummary, filterSummary, studyColumns, categoryColumns, categoryStates } from "../stats.js";
import { stateBar, legend } from "../parts.js";

const TREND_POINTS = 30; // how many of the latest quizzes the trend line covers
const KIND_LABEL = { retry: "Retry", review: "Review" }; // a normal quiz has no label

const chosenColumns = new Map(); // library id -> the column last picked for "By ...", until the app closes

/**
 * A simple line of score over time. `oldestFirst` is the sessions in date order.
 * Returns null when there are fewer than two quizzes (a single point is not a trend).
 */
function trend(oldestFirst) {
  const pts = oldestFirst.slice(-TREND_POINTS);
  if (pts.length < 2) return null;
  const W = 300, H = 90, pad = 6;
  const x = (i) => pad + (i * (W - 2 * pad)) / (pts.length - 1);          // spread evenly across the width
  const y = (p) => H - pad - (p / 100) * (H - 2 * pad);                    // 0% at the bottom, 100% at the top
  const line = pts.map((s, i) => `${x(i).toFixed(1)},${y(s.percent).toFixed(1)}`).join(" ");
  return svgEl("svg", { class: "trend", viewBox: `0 0 ${W} ${H}`, role: "img",
    "aria-label": `Score trend over your last ${pts.length} quizzes, from ${pts[0].percent}% to ${pts[pts.length - 1].percent}%` },
    [0, 50, 100].map((p) => svgEl("line", { x1: 0, x2: W, y1: y(p), y2: y(p) })),
    svgEl("polyline", { points: line, fill: "none", "stroke-width": 2.5, "stroke-linejoin": "round", "stroke-linecap": "round" }),
    svgEl("circle", { cx: x(pts.length - 1), cy: y(pts[pts.length - 1].percent), r: 5 })); // mark the latest quiz
}

/** The average, the number of quizzes and best score, and the trend. `list` is newest first. */
function averagePanel(list) {
  const { count, average, best } = quizSummary(list);
  return h("section", { class: "panel average" },
    h("div", { class: "panel-head" },
      h("h2", {}, count ? `Average ${average}%` : "No average yet"),
      count ? h("p", { class: "hint" }, `${count} ${count === 1 ? "quiz" : "quizzes"} · best ${best}%`) : null),
    trend(onlyQuizzes(list).reverse())); // the trend needs oldest first
}

/** Card states for each value of one column, or null when no column can group the cards. */
function categoryPanel(lib, sessions) {
  const columns = categoryColumns(lib);
  if (!columns.length) return null;
  const opts = studyColumns(lib.headers, db.loadChoices(lib.id));
  const { ids } = findCards(lib, opts);
  if (!ids.length) return null;
  // Until the user picks one: a column that is not the question or the answer.
  let col = columns.includes(chosenColumns.get(lib.id)) ? chosenColumns.get(lib.id)
    : columns.find((c) => c !== opts.qCol && c !== opts.aCol) ?? columns[0];

  const title = h("h2", {});
  const list = h("ul", { class: "plain categories" });
  const show = () => {
    title.textContent = `By ${lib.headers[col]}`;
    list.replaceChildren(...categoryStates(lib, opts, ids, sessions, col).map((bar) => h("li", {},
      h("span", { class: "category-name" }, valueLabel(lib.headers[col], bar.value)),
      stateBar(bar),
      // The share of the cards that are Known: the green part of the bar.
      h("span", { class: "category-percent" }, `${Math.round((100 * bar.known) / (bar.known + bar.review + bar.unasked))}%`))));
  };
  show();
  // Only the list is redrawn, so focus stays on the chooser.
  const chooser = columns.length < 2 ? null : h("select", { id: "categoryColumn", "aria-label": "Group by column",
    onchange: (e) => { col = Number(e.target.value); chosenColumns.set(lib.id, col); show(); } },
    columns.map((c) => h("option", { value: c, selected: c === col }, lib.headers[c])));
  return h("section", { class: "panel" }, h("div", { class: "panel-head" }, title, chooser), list, legend());
}

/** What a past quiz was about, in a few words. */
function aboutText(session) {
  const kind = kindOf(session);
  if (kind === "retry") return plural(session.total, "missed card");
  if (kind === "review") return `${plural(session.total, "card")} to review`;
  return filterSummary(session) || "All cards";
}

/** One row of the past quizzes; it opens that quiz. */
const sessionRow = (session) => h("li", {}, h("button", { type: "button", class: "session", onclick: () => go("session", session.libraryId, session.id) },
  h("span", { class: "session-text" },
    h("strong", {}, `${dayText(session.date)}, ${fmtTime(session.date)}`),
    h("span", { class: "hint" }, aboutText(session))),
  KIND_LABEL[kindOf(session)] ? h("span", { class: "pill" }, KIND_LABEL[kindOf(session)]) : null,
  h("strong", { class: "session-score" }, `${session.correct}/${session.total}`),
  icon("next")));

/** Everything about one library's history. `list` is its sessions, newest first. */
function libraryProgress(lib, list) {
  if (!list.length) return h("div", { class: "panel" }, h("h2", {}, "No quizzes yet"), h("p", { class: "muted" }, "Finish a quiz and its score will appear here."),
    h("button", { type: "button", class: "primary", onclick: () => go("setup", lib) }, icon("play", 18), "Start a quiz"));
  return [
    averagePanel(list),
    categoryPanel(lib, list),
    h("section", { class: "panel past" }, h("h2", {}, "Past quizzes"), h("ul", { class: "plain" }, list.map(sessionRow))),
  ];
}

/** Render the Progress tab. `picked` is true when the user just chose this library from the list. */
async function progress(libraryId, picked = false) {
  const left = leaveCheck();
  const [all, sessions] = await Promise.all([db.listLibraries(), db.allSessions()]);
  if (left()) return;
  const libs = sortByUse(all, sessions);
  const title = h("h1", {}, "Progress");
  if (!libs.length) return mount(title, h("div", { class: "panel" }, h("h2", {}, "Nothing here yet"),
    h("p", { class: "muted" }, "Import a library and finish a quiz. Your scores will appear here."),
    h("button", { type: "button", class: "primary", onclick: () => go("home") }, "Go to Libraries")));

  const lib = libs.find((l) => l.id === libraryId) ?? libs[0];
  mount(title,
    h("label", { class: "field" }, "Library",
      h("select", { id: "progressLibrary", onchange: (e) => go("progress", e.target.value, true) },
        libs.map((l) => h("option", { value: l.id, selected: l === lib }, l.name)))),
    libraryProgress(lib, sessions.filter((s) => s.libraryId === lib.id).sort((a, b) => b.date - a.date)));
  // mount() moves focus to the heading. Someone choosing with the arrow keys must stay in the list.
  if (picked) document.getElementById("progressLibrary").focus();
}

register("progress", progress);
