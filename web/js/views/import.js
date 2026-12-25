/**
 * views/import.js: takes the chosen spreadsheet files one by one and saves them as libraries.
 *
 * A single file always stops at "Check your import": sheet (when there are several), first rows,
 * warnings, and what to do when a library already has that name. With several files, only those
 * with warnings or a name clash stop; the others are saved straight away, and a summary at the
 * end lists what worked and what did not. Nothing is saved from a check screen until its button
 * is pressed.
 *
 * Receives: job = { files, index: 0, log: [], direct? }. `direct` saves without any check (the
 * sample). The job remembers how far it got, so drawing the screen again never saves a file twice.
 * Opens: "home" when done, the previous screen (back). Registered as "import".
 */
import { h, mount, toast, plural } from "../ui.js";
import { icon } from "../icons.js";
import { go, back, refresh, register, leaveCheck } from "../router.js";
import * as db from "../db.js";
import { parseFile } from "../parse.js";
import { guessColumns } from "../engine.js";
import { findSameName, freeName } from "../library.js";

const PREVIEW_ROWS = 3;

// ---------- Saving ----------

/** Note how one file ended, for the summary, and move on to the next. */
function finishFile(job, ok, text) {
  job.log.push({ ok, file: job.files[job.index].name, text });
  job.index++;
}

/**
 * Save one sheet: over the library `update`, or as a new library called `name`. Resolves once
 * saved and rejects with a readable Error. job.saving lets a redrawn screen wait for it.
 */
function save(job, { sheet, name, update, several }) {
  const { headers, rows } = sheet;
  const write = update ? db.updateLibrary(update.id, sheet)
    : db.saveLibrary({ id: db.uid(), name, headers, rows, createdAt: Date.now() });
  const done = write.then(() => {
    const from = several ? `, from the sheet "${sheet.name}"` : "";
    finishFile(job, true, `${update ? "Updated" : "Imported"} ${update?.name ?? name}: ${plural(rows.length, "card")}${from}`);
    db.protectStorage(); // a good moment to ask: the user now has something worth keeping
    refresh("home"); // the user may have gone back while this was saving
  });
  job.saving = done.catch(() => {});
  return done;
}

// ---------- The screens ----------

/** Back button and title. */
const head = (title) => h("div", { class: "screen-head" },
  h("button", { type: "button", class: "icon-only quiet back", "aria-label": "Back", title: "Back", onclick: back }, icon("back", 24)),
  h("h1", {}, title));

/** The first rows of a sheet, with the likely question and answer columns marked. */
function preview({ headers, rows }) {
  const { qCol, aCol } = guessColumns(headers);
  const mark = (c) => (c === qCol || c === aCol ? "likely" : "");
  return h("div", { class: "panel preview table-scroll", tabindex: "0", role: "region", "aria-label": "First rows of the file" },
    h("table", {},
      h("thead", {}, h("tr", {}, headers.map((name, c) => h("th", { scope: "col", class: mark(c) }, name)))),
      h("tbody", {}, rows.slice(0, PREVIEW_ROWS).map((row) => h("tr", {}, row.map((cell) => h("td", {}, h("div", {}, cell))))))));
}

/** What to do when a library already has this name. `choose` is told "update" or "add". */
function clash(match, choose) {
  const option = (value, text) => h("label", { class: "choice" },
    h("input", { type: "radio", name: "clash", value, checked: value === "update", onchange: () => choose(value) }), text);
  return h("fieldset", { class: "panel clash" },
    h("legend", {}, `You already have a library called ${match.name}`),
    option("update", "Update it and keep my history"),
    option("add", "Add as a separate library"),
    h("p", { class: "hint" }, "Updating replaces its cards with these. History stays with cards whose question, answer and column names are unchanged."));
}

