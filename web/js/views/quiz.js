/**
 * views/quiz.js: asks the questions one at a time.
 *
 * Before an answer: the question in a card, and two to four numbered options (one right) at the
 * bottom, near the thumb. After it: the question shrinks, the pick and the right answer stay
 * (marked with text and icons as well as colour), the other options fold away behind a button,
 * and the card shows the columns chosen on the setup screen. The top bar holds Exit and the
 * progress. Keys 1 to 4 answer and Enter continues. The settings cannot change during a quiz.
 *
 * When the last card is answered the result is saved as a session (see db.js) and
 * the "results" screen opens. If saving fails, the results still open, with a warning.
 * The Exit button in the top bar leaves immediately and saves nothing; so does Back (router.js).
 * While a quiz runs it is also kept on the device (resume.js), so that after a refresh or a
 * closed tab offerResume() can ask once whether to continue. Leaving inside the app forgets it.
 *
 * Receives: lib, opts, ids, kind, done
 *   opts = { qCol, aCol, filters, showCols }   (from the setup screen)
 *   ids  = row indexes of the cards to ask, already shuffled
 *   kind = "quiz" (default), "retry" or "review"; saved with the result (see stats.js)
 *   done = answers already given, when an unfinished quiz is continued
 * Opens: "results" at the end, "home" if the user exits. Registered as "quiz".
 * Exports: offerResume
 */
import { h, mount, setExit, toast } from "../ui.js";
import { icon } from "../icons.js";
import { go, register, leaveCheck, onLeave } from "../router.js";
import * as db from "../db.js";
import { buildQuestion, isCorrect, summarise, questionSize, quizKey } from "../engine.js";
import { savedAnswers } from "../stats.js";
import { snapshot, readUnfinished, fitsLibrary } from "../resume.js";

const MAX_SEGMENTS = 20; // more would be too thin to see, so a plain bar is used

/**
 * The progress in the top bar: one segment per question, or a plain bar for a long quiz, and
 * "4/10". `current` is the position of the question on screen.
 */
function progress(total, current, answers) {
  const right = answers.filter((a) => a.ok).length;
  const label = `Question ${current + 1} of ${total}: ${right} right, ${answers.length - right} wrong`;
  const bar = total > MAX_SEGMENTS
    ? h("progress", { max: total, value: answers.length, "aria-label": label })
    : h("div", { class: "segments", role: "img", "aria-label": label }, Array.from({ length: total }, (_, n) =>
        // A wrong one is also taller, so it can be told apart without colour.
        h("span", { class: n < answers.length ? (answers[n].ok ? "right" : "wrong") : n === current ? "current" : "" })));
  return [bar, h("span", { class: "count", "aria-hidden": "true" }, `${current + 1}/${total}`)];
}

/** The card shown after an answer: the answer first, then the other chosen columns. */
function flashcard(lib, opts, rowIdx, ok) {
  const row = lib.rows[rowIdx];
  const chosen = opts.showCols ?? lib.headers.map((_, c) => c); // default: every column
  // The question is left out because it is on screen right above. So are empty cells.
  const cols = [opts.aCol, ...chosen.filter((c) => c !== opts.aCol && c !== opts.qCol)].filter((c) => row[c] !== "");
  return h("section", { class: "flashcard" },
    h("h2", { class: "verdict" + (ok ? " ok" : "") }, ok ? [icon("check"), "Correct"] : "Not quite. Here is the full card."),
    h("dl", {}, cols.map((c) => h("div", { class: c === opts.aCol ? "is-answer" : "" },
      h("dt", {}, lib.headers[c]), h("dd", {}, row[c])))));
}

