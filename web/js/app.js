/**
 * app.js: entry point. Loaded by index.html as a module.
 *
 * Project map (web/js):
 *   engine.js   quiz logic, pure functions (tested in Node)
 *   parse.js    reads CSV / XLSX files
 *   db.js       saving and loading (IndexedDB), backup, storage protection
 *   backup.js   checks a backup file before it is saved (tested in Node)
 *   stats.js    past quizzes: scores, card states, sessions (tested in Node)
 *   resume.js   keeps an unfinished quiz (tested in Node)
 *   library.js  tiles, order and search of the library list (tested in Node)
 *   version.js  the version number and the address of the code
 *   ui.js       DOM helpers, toast, file download
 *   parts.js    pieces shared by screens: logo, state bar, missed card
 *   icons.js    inline SVG icons
 *   router.js   opens screens by name, Back button (tested in Node)
 *   theme.js    colour theme (plain script in <head>)
 *   update.js   offline cache and "New version ready"
 *   views/      one file per screen: home, import, setup, quiz, results, progress, session, settings, help
 *
 * This file only wires things together: it loads the views (each registers itself with
 * the router), fills the bottom bar, opens the home screen and turns on offline use.
 */
import { h } from "./ui.js";
import { icon } from "./icons.js";
import { brand } from "./parts.js";
import { go, start } from "./router.js";
import { startOffline } from "./update.js";

// Importing a view file registers its screen with the router (see the end of each file).
import "./views/home.js";
import "./views/import.js";
import "./views/setup.js";
import { offerResume } from "./views/quiz.js";
import "./views/results.js";
import "./views/progress.js";
import "./views/session.js";
import "./views/settings.js";
import "./views/help.js";

// ----- Bottom bar (a side menu on wide screens) and Exit -----
/** One button of the bottom bar. ui.js (setNav) marks the current one, using data-place. */
const place = (name, iconName, label) => h("button", { type: "button", "data-place": name, onclick: () => go(name) },
  h("span", { class: "nav-icon" }, icon(iconName, 22)), label);
document.getElementById("nav").append(brand(), place("home", "libraries", "Libraries"), place("progress", "chart", "Progress"), place("settings", "settings", "Settings"), place("help", "help", "Help"));

// Exit shows during a quiz only (see setExit in ui.js). It only needs its label here.
document.getElementById("exitBtn").replaceChildren(icon("exit", 18), h("span", {}, "Exit"));

// ----- Start -----
start();
offerResume(); // after a refresh or a closed tab during a quiz

// Offline support: the service worker caches the app so it opens without a connection.
startOffline();