/** "Check your import" for one file. `match` is the library with the same name, or null. */
function check(job, sheets, name, match, libs) {
  const file = job.files[job.index];
  const batch = job.files.length > 1;
  let sheet = sheets[0];
  let choice = "update";

  const status = h("span", { class: "pill" });
  const size = h("span", { class: "hint" });
  const details = h("div", {});
  const button = h("button", { type: "button", class: "primary big", id: "importBtn" });
  const skip = batch ? h("button", { type: "button", class: "quiet big", onclick: () => { finishFile(job, false, "Skipped"); run(job); } }, "Skip this file") : null;
  /** Both buttons wait during a save: a second tap must not import twice or skip the next file. */
  const busy = (on) => { for (const b of [button, skip]) if (b) b.disabled = on; };

  /** Redraw everything that depends on the chosen sheet. The picker stays, so it keeps focus. */
  const show = () => {
    const clean = !sheet.warnings.length;
    status.className = `pill ${clean ? "good" : "due"}`;
    status.replaceChildren(icon(clean ? "check" : "info", 16), clean ? "Looks good" : "Please check");
    size.textContent = `${plural(sheet.rows.length, "card")}, ${plural(sheet.headers.length, "column")}`;
    button.textContent = `Import ${plural(sheet.rows.length, "card")}`;
    details.replaceChildren(preview(sheet), ...(clean ? [] : [h("div", { class: "warnings", role: "status" },
      icon("info", 20), h("ul", {}, sheet.warnings.map((w) => h("li", {}, w))))]));
  };

  const picker = sheets.length > 1 ? h("label", { class: "field" }, "Sheet",
    h("select", { id: "sheet", onchange: (e) => { sheet = sheets[Number(e.target.value)]; show(); } },
      sheets.map((s, i) => h("option", { value: i }, `${s.name} (${i + 1} of ${sheets.length})`)))) : null;

  button.addEventListener("click", async () => {
    busy(true);
    const left = leaveCheck();
    const update = match && choice === "update" ? match : null;
    try {
      await save(job, { sheet, name: match ? freeName(name, libs) : name, update, several: sheets.length > 1 });
    } catch (err) {
      busy(false); // stay here, so the user can try again or leave
      return toast(err.message);
    }
    if (!left()) run(job);
  });
  show();

  mount(
    head("Check your import"),
    batch ? h("p", { class: "muted" }, `File ${job.index + 1} of ${job.files.length}`) : null,
    h("div", { class: "panel" },
      h("div", { class: "file-head" }, icon("file", 24), h("div", {}, h("strong", {}, file.name), size), status),
      picker),
    details,
    match ? clash(match, (value) => { choice = value; }) : null,
    h("div", { class: "actionbar" }, button, skip));
}

/** All files are dealt with: one file says so in a short message, several get a summary. */
function summary(job) {
  if (job.files.length === 1) {
    toast(job.log[0].text);
    return go("home");
  }
  const worked = job.log.filter((entry) => entry.ok).length;
  mount(
    h("h1", {}, "Import finished"),
    h("p", { class: "muted" }, `${worked} of ${plural(job.log.length, "file")} imported.`),
    h("ul", { class: "cards summary" }, job.log.map((entry) => h("li", { class: entry.ok ? "ok" : "bad" },
      icon(entry.ok ? "check" : "exit", 20),
      h("div", {}, h("strong", {}, entry.file), h("p", {}, entry.ok ? entry.text : `Not imported. ${entry.text}`))))),
    h("div", { class: "actionbar" }, h("button", { type: "button", class: "primary big", onclick: () => go("home") }, "Done")));
}

/** Work through the files until one needs checking, or all are done. Draws the screen. */
async function run(job) {
  const left = leaveCheck();
  await job.saving; // a save started before the screen was drawn again
  while (!left() && job.index < job.files.length) {
    const file = job.files[job.index];
    mount(head("Importing"), h("p", { class: "muted", role: "status" }, `Reading ${file.name}…`));
    try {
      const { sheets } = await parseFile(file);
      const libs = await db.listLibraries();
      if (left()) return;
      const name = file.name.replace(/\.[^.]+$/, "");
      const match = findSameName(libs, name);
      const needsCheck = !job.direct && (job.files.length === 1 || sheets[0].warnings.length > 0 || match);
      if (needsCheck) return check(job, sheets, name, match, libs);
      await save(job, { sheet: sheets[0], name: freeName(name, libs), several: sheets.length > 1 });
    } catch (err) {
      if (left()) return;
      finishFile(job, false, err.message);
    }
  }
  if (!left()) summary(job);
}

register("import", run);
