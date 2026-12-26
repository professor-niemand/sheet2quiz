/**
 * views/help.js: the Help tab. Quick start, offline use on each kind of device, moving data
 * between devices, how to lay out a spreadsheet, and how quizzes work.
 *
 * Only text. When one of these rules changes in engine.js, parse.js or setup.js, change it here too.
 *
 * Registered as "help".
 */
import { h, mount } from "../ui.js";
import { icon } from "../icons.js";
import { brand } from "../parts.js";
import { register } from "../router.js";

/** A panel with a heading and a list of short points. */
const points = (title, ...items) => h("section", { class: "panel" }, h("h2", {}, title), h("ul", { class: "points" }, items.map((t) => h("li", {}, t))));

/** Numbered steps, for things that must be done in this order. */
const steps = (...items) => h("ol", { class: "points" }, items.map((t) => h("li", {}, t)));

/** The steps for one kind of device, folded until its name is pressed. */
const device = (name, list) => h("details", { class: "device" }, h("summary", {}, icon("next"), name), list);

/** A small example table. The first row of `rows` holds the headings. */
const example = ([head, ...rows]) => h("div", { class: "table-scroll", tabindex: 0, role: "region", "aria-label": "Example spreadsheet" }, h("table", { class: "example" },
  h("thead", {}, h("tr", {}, head.map((t) => h("th", { scope: "col" }, t)))),
  h("tbody", {}, rows.map((r) => h("tr", {}, r.map((t) => h("td", {}, t)))))));

/** Render the help page. */
function help() {
  mount(
    brand("page-brand"),
    h("h1", {}, "Help"),
    h("section", { class: "panel" }, h("h2", {}, "Quick start"), steps(
      "Make a spreadsheet: column names in the first row, then one card per row. Save it as XLSX or CSV.",
      "In Libraries, press Import (on a computer, the drop area) and choose the file. No file yet? Press “Try a sample”, which is there until you have a library.",
      "Press the library. Choose the question column, the answer column and how many questions you want.",
      "Press Start and pick an answer. The full card is shown after each one.",
      "Progress shows your scores over time. Cards you missed wait under “To review”.")),
    h("section", { class: "panel" }, h("h2", {}, "Use it offline"),
      h("p", {}, "Open the app once while you are online. After that it works without a connection, in the same browser. Installing it adds an icon and its own window."),
      device("Android phone or tablet", steps(
        "Open this page in Chrome, Firefox or another browser.",
        "Open the browser's menu and choose Install app or Add to home screen. The wording differs between browsers.",
        "Open Sheet2Quiz from its new icon.")),
      device("iPhone or iPad", steps(
        "Open this page in Safari.",
        "Press Share, then Add to Home Screen. If you see Open as Web App, leave it on.",
        "Open Sheet2Quiz from its new icon once while online, and import your files there, not in Safari. The two keep separate data.",
        "Do install it: Safari can delete the data of a website you have not opened for a while.")),
      device("Computer: Windows, Linux or Chromebook", steps(
        "Open this page in Chrome, Edge, Chromium or Brave.",
        "Press the install icon at the end of the address bar, or look for Install in the browser's menu.",
        "Open Sheet2Quiz like any other program.",
        "Firefox on Windows has a similar button in the address bar. Where Firefox has none, bookmark this page: it opens offline too.")),
      device("Mac", steps(
        "In Safari, open the File menu and choose Add to Dock. In Chrome or Edge, press the install icon in the address bar.",
        "The app from Safari keeps its own data, so import your files there.")),
      h("p", { class: "hint" }, "Do not use a private window: it forgets everything when you close it. New versions download by themselves when you are online.")),
    h("section", { class: "panel" }, h("h2", {}, "Your data, and moving it to another device"),
      h("p", {}, "Libraries and history stay in this browser on this device. Nothing is uploaded, so other devices and browsers do not see them. Clearing the browser's data for this site deletes them."),
      steps(
        "On the old device, open Settings and press Back up. It saves everything to one file.",
        "Move that file to the other device, for example with a USB cable or stick.",
        "There, open Settings, press Restore and choose the file. Libraries that are not in the file are kept."),
      h("p", { class: "hint" }, "To share a single library, send its spreadsheet instead. A backup also holds your history.")),
    h("section", { class: "panel" }, h("h2", {}, "Your spreadsheet"),
      h("p", {}, "The first row holds the column names. Every row below it is one card. You need at least two columns, with any names you like."),
      example([["Country", "Capital", "Continent"], ["France", "Paris", "Europe"], ["Japan", "Tokyo", "Asia"], ["Peru", "Lima", "South America"]]),
      h("p", {}, "Optional: give a card its own wrong answers in columns headed “wrong 1”, “wrong 2” and “wrong 3”. The quiz then offers those instead of random ones, and shows these columns nowhere else."),
      example([["Question", "Answer", "wrong 1", "wrong 2", "wrong 3", "Explanation"], ["Increase £80 by 15%", "£92", "£12", "£95", "£68", "15% of £80 is £12. £80 + £12 = £92."]]),
      h("p", { class: "hint" }, "They are used only with the answer column the app picks by itself. Name that column “Answer”, or make the question and the answer your first two columns.")),
    points("Files",
      "CSV, TSV, TXT and XLSX files work. Save an old .xls file as .xlsx or .csv first.",
      "From an XLSX file with several sheets, you choose one before it is saved. When you import several files at once, a file that needs no check uses its first sheet.",
      "A percentage in an XLSX file arrives as a plain number: 25% becomes 0.25. Save the file as CSV to keep it as shown.",
      "Very large files import fastest as CSV."),
    points("How quizzes work",
      "Before each quiz you choose which column is the question and which is the answer.",
      "Wrong options are the card's own wrong answers, if it has any. The rest come from other answers in the same column. A card without a possible wrong option is skipped.",
      "Rows without a question or an answer are skipped. The same card is asked once per quiz.",
      "With several filters, a card must match all of them. A column can be a filter if it has 60 different values or fewer.",
      "Exit, or Back, leaves a quiz at once and saves nothing."),
    points("What the colours mean",
      "Known: you were right the last time you were asked.",
      "To review: you were wrong the last time you were asked.",
      "Not asked yet: this card has not come up."));
}

register("help", help);
