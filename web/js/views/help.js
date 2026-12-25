/**
 * views/help.js: how to lay out a spreadsheet, how quizzes work, and where the data is.
 *
 * Only text. When one of these rules changes in engine.js, parse.js or setup.js, change it here too.
 *
 * Opens: the previous screen (back). Registered as "help".
 */
import { h, mount } from "../ui.js";
import { icon } from "../icons.js";
import { back, register } from "../router.js";

/** A panel with a heading and a list of short points. */
const points = (title, ...items) => h("section", { class: "panel" }, h("h2", {}, title), h("ul", { class: "points" }, items.map((t) => h("li", {}, t))));

/** A small example table. The first row of `rows` holds the headings. */
const example = ([head, ...rows]) => h("div", { class: "table-scroll", tabindex: 0, role: "region", "aria-label": "Example spreadsheet" }, h("table", { class: "example" },
  h("thead", {}, h("tr", {}, head.map((t) => h("th", { scope: "col" }, t)))),
  h("tbody", {}, rows.map((r) => h("tr", {}, r.map((t) => h("td", {}, t)))))));

/** Render the help page. */
function help() {
  mount(
    h("div", { class: "screen-head" },
      h("button", { type: "button", class: "icon-only quiet back", "aria-label": "Back", title: "Back", onclick: back }, icon("back", 24)),
      h("h1", {}, "Help")),
    h("section", { class: "panel" }, h("h2", {}, "Your spreadsheet"),
      h("p", {}, "The first row holds the column names. Every row below it is one card. You need at least two columns, with any names you like."),
      example([["Country", "Capital", "Continent"], ["France", "Paris", "Europe"], ["Japan", "Tokyo", "Asia"], ["Peru", "Lima", "South America"]])),
    points("Files",
      "CSV, TSV, TXT and XLSX files work. Save an old .xls file as .xlsx or .csv first.",
      "From an XLSX file with several sheets, you choose one before it is saved. When you import several files at once, a file that needs no check uses its first sheet.",
      "A percentage in an XLSX file arrives as a plain number: 25% becomes 0.25. Save the file as CSV to keep it as shown.",
      "Very large files import fastest as CSV."),
    points("How quizzes work",
      "Before each quiz you choose which column is the question and which is the answer.",
      "Wrong options come from other answers in the same column, so it needs at least two different answers.",
      "Rows without a question or an answer are skipped. The same card is asked once per quiz.",
      "With several filters, a card must match all of them. A column can be a filter if it has 60 different values or fewer.",
      "Exit, or Back, leaves a quiz at once and saves nothing."),
    points("What the colours mean",
      "Known: you were right the last time you were asked.",
      "To review: you were wrong the last time you were asked.",
      "Not asked yet: this card has not come up."),
    points("Your data",
      "Everything stays on this device. Clearing the browser's data for this site deletes it.",
      "Back up saves all libraries and history to one file. Restore loads it again, also on another device."));
}

register("help", help);
