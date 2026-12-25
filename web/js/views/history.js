/**
 * views/history.js: the Progress tab, with every past quiz on one library, newest first.
 *
 * Top: which library, then its number of quizzes, average and best score, and a small trend
 * line of the latest quizzes. Retries and reviews do not count there. Below: one row per
 * session of any kind with its date, score and the settings that were used; retries and
 * reviews carry a label.
 * Results live only on this device (see db.js); use Back up in Settings to keep them.
 *
 * Receives: libraryId (optional; without it, the library used most recently).
 * Opens: "setup", "home". Registered as "progress".
 */
import { h, svgEl, mount, fmtDate, plural } from "../ui.js";
import { icon } from "../icons.js";
import { go, register, leaveCheck } from "../router.js";
import * as db from "../db.js";
import { valueLabel } from "../engine.js";
import { sortByUse } from "../library.js";
import { kindOf, onlyQuizzes, quizSummary } from "../stats.js";

const TREND_POINTS = 30; // how many of the latest quizzes the trend line covers
const KIND_LABEL = { retry: "Retry", review: "Review" }; // a normal quiz has no label

/**
 * A simple line of score over time. `oldestFirst` is the sessions in date order.
 * Returns null when there are fewer than two quizzes (a single point is not a trend).
 */
function trend(oldestFirst) {
  const pts = oldestFirst.slice(-TREND_POINTS);
  if (pts.length < 2) return null;
  const W = 300, H = 64, pad = 8;
  const x = (i) => pad + (i * (W - 2 * pad)) / (pts.length - 1);          // spread evenly across the width
  const y = (p) => H - pad - (p / 100) * (H - 2 * pad);                    // 0% at the bottom, 100% at the top
  const line = pts.map((s, i) => `${x(i).toFixed(1)},${y(s.percent).toFixed(1)}`).join(" ");
  return svgEl("svg", { class: "trend", viewBox: `0 0 ${W} ${H}`, role: "img",
    "aria-label": `Score trend over your last ${pts.length} quizzes, from ${pts[0].percent}% to ${pts[pts.length - 1].percent}%` },
    svgEl("polyline", { points: line, fill: "none", "stroke-width": 2.5, "stroke-linejoin": "round", "stroke-linecap": "round" }),
    svgEl("circle", { cx: x(pts.length - 1), cy: y(pts[pts.length - 1].percent), r: 4 })); // mark the latest quiz
}

/**
 * Describe the filters a past quiz used, e.g. " Filters: Continent (Europe); Language (Spanish)."
 * Quizzes saved by earlier versions stored a single `filter` instead of a `filters` list;
 * both are understood.
 */
function filterText(session) {
  const list = session.filters ?? (session.filter ? [session.filter] : []);
  return list.length ? ` Filters: ${list.map((f) => `${f.col} (${f.values.map((v) => valueLabel(f.col, v)).join(", ")})`).join("; ")}.` : "";
}

/** A percentage, or "None" when there is no quiz to work it out from. */
const percentText = (p) => (p === null ? "None" : `${p}%`);

/** The past quizzes of one library: figures, trend and list. `list` is its sessions, newest first. */
function pastQuizzes(lib, list) {
  const { count, average, best } = quizSummary(list);
  if (!list.length) return h("div", { class: "panel" }, h("h2", {}, "No quizzes yet"), h("p", { class: "muted" }, "Finish a quiz and its score will appear here."),
    h("button", { type: "button", class: "primary", onclick: () => go("setup", lib) }, icon("play", 18), "Start a quiz"));
  return [
    h("dl", { class: "stats" },
      h("div", {}, h("dt", {}, "Quizzes"), h("dd", {}, count)),
      h("div", {}, h("dt", {}, "Average"), h("dd", {}, percentText(average))),
      h("div", {}, h("dt", {}, "Best"), h("dd", {}, percentText(best)))),
    // The trend needs oldest first. It is null (and skipped by mount) with fewer than two quizzes.
    count > 1 ? h("p", { class: "muted caption" }, `Score of your last ${Math.min(count, TREND_POINTS)} quizzes`) : null,
    trend(onlyQuizzes(list).reverse()),
    h("ul", { class: "cards" }, list.map((x) => h("li", { class: "session" },
      h("div", { class: "session-head" },
        h("strong", {}, `${x.correct} of ${plural(x.total, "question")}`),
        KIND_LABEL[kindOf(x)] ? h("span", { class: "pill" }, KIND_LABEL[kindOf(x)]) : null,
        h("span", { class: "pill" }, `${x.percent}%`)),
      h("p", { class: "muted" }, fmtDate(x.date)),
      h("p", { class: "muted" }, `Question: ${x.qName}. Answer: ${x.aName}.${filterText(x)}`),
      // A <progress>, not a styled element: stored data must never end up in a style attribute.
      h("progress", { class: "bar", max: 100, value: x.percent, "aria-hidden": "true" })))),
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
    pastQuizzes(lib, sessions.filter((s) => s.libraryId === lib.id).sort((a, b) => b.date - a.date)));
  // mount() moves focus to the heading. Someone choosing with the arrow keys must stay in the list.
  if (picked) document.getElementById("progressLibrary").focus();
}

register("progress", progress);
