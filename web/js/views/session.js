/**
 * views/session.js: one past quiz, opened from Progress.
 *
 * Shows its score, what was asked (with every filter) and the cards that were missed, with
 * what was picked. Quizzes saved before v0.7 did not keep the pick. The quiz can be deleted
 * from the history; a message then offers Undo.
 *
 * Receives: libraryId, sessionId.
 * Opens: the previous screen (back). Registered as "session".
 */
import { h, mount, toast, fmtDate, plural } from "../ui.js";
import { icon } from "../icons.js";
import { back, refresh, register, leaveCheck } from "../router.js";
import * as db from "../db.js";
import { columnsToShow, wrongColumns, valueLabel } from "../engine.js";
import { kindOf, missedCards } from "../stats.js";
import { missedCard } from "../parts.js";

const KIND_TITLE = { quiz: "Quiz", retry: "Retry", review: "Review" };
const UNDO_TIME = 10000; // milliseconds the Undo message stays

/** Every filter a quiz used, e.g. " Filters: Continent (Europe); Language (Spanish)." */
function filterText(session) {
  const list = session.filters ?? (session.filter ? [session.filter] : []);
  return list.length ? ` Filters: ${list.map((f) => `${f.col} (${f.values.map((v) => valueLabel(f.col, v)).join(", ")})`).join("; ")}.` : "";
}

/** Put a deleted quiz back, and show it if Progress is still open. */
async function undo(session) {
  try { await db.saveSession(session); } catch (err) { return toast(err.message); }
  refresh("progress");
}

/** Delete at once, without a question, because Undo can bring it back. */
async function remove(session) {
  const left = leaveCheck();
  try { await db.deleteSession(session.id); } catch (err) { return toast(err.message); }
  if (!left()) back();
  toast("Quiz deleted", { label: "Undo", time: UNDO_TIME, run: () => undo(session) });
}

/** The missed cards of the session, or why there are none to show. */
function missedList(lib, session) {
  const { opts, cards, gone } = missedCards(lib, session);
  if (!cards.length && !gone) return h("p", { class: "verdict ok" }, "No cards missed.");
  const showCols = opts.qCol < 0 || opts.aCol < 0 ? [] : columnsToShow(lib.headers.length, db.loadChoices(lib.id).show, opts.qCol, opts.aCol, wrongColumns(lib.headers));
  return h("section", {},
    h("h2", { class: "section-title" }, `Missed (${plural(cards.length + gone, "card")})`),
    h("ul", { class: "plain" }, cards.map((c) => missedCard(lib, { ...opts, showCols }, c.rowIdx, c.picked))),
    gone ? h("p", { class: "muted" }, `${plural(gone, "missed card")} can no longer be shown: the library has changed since.`) : null);
}

/** Render one past quiz. */
async function session(libraryId, sessionId) {
  const left = leaveCheck();
  const [lib, list] = await Promise.all([db.getLibrary(libraryId), db.listSessions(libraryId)]);
  if (left()) return;
  const found = list.find((s) => s.id === sessionId);
  if (!lib || !found) return back(); // deleted meanwhile, for example in another tab

  mount(
    h("div", { class: "screen-head" },
      h("button", { type: "button", class: "icon-only quiet back", "aria-label": "Back", title: "Back", onclick: back }, icon("back", 24)),
      h("h1", {}, `${KIND_TITLE[kindOf(found)]}, ${fmtDate(found.date)}`)),
    h("section", { class: "panel" },
      h("h2", {}, `${found.correct} of ${found.total} correct · ${found.percent}%`),
      h("p", { class: "muted" }, lib.name),
      h("p", { class: "muted" }, `Question: ${found.qName}. Answer: ${found.aName}.${filterText(found)}`)),
    missedList(lib, found),
    h("div", { class: "row" }, h("button", { type: "button", class: "danger", onclick: () => remove(found) }, icon("trash"), "Delete this quiz")));
}

register("session", session);
