/**
 * views/settings.js: the Settings tab.
 *
 * Three panels:
 *   Your data  back up, restore, and whether the browser promised not to clear the data
 *   Theme      Auto, Light, Dim, Dark (applied and remembered by theme.js)
 *   About      version, help, and a link to the code
 *
 * Opens: "help". Registered as "settings".
 */
import { h, mount, toast, download, plural } from "../ui.js";
import { icon } from "../icons.js";
import { go, refresh, leaveCheck, register } from "../router.js";
import * as db from "../db.js";
import { parseBackup, backupStatus } from "../backup.js";
import { daysAgo } from "../library.js";
import { APP_VERSION, CODE_URL } from "../version.js";

// What to tell the user about the browser's storage promise (see db.protectStorage): title and hint.
const STORAGE_TEXT = {
  protected: ["Storage protected", "Your browser will not clear this data by itself. Back up now and then anyway."],
  unprotected: ["Storage not protected", "Your browser may clear this data if space runs low. Press to ask it not to."],
  unknown: ["Storage", "This browser does not say whether it keeps the data. Back up regularly."],
};

/** The inside of a settings row: icon, title with a hint under it, and something at the end. */
const rowParts = (iconName, title, hint, end) => [icon(iconName, 22),
  h("span", { class: "setting-text" }, h("strong", {}, title), h("span", { class: "hint" }, hint)), end];

/** A row that does something when pressed. */
const actionRow = (iconName, title, hint, onclick, end = icon("next")) =>
  h("button", { type: "button", class: "setting", onclick }, rowParts(iconName, title, hint, end));

/** A row that only tells something. */
const infoRow = (iconName, title, hint, end = null) => h("div", { class: "setting" }, rowParts(iconName, title, hint, end));

// ---------- Your data ----------

/** Save everything to one backup file and remember the date. */
async function backUp() {
  try {
    const now = Date.now(); // before reading, so a quiz finished meanwhile still counts as new
    const done = await download(`sheet2quiz-backup-${new Date(now).toISOString().slice(0, 10)}.json`, await db.exportAll(), "application/json");
    if (!done) return;
    db.noteBackup(now);
    toast("Backup ready");
    refresh("settings");
  } catch (err) { toast(err.message); }
}

/** Check a backup file, say what is in it, and load it if the user agrees. */
async function restore(file) {
  try {
    const text = await file.text();
    const { libraries, sessions } = parseBackup(text);
    const contents = `${libraries.length} ${libraries.length === 1 ? "library" : "libraries"} and ${plural(sessions.length, "quiz result")}`;
    if (!confirm(`This backup holds ${contents}. Restore it? Libraries it does not contain are kept. The same ones are replaced by the copy in the backup.`)) return;
    await db.importAll(text);
    toast("Backup restored");
    refresh("settings");
  } catch (err) { toast(err.message); }
}

/** "Last backup 3 days ago". */
function backupText(last) {
  if (last === null) return "No backup yet. Saves all libraries and history to one file";
  const days = daysAgo(last);
  return days <= 0 ? "Last backup today" : days === 1 ? "Last backup yesterday" : `Last backup ${days} days ago`;
}

/** The row about the browser's storage promise. It can be pressed only while asking makes sense. */
function storageRow(status) {
  const [title, hint] = STORAGE_TEXT[status];
  if (status !== "unprotected") return infoRow("shield", title, hint, status === "protected" ? h("span", { class: "ok" }, icon("check")) : null);
  return actionRow("shield", title, hint, async () => {
    const answer = await db.protectStorage();
    toast(answer === "protected" ? "Storage protected" : "Your browser did not agree. Use Back up instead.");
    refresh("settings");
  });
}

// ---------- Theme ----------

/** One button per theme. The chosen one is marked for screen readers too. */
function themeButtons() {
  const buttons = window.appTheme.names.map((name) => h("button", { type: "button", "data-theme-name": name,
    onclick: () => { window.appTheme.set(name); mark(); } }, window.appTheme.label(name)));
  /** Mark the button of the theme in use. */
  const mark = () => buttons.forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.themeName === window.appTheme.get())));
  mark();
  return h("div", { class: "themes", role: "group", "aria-label": "Theme" }, buttons);
}

/** Render the Settings tab. */
async function settings() {
  const left = leaveCheck();
  const [sessions, storage] = await Promise.all([db.allSessions(), db.storageStatus()]);
  if (left()) return;
  const last = db.lastBackup();
  const { due } = backupStatus(last, sessions);

  // Hidden file picker; the Restore row opens it.
  const picker = h("input", { type: "file", accept: ".json", hidden: true, onchange: (e) => {
    const file = e.target.files[0];
    e.target.value = ""; // so choosing the same file again after an error works
    if (file) restore(file);
  } });

  mount(
    h("h1", {}, "Settings"),
    h("section", { class: "panel settings" }, h("h2", {}, "Your data"),
      actionRow("download", "Back up", backupText(last), backUp, due ? h("span", { class: "pill due" }, "Due") : icon("next")),
      actionRow("upload", "Restore", "Load a backup file. You see what is in it first", () => picker.click()),
      storageRow(storage), picker),
    h("section", { class: "panel" }, h("h2", {}, "Theme"), themeButtons()),
    h("section", { class: "panel settings" }, h("h2", {}, "About"),
      infoRow("info", `Version ${APP_VERSION}`, "New versions download by themselves when you are online"),
      actionRow("book", "Help and file format", "How to lay out a spreadsheet", () => go("help")),
      // A normal link: the app itself never connects to GitHub, only the browser does when it is pressed.
      h("a", { class: "setting", href: CODE_URL, target: "_blank", rel: "noopener noreferrer" },
        rowParts("file", "Open source", "MIT licence, code on GitHub (opens a website)", icon("next")))),
    h("p", { class: "footnote muted" }, "No accounts, no tracking. Nothing you import leaves this device."));
}

register("settings", settings);
