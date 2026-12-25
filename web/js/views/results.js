/**
 * views/results.js: the summary shown after the last question.
 *
 * Top: the score as a ring, the change since the last quiz of the same library, how many cards
 * moved to Known and the library's state bar. Below: every missed card with what was picked,
 * the right answer and the other columns chosen on the setup screen.
 *
 * Receives: deck     the cards asked, [{ lib, opts, rowIdx }] (see stats.js)
 *           answers  [{ rowIdx, ok, picked }] in the same order
 *           saved    the sessions of this quiz, one per library
 *           warning  text to show when they could not be saved, otherwise null
 * Opens: "setup" (another round), "quiz" (retry only the missed cards), "home".
 * Registered as "results".
 */
import { h, svgEl, mount, plural } from "../ui.js";
import { icon } from "../icons.js";
import { go, register, leaveCheck } from "../router.js";
import * as db from "../db.js";
import { findCards, summarise } from "../engine.js";
import { kindOf, latestQuiz, knownGain, groupCards } from "../stats.js";
import { stateBar, missedCard } from "../parts.js";

/** A circular score meter. `percent` is 0 to 100. The numbers are overlaid by the caller. */
function ring(percent) {
  const r = 52;                    // radius of the circle in the 120x120 drawing
  const c = 2 * Math.PI * r;       // circumference: the dash length that fills the whole ring
  return svgEl("svg", { viewBox: "0 0 120 120", "aria-hidden": "true" },
    svgEl("circle", { class: "ring-track", cx: 60, cy: 60, r, fill: "none", "stroke-width": 10 }),
    svgEl("circle", { class: "ring-value", cx: 60, cy: 60, r, fill: "none", "stroke-width": 10, "stroke-linecap": "round",
      "stroke-dasharray": `${(c * percent) / 100} ${c}`, transform: "rotate(-90 60 60)" })); // start at the top
}

/** How this score compares with the last quiz of the same library. Retries and reviews are not compared. */
function change(session, last) {
  const quiz = kindOf(session) === "quiz";
  // A retry without a quiz before it happens when saving that quiz failed.
  if (!last) return quiz ? "First quiz" : "No earlier quiz";
  if (!quiz) return `Last quiz: ${last.percent}%`;
  if (session.percent === last.percent) return `Same as last time: ${last.percent}%`;
  return `${session.percent > last.percent ? "Up" : "Down"} from ${last.percent}% last time`;
}

/** "3 more cards moved to Known.", or null when the number of known cards did not change. */
function movedText(gain) {
  if (gain > 0) return `${plural(gain, "more card")} moved to Known.`;
  return gain < 0 ? `${plural(-gain, "card")} fewer ${gain === -1 ? "is" : "are"} Known now.` : null;
}

/**
 * What the history says about this quiz: { headline, moved, states }. `states` (the bar) is
 * only given for one library. The score must show even when storage has stopped working, so a
 * failed read only leaves these unknown.
 */
async function compare(deck, saved) {
  try {
    let gain = 0, headline = `Cards from ${saved.length} libraries`, states = null;
    for (const session of saved) {
      const { lib, opts: { qCol, aCol } } = deck.find((c) => c.lib.id === session.libraryId);
      const others = (await db.listSessions(lib.id)).filter((s) => s.id !== session.id);
      const all = [...others, session]; // included even when saving it failed
      gain += knownGain(lib, { qCol, aCol }, all, session);
      if (saved.length > 1) continue;
      headline = change(session, latestQuiz(others));
      const groups = groupCards(lib, { qCol, aCol }, findCards(lib, { qCol, aCol }).ids, all);
      states = { known: groups.known.length, review: groups.review.length, unasked: groups.unasked.length };
    }
    return { headline, moved: movedText(gain), states };
  } catch {
    return { headline: "Last time unknown", moved: null, states: null };
  }
}

/** Render the results screen. */
async function results(deck, answers, saved, warning = null) {
  const left = leaveCheck();
  const { headline, moved, states } = await compare(deck, saved);
  if (left()) return;

  const { total, correct, percent } = summarise(answers);
  const missed = deck.map((card, i) => ({ ...card, ...answers[i] })).filter((c) => !c.ok);
  const mixed = saved.length > 1;
  const kind = kindOf(saved[0]);
  const retry = () => go("quiz", missed.map(({ lib, opts, rowIdx }) => ({ lib, opts, rowIdx })), "retry");

  mount(
    h("h1", {}, "Results"),
    warning ? h("p", { class: "panel save-warning", role: "alert" }, h("strong", {}, "Not saved. "), warning) : null,
    h("div", { class: "panel score-card" },
      h("div", { class: "ring" }, ring(percent),
        h("div", { class: "ring-label" }, h("span", { class: "score" }, `${correct}/${total}`), h("span", { class: "muted" }, `${percent}%`))),
      h("div", { class: "score-text" },
        h("h2", { class: "change" }, headline),
        moved ? h("p", { class: "muted" }, moved) : null,
        states ? stateBar(states) : null)),
    missed.length
      ? h("section", {},
          h("div", { class: "missed-head" },
            h("h2", {}, `${missed.length} to review`),
            h("button", { type: "button", class: "soft", onclick: retry }, icon("restore", 18), "Retry these")),
          h("ul", { class: "plain" }, missed.map((c) => missedCard(c.lib, c.opts, c.rowIdx, c.picked, mixed ? c.lib.name : null))))
      : h("p", { class: "verdict ok" }, "Perfect score."),
    kind === "review" ? h("p", { class: "hint note" }, "Reviews do not change your average.")
      : missed.length || kind === "retry" ? h("p", { class: "hint note" }, "Retries do not change your average.") : null,
    h("div", { class: "actionbar" }, h("div", { class: "pair-buttons" },
      h("button", { type: "button", class: mixed ? "primary big" : "big", onclick: () => go("home") }, "Done"),
      // A mixed practice has no single library to set up again.
      mixed ? null : h("button", { type: "button", class: "primary big", onclick: () => go("setup", deck[0].lib) }, "Another round")))
  );
}

register("results", results);