/** Run one quiz from the first question (or where it was left) to the results. */
function quiz(lib, opts, ids, kind = "quiz", done = []) {
  const answers = [...done]; // [{ rowIdx, picked, ok }] filled in as the user answers
  let i = answers.length;    // position of the current question in `ids`
  let finished = false;      // true once the results are being saved
  let onKey = () => {};      // what a key press does on the question now showing

  const keyListener = (e) => onKey(e);
  document.addEventListener("keydown", keyListener);
  onLeave(() => {
    document.removeEventListener("keydown", keyListener);
    db.saveUnfinished(null);
  });
  const remember = () => db.saveUnfinished(snapshot(lib, opts, ids, kind, answers));
  const status = () => document.getElementById("quizStatus").replaceChildren(...progress(ids.length, i, answers));

  /** Show question number i, or finish when there are no more. */
  const next = () => {
    if (i >= ids.length) return finish();

    const q = buildQuestion(lib, ids[i], { ...opts, choices: 4 });
    let answered = false;
    const feedback = h("div", { class: "feedback" });        // filled after the user answers
    const actions = h("div", { class: "actionbar" });        // the Next button appears here
    // Read out by screen readers. It has to be on the page before its text changes.
    const announce = h("p", { class: "visually-hidden", role: "status", "aria-live": "polite" });
    const goOn = () => { i++; next(); };

    // One button per option. The option text is also kept in data-v for comparing.
    const buttons = q.options.map((o, n) => h("button", { type: "button", class: "option", "data-v": o, onclick: () => pick(o) },
      h("span", { class: "num" }, String(n + 1)), h("span", { class: "text" }, o)));
    const options = h("div", { class: "options" }, buttons);
    const screen = h("div", { class: "quiz" },
      h("div", { class: "qcard" },
        h("span", { class: "qlabel" }, `${lib.name} · ${lib.headers[opts.qCol]}`),
        h("h1", { class: `question ${questionSize(q.question)}` }, q.question)),
      options, feedback, announce);

    /** Handle the user's choice. */
    const pick = (o) => {
      if (answered) return;
      answered = true;
      const ok = isCorrect(q, o);
      answers.push({ rowIdx: q.rowIdx, picked: o, ok });
      remember();
      status();
      screen.classList.add("answered");

      /** Mark a button with text and an icon, so right and wrong never depend on colour alone. */
      const tag = (b, name, iconName, text) => {
        b.classList.add(name);
        b.append(h("span", { class: "tag" }, icon(iconName, 16), text));
      };
      let right, wrong;
      for (const b of buttons) {
        b.disabled = true; // one answer per question
        if (isCorrect(q, b.dataset.v)) tag((right = b), "right", "check", "Correct answer");
        else if (b.dataset.v === o) tag((wrong = b), "wrong", "exit", "Your pick");
      }
      const others = buttons.filter((b) => b !== right && b !== wrong);
      options.replaceChildren(...[wrong, right].filter(Boolean)); // your pick first, then the answer

      feedback.append(flashcard(lib, opts, q.rowIdx, ok));
      if (others.length) {
        const rest = h("div", { class: "options others", id: "otherOptions", hidden: true }, others);
        const toggle = h("button", { type: "button", class: "quiet show-others", "aria-expanded": "false", "aria-controls": "otherOptions",
          onclick: () => {
            rest.hidden = !rest.hidden;
            toggle.setAttribute("aria-expanded", String(!rest.hidden));
            toggle.textContent = rest.hidden ? "Show the other options" : "Hide the other options";
          } }, "Show the other options");
        feedback.append(toggle, rest);
      }

      const nextBtn = h("button", { type: "button", class: "primary big", id: "nextBtn", onclick: goOn },
        i + 1 === ids.length ? "See results" : "Next question");
      actions.append(nextBtn);
      announce.textContent = ok ? `Correct. ${q.correct}` : `Not quite. The answer is ${q.correct}`;
      window.scrollTo(0, 0); // long options may have been scrolled to; the card starts at the top
      nextBtn.focus({ preventScroll: true }); // keyboard users can press Enter straight away
    };

    onKey = (e) => {
      const action = quizKey(e, { count: buttons.length, answered });
      if (!action) return;
      e.preventDefault();
      if (action === "next") goOn();
      else if (action.pick !== undefined) pick(q.options[action.pick]);
    };

    status();
    mount(screen, actions);
  };

  /** Save the finished quiz as a session and open the results, also when saving fails. */
  const finish = async () => {
    // "See results" stays on screen while saving, so a double tap would save the quiz twice.
    if (finished) return;
    finished = true;
    db.saveUnfinished(null); // before saving, so a finished quiz is never offered again
    const s = summarise(answers);
    const session = {
      id: db.uid(), libraryId: lib.id, date: Date.now(), kind,
      qCol: opts.qCol, aCol: opts.aCol, qName: lib.headers[opts.qCol], aName: lib.headers[opts.aCol],
      // The filters used, with column names (not indexes) so history stays readable.
      filters: (opts.filters ?? []).map((f) => ({ col: lib.headers[f.col], values: f.values })),
      ...s, // total, correct, percent, missed
      answers: savedAnswers(lib, opts, answers),
    };
    const left = leaveCheck();
    let warning = null;
    try { await db.saveSession(session); } catch (err) { warning = `This result is not in your history. ${err.message}`; }
    if (left()) return; // the user pressed Back while the result was being saved
    go("results", lib, session, opts, warning);
  };

  // Exit button in the top bar: leaves at once, with no question asked and nothing saved.
  setExit(() => go("home"));
  remember();
  next();
}

/**
 * Ask once whether to continue a quiz that a refresh or a closed tab interrupted. Called once,
 * when the app starts. A quiz whose library was deleted or changed is silently dropped.
 */
export async function offerResume() {
  const saved = readUnfinished(db.takeUnfinished());
  if (!saved) return;
  let lib;
  try { lib = await db.getLibrary(saved.libraryId); } catch (err) { return toast(err.message); }
  if (!fitsLibrary(saved, lib)) return;

  const dialog = h("dialog", { class: "sheet resume", "aria-labelledby": "resumeTitle", onclose: () => dialog.remove() },
    h("h2", { id: "resumeTitle" }, "Continue your quiz?"),
    h("p", {}, `${lib.name}: ${saved.answers.length} of ${saved.ids.length} answered.`),
    h("div", { class: "row end" },
      h("button", { type: "button", onclick: () => dialog.close() }, "No, discard it"),
      h("button", { type: "button", class: "primary", onclick: () => {
        dialog.close();
        go("quiz", lib, saved.opts, saved.ids, saved.kind, saved.answers);
      } }, "Continue")));
  document.body.append(dialog);
  dialog.showModal();
}

register("quiz", quiz);
