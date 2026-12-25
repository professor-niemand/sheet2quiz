/**
 * router.js: a small screen switcher that works with the Back button.
 *
 * Every screen ("view") registers itself under a name, and any view can open another
 * with go("name", ...args). Views therefore never import each other, which avoids
 * circular imports and keeps each view file self-contained.
 *
 * Screen names in use: "home", "import", "setup", "quiz", "results", "progress", "session", "settings",
 * "help".
 *
 * How Back works: "home" is always the first entry in the browser's history (depth 0). Opening
 * another screen adds an entry, or replaces the current one where going back to it makes no
 * sense (see REPLACES). The browser keeps only the depth of each entry. What was on it stays in
 * `entries`, in memory, because a library is far too big for the browser's own history. After a
 * reload that memory is empty, so the app then starts at home again.
 *
 * Depends on: ui.js. Exports: register, start, go, back, refresh, leaveCheck, onLeave
 */
import { setExit, setNav, toast } from "./ui.js";

const views = {}; // name -> function that renders that screen

// Which screens take the place of the current one instead of adding a step to go back to.
// So Back never returns to a finished quiz, and changing tabs does not pile up steps.
const REPLACES = {
  setup: ["quiz"],
  quiz: ["results"],
  results: ["quiz", "setup"],
  progress: ["progress", "settings", "help"],
  settings: ["progress", "settings", "help"],
  help: ["progress", "settings", "help"],
};

let entries = [{ name: "home", args: [], scroll: 0 }]; // one per depth: what to draw there
let depth = 0;      // depth of the screen now showing
let moving = false; // true between asking the browser to go back and its "popstate" answer
let visit = 0;      // goes up each time a screen opens; see leaveCheck()
let leaving = null; // set by onLeave()

/** Called once at the bottom of each view file. */
export function register(name, fn) {
  views[name] = fn;
}

/**
 * Draw the screen at the current depth. Exit is hidden first; only the quiz shows it again.
 * A screen that fails to load says so. Returns a promise that settles when it is drawn.
 */
async function draw() {
  const { name, args } = entries[depth];
  visit++;
  const tidy = leaving;
  leaving = null;
  tidy?.();
  setExit(null);
  setNav(name);
  try { await views[name](...args); } catch (err) {
    console.error(err);
    toast(err.message);
  }
}

/** Ask the browser to move through its history. The screen changes when "popstate" arrives. */
function move(steps) {
  moving = true;
  history.go(steps);
}

/** Open a screen. Extra arguments are passed to the view (for example the library). */
export function go(name, ...args) {
  if (!views[name]) throw new Error(`Unknown screen: ${name}`);
  // A second tap before the browser has answered. Going back twice could leave the app.
  if (moving) return;
  if (name === "home") {
    entries.length = 1; // forget the other screens, so Forward cannot reopen a deleted library
    entries[0].scroll = 0;
    if (depth > 0) move(-depth);
    else draw();
    return;
  }
  const replace = REPLACES[entries[depth].name]?.includes(name);
  if (!replace) {
    entries[depth].scroll = window.scrollY;
    depth++;
  }
  entries.length = depth; // whatever lay ahead is gone, as in the browser
  entries[depth] = { name, args, scroll: 0 };
  if (replace) history.replaceState({ depth }, "");
  else history.pushState({ depth }, "");
  draw();
}

/** Go to the previous screen, like the browser's own Back button. For Back buttons on the page. */
export function back() {
  if (!moving && depth > 0) move(-1);
}

/** Draw the screen again if `name` is the one showing, for example after its data changed. */
export function refresh(name) {
  if (!moving && entries[depth].name === name) draw();
}

/**
 * For screens that wait for something (the database, a file) before they draw. Call it first;
 * the function it returns says true once another screen has been opened in the meantime. The
 * slow screen must then draw nothing, or it would cover the new one.
 */
export function leaveCheck() {
  const mine = visit;
  return () => mine !== visit;
}

/**
 * Run `fn` once, when the screen now showing is left inside the app: another screen, Exit or
 * Back. A refresh or a closed tab does not run it.
 */
export function onLeave(fn) {
  leaving = fn;
}

/** The browser moved to another entry: Back, Forward, or an answer to move(). */
async function onPopState(e) {
  moving = false;
  const from = entries[depth];
  if (from) from.scroll = window.scrollY;
  const leftQuiz = from?.name === "quiz";
  // Leaving a quiz is the same as Exit: it is over, so Forward must not start it again.
  if (leftQuiz) entries[depth] = undefined;
  depth = e.state?.depth ?? 0;
  // Exit goes home, so Back in a quiz does too. An entry we no longer know also leads home.
  if (depth > 0 && (leftQuiz || !entries[depth])) return move(-depth);
  const done = draw();
  const left = leaveCheck();
  await done;
  if (!left()) window.scrollTo(0, entries[depth].scroll); // back to where the user was in a long list
}

/** Open the first screen. Called once, after all views are registered. */
export function start() {
  history.scrollRestoration = "manual"; // we do it ourselves: the browser would scroll before the screen is drawn
  window.addEventListener("popstate", onPopState);
  const old = history.state?.depth ?? 0; // above 0 after a reload on an inner screen
  draw(); // entries[0], which is home
  if (old > 0) move(-old);
  else history.replaceState({ depth: 0 }, "");
}
