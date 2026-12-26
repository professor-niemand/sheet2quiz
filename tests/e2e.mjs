// Browser smoke test: drives the real app in Chromium through the whole user journey.
// Run with: npm run test:e2e   (needs Playwright with a browser, and python3 for a static server)
//
// Covers: the first screen and its sample, import (CSV and XLSX), the bottom bar, Back in the browser, search,
// the order of the libraries, card states, Settings (backup date, theme, help), several filters that must all match,
// choosing which columns show after an answer (and remembering all of it), the quiz, the Exit
// button, results, past quizzes, loading again while offline, empty cells being
// left off the card, guessed columns, the remembered question count, blank cells in filters, fair
// options, repeated cards, one saved result per quiz, bad and good backups, failed saves, deleting a library,
// the import check, several files at once, updating a library with its history, renaming, cards to
// review, Windows-1252 files and line breaks inside cells, and retries that are saved with
// their answers but left out of the averages, the security rule (including a large XLSX file), the old
// theme setting, "New version ready", the quiz screen (folded options, keys, a long question, continuing
// after a refresh), cards with their own wrong answers, whole words in the import preview, very long words at 320px, a few keyboard-only
// steps and the computer layout.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import assert from "node:assert/strict";

const { chromium } = createRequire(import.meta.url)("playwright"); // global install, or: npm i -D playwright

const PORT = 8123;
// Serve a copy of ./web the way a static host would. A copy, so the test can publish a "new version".
const site = mkdtempSync(join(tmpdir(), "sheet2quiz-"));
cpSync("web", site, { recursive: true });
const server = spawn("python3", ["-m", "http.server", String(PORT), "-d", site], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } }); // phone-sized
const page = await ctx.newPage();

// Playwright only notices file pickers while something listens, and it needs a moment to start. Listening
// from here on means a picker opened by a key press is never missed.
page.on("filechooser", () => {});

// Collect anything the page reports as an error; the test fails at the end if there is any.
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

const btn = (name) => page.getByRole("button", { name });
const body = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const chip = (text) => page.locator(".show-cols .chip", { hasText: text }).locator("input"); // "Shown after each answer" boxes
const filter = (n) => page.locator(".filter").nth(n);                                         // n-th filter block
const setChip = (text) => page.locator(".sets .chip", { hasText: text });                      // All, To review, Not asked
const available = () => setChip("All").innerText();                                           // "All N"
const start = () => page.locator(".actionbar button.primary");                                // "Start N questions"
const asked = async () => (await start().innerText()).match(/\d+/)?.[0];                        // the N of that button
const amount = (text) => page.locator(".amounts .chip", { hasText: text }).locator("input");
/** Choose "Other" and type a number of questions. */
const setCount = async (text) => { await amount("Other").check(); await page.fill("#count", text); await page.locator("#count").blur(); };
const openColumns = () => page.locator(".panel-row").click();
const columnsSummary = () => page.locator(".panel-row .hint").innerText();
const csv = (name, text) => ({ name: name + ".csv", mimeType: "text/csv", buffer: Buffer.from(text) });
const choose = (files) => page.setInputFiles("#importFiles", files);
/** Import one file from the Libraries tab and confirm the check screen. */
const importOne = async (file) => { await choose(file); await page.locator("#importBtn").click(); await title("Libraries").waitFor(); };

const rows = page.locator("ul.libs > li");                                                     // the libraries on the first tab
const row = (name) => page.locator("ul.libs > li", { hasText: name });
const tab = (place) => page.locator(`#nav [data-place=${place}]`);                              // a button of the bottom bar
const title = (name) => page.getByRole("heading", { name, exact: true, level: 1 });
const libCount = () => rows.count();

/** Press the browser's Back button, and give the app a moment to draw. */
const goBack = async () => { await page.evaluate(() => history.back()); await page.waitForTimeout(300); };

/** Open one of the four tabs. Goes back first when the bottom bar is hidden. */
async function open(place) {
  for (let i = 0; i < 5 && !(await tab(place).isVisible()); i++) await goBack();
  await tab(place).click();
  await title({ home: "Libraries", progress: "Progress", settings: "Settings", help: "Help" }[place]).waitFor();
  await page.waitForTimeout(200); // pressing the current tab draws it again
}
const goHome = () => open("home");

/** From the results screen: Done, then the Progress tab, which shows the library used last. */
const pastQuizzes = async () => { await btn("Done").click(); await open("progress"); await page.waitForSelector("button.session"); };

/** Open the setup screen of a library on the first tab. */
const study = async (library) => { await library.locator("button.lib").click(); await page.waitForSelector("#qCol"); };

/** Delete a library with the menu on its setup screen. */
async function removeLibrary(name) {
  await goHome();
  const before = await libCount();
  await study(row(name));
  await page.locator(".menu summary").click();
  page.once("dialog", (d) => d.accept());
  await btn("Delete library").click();
  await title("Libraries").waitFor();
  assert.equal(await libCount(), before - 1, "only that library is deleted");
}

/** In filter block n, leave only the listed values ticked. */
async function keepOnly(n, wanted) {
  const chips = filter(n).locator(".chip");
  for (let i = 0; i < (await chips.count()); i++) {
    const text = (await chips.nth(i).innerText()).trim();
    if (!wanted.includes(text)) await chips.nth(i).locator("input").uncheck();
  }
}

/** A minimal zip file, which is what an XLSX is. `files` is { path: text }. */
function zip(files) {
  const parts = [], index = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(path), data = Buffer.from(text), packed = deflateRawSync(data);
    const shared = Buffer.alloc(26); // fields that both headers repeat
    shared.writeUInt16LE(20, 0); shared.writeUInt16LE(8, 4); // zip version 2.0, "deflate"
    shared.writeUInt32LE(crc32(data), 10); shared.writeUInt32LE(packed.length, 14); shared.writeUInt32LE(data.length, 18);
    shared.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04"), shared, name, packed]);
    const entry = Buffer.alloc(46);
    entry.write("PK\x01\x02"); entry.writeUInt16LE(20, 4); shared.copy(entry, 6); entry.writeUInt32LE(offset, 42);
    parts.push(local); index.push(entry, name); offset += local.length;
  }
  const directory = Buffer.concat(index), end = Buffer.alloc(22), count = index.length / 2;
  end.write("PK\x05\x06"); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

/** An XLSX whose sheet is over 512 KB unpacked, so the reader hands it to a worker. */
function largeXlsx() {
  const ns = "http://schemas.openxmlformats.org";
  const cell = (ref, text) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
  const rows = Array.from({ length: 6000 }, (_, i) => `<row r="${i + 1}">${cell("A" + (i + 1), "question " + i)}${cell("B" + (i + 1), "answer " + i)}</row>`);
  return zip({
    "[Content_Types].xml": `<Types xmlns="${ns}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    "_rels/.rels": `<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${ns}/spreadsheetml/2006/main" xmlns:r="${ns}/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${ns}/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="${ns}/spreadsheetml/2006/main"><sheetData>${rows.join("")}</sheetData></worksheet>`,
  });
}

try {
  await page.goto(`http://localhost:${PORT}/`);
  await btn("Try a sample").waitFor(); // the screen is drawn after the database has loaded

  // ----- First screen: how it works and the sample. No Exit -----
  assert.equal(await page.locator("ol.steps li").count(), 3, "three steps explained");
  assert.equal(await page.locator("#search").count(), 0, "no search without libraries");
  assert.ok(await page.locator("#exitBtn").isHidden(), "Exit is hidden outside a quiz");
  assert.equal(await tab("home").getAttribute("aria-current"), "page");
  await btn("Try a sample").click();
  await row("World capitals").waitFor();
  assert.match(await row("World capitals").innerText(), /10 cards · Not started/);
  assert.equal(await page.locator(".review-banner").count(), 0, "nothing to review yet");

  // ----- Back in the browser: previous screen; in a quiz the same as Exit -----
  await tab("settings").click();
  await title("Settings").waitFor();
  await tab("help").click();
  await title("Help").waitFor();
  assert.equal(await tab("help").getAttribute("aria-current"), "page");
  assert.equal(await page.locator("details.device[open]").count(), 0, "device steps start folded");
  await page.locator("details.device summary", { hasText: "iPhone" }).click();
  await page.getByText("Press Share, then Add to Home Screen").waitFor();
  await tab("progress").click();
  await title("Progress").waitFor();
  await goBack();
  await title("Libraries").waitFor();
  await study(row("World capitals"));
  assert.ok(await page.locator("#nav").isHidden(), "no bottom bar on the setup screen");
  await start().click();
  await page.waitForSelector(".option");
  assert.ok(await page.locator("#nav").isHidden(), "no bottom bar during a quiz");
  await goBack();
  await title("Libraries").waitFor();
  await page.evaluate(() => history.forward());
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".option").count(), 0, "Forward does not bring the quiz back");
  await title("Libraries").waitFor();
  assert.match(await row("World capitals").innerText(), /Not started/, "Back saved nothing");
  // A reload on an inner screen starts at home, and Back still works afterwards.
  await study(row("World capitals"));
  await page.reload();
  await title("Libraries").waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => history.state.depth), 0, "back at the first history entry");
  await removeLibrary("World capitals");
  await btn("Try a sample").waitFor();

  // ----- Import a CSV and an XLSX -----
  await choose("samples/world-capitals.csv");
  await title("Check your import").waitFor();
  assert.ok(await page.locator("#nav").isHidden(), "no bottom bar during an import");
  assert.match(await page.locator(".file-head").innerText(), /world-capitals\.csv[\s\S]*10 cards, 5 columns[\s\S]*Looks good/);
  assert.equal(await page.locator(".preview tbody tr").count(), 3, "first three rows shown");
  await goBack();
  await title("Libraries").waitFor();
  assert.equal(await libCount(), 0, "leaving the check screen saves nothing");
  await importOne("samples/world-capitals.csv");
  await choose("samples/world-capitals.xlsx");
  await page.getByText("You already have a library called world-capitals").waitFor();
  await page.getByLabel("Add as a separate library").check();
  await page.locator("#importBtn").click();
  await title("Libraries").waitFor();
  await rows.nth(1).waitFor();
  assert.equal(await libCount(), 2, "both imports listed");

  // ----- Setup: two filters that must BOTH match -----
  await study(rows.first());
  assert.equal(await page.locator(".filter").count(), 0, "no filters to start with");
  assert.ok(await page.locator("#exitBtn").isHidden(), "Exit is hidden on the setup screen");

  await btn(/^Add (a|another) filter$/).click();
  assert.equal(await filter(0).locator(".filter-col").inputValue(), "2", "first filter suggests Continent");
  await keepOnly(0, ["Europe"]);
  assert.match(await available(), /^All 3$/, "Europe: France, Spain, Italy");

  await btn(/^Add (a|another) filter$/).click();
  assert.equal(await filter(1).locator(".filter-col").inputValue(), "3", "second filter suggests Language");
  assert.ok(await filter(0).locator('.filter-col option[value="3"]').isDisabled(), "a column can only be used once");
  await keepOnly(1, ["French", "Spanish"]);
  assert.match(await available(), /^All 2$/, "Europe AND (French or Spanish): France, Spain");

  // ----- Setup: hide two columns on the card -----
  await setCount("2");
  await openColumns();
  await chip("Fun fact").uncheck();
  await chip("Language").uncheck();
  assert.match(await columnsSummary(), /3 of 5/);
  assert.ok(await chip("Country").isDisabled(), "question column locked on");
  assert.ok(await chip("Capital").isDisabled(), "answer column locked on");
  await btn("Done").click();
  await start().click();

  // ----- Quiz: two questions, the second answered wrongly on purpose -----
  assert.ok(await page.locator("#exitBtn").isVisible(), "Exit is visible during a quiz");
  for (let n = 0; n < 2; n++) {
    await page.waitForSelector(".option");
    const q = await page.locator(".question").innerText();
    assert.ok(["France", "Spain"].includes(q), "both filters respected: " + q);
    assert.match(await page.locator(".qlabel").textContent(), / · Country$/, "library and question column above the question");
    const rightAnswer = { France: "Paris", Spain: "Madrid" }[q];
    const pick = n === 1 ? page.locator(".option", { hasNotText: rightAnswer }).first() : page.locator(".option", { hasText: rightAnswer }).first();
    await pick.click();
    await page.waitForSelector(".flashcard");
    assert.ok((await page.locator(".option .tag").count()) >= 1, "right/wrong tagged with text");
    assert.equal(await page.locator(".flashcard dl > div").count(), 2, "answer and the one other chosen column; the question is above");
    assert.equal(await page.locator(".flashcard dt", { hasText: "Fun fact" }).count(), 0, "hidden column not shown");
    assert.equal(await page.locator(".flashcard .is-answer").count(), 1, "answer row emphasised");
    assert.ok(await page.locator("#exitBtn").isVisible(), "Exit still visible after answering");
    await page.locator("#nextBtn").click();
  }

  // ----- Results and history (history must name both filters) -----
  await page.waitForSelector(".score");
  assert.equal((await page.locator(".score").innerText()).replace(/\s+/g, " "), "1/2");
  assert.ok(await page.locator("#exitBtn").isHidden(), "Exit is hidden again on the results screen");
  await pastQuizzes();
  assert.equal(await page.locator("button.session").count(), 1, "one quiz in history");
  assert.match(await page.locator("button.session").innerText(), /Europe, (French, Spanish|Spanish, French)/, "the list names the filter values");
  await page.locator("button.session").click();
  await page.getByRole("button", { name: "Delete this quiz" }).waitFor();
  assert.match(await page.locator("#app").innerText(), /Continent \(Europe\); Language \(French, Spanish\)/, "its own screen lists both filters");
  assert.equal(await page.locator(".missed").count(), 1, "and the card that was missed");
  assert.match(await page.locator(".missed").innerText(), /Your pick: .+\s+Answer: /);

  // ----- Everything is remembered per library, and can be changed again before the next quiz -----
  await goHome();
  await study(rows.first());
  assert.equal(await page.locator(".filter").count(), 2, "both filters remembered");
  assert.match(await available(), /^All 2$/, "remembered filters still match two cards");
  await openColumns();
  assert.equal(await chip("Fun fact").isChecked(), false, "column choice remembered");
  await chip("Fun fact").check();
  assert.match(await columnsSummary(), /4 of 5/, "can be changed again");
  await btn("Done").click();
  await filter(1).locator(".remove-filter").click();
  assert.equal(await page.locator(".filter").count(), 1, "a filter can be removed");
  assert.match(await available(), /^All 3$/, "removing a filter widens the cards again");

  // ----- Exit: instant, no question, nothing saved -----
  await start().click();
  await page.waitForSelector(".option");
  await page.locator("#exitBtn").click();
  await title("Libraries").waitFor(); // Exit goes straight to the first tab
  assert.ok(await page.locator("#exitBtn").isHidden());
  await study(rows.first());
  await page.locator(".menu summary").click();
  await btn("Past quizzes").click();
  await page.waitForSelector("button.session");
  assert.equal(await page.locator("button.session").count(), 1, "the exited quiz was not saved");

  // ----- Settings: four themes, and the choice is remembered -----
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme ?? "auto");
  const pressed = () => page.locator(".themes [aria-pressed=true]").innerText();
  await open("settings");
  assert.equal(await theme(), "auto");
  assert.equal(await pressed(), "Auto");
  const backgrounds = new Set();
  for (const name of ["Light", "Dark", "Dim"]) {
    await page.locator(".themes button", { hasText: name }).click();
    assert.equal(await theme(), name.toLowerCase());
    assert.equal(await pressed(), name);
    backgrounds.add(await body());
  }
  assert.equal(backgrounds.size, 3, "three distinct backgrounds");
  await page.reload();
  await title("Libraries").waitFor();
  assert.equal(await theme(), "dim", "theme persists");

  // ----- Settings: the last backup, and "Due" after 14 days with new history -----
  await open("settings");
  assert.match(await page.locator(".settings").last().innerText(), /Version \d+\.\d+\.\d+/);
  assert.match(await page.locator("a.setting").getAttribute("href"), /^https:\/\/github\.com\//);
  const backupRow = page.locator(".setting", { hasText: "Back up" }).first();
  assert.match(await backupRow.innerText(), /No backup yet/);
  assert.equal(await page.locator(".pill.due").count(), 0, "the first quiz was today, so nothing is due");
  await page.evaluate(() => localStorage.setItem("sheet2quiz-last-backup", String(Date.now() - 15 * 86400000)));
  await page.reload();
  await open("settings");
  assert.match(await backupRow.innerText(), /Last backup 15 days ago\s+Due/);
  const [file] = await Promise.all([page.waitForEvent("download"), backupRow.click()]);
  assert.match(file.suggestedFilename(), /^sheet2quiz-backup-.*\.json$/);
  await page.getByText("Last backup today").waitFor();
  assert.equal(await page.locator(".pill.due").count(), 0);

  // ----- Offline: the service worker must serve the app and the saved data must still be there -----
  await page.reload();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector("h1");
  await title("Libraries").waitFor();
  await rows.first().waitFor();
  assert.equal(await libCount(), 2, "data present offline");

  // ----- Empty cells are left off the card -----
  // The "Notes" cell is empty for hello and the "Example" cell is empty for bye.
  const gappy = "Word,Meaning,Example,Notes\nhello,greeting,Hello there,\nbye,farewell,,Informal\n";
  await importOne(csv("gaps", gappy));
  await study(rows.first()); // a new library comes first
  await start().click();
  for (let n = 0; n < 2; n++) {
    await page.waitForSelector(".option");
    const q = await page.locator(".question").innerText();
    await page.locator(".option", { hasText: { hello: "greeting", bye: "farewell" }[q] }).first().click();
    await page.waitForSelector(".flashcard");
    const labels = await page.locator(".flashcard dt").allTextContents();
    const values = await page.locator(".flashcard dd").allTextContents();
    assert.equal(labels.length, 2, `${q}: answer and one filled extra column only: ${labels}`);
    assert.ok(values.every((v) => v.trim() !== ""), `${q}: no empty value on the card`);
    assert.ok(q === "hello" ? labels.includes("Example") && !labels.includes("Notes") : labels.includes("Notes") && !labels.includes("Example"), `${q}: the empty column is skipped`);
    await page.locator("#nextBtn").click();
  }

  // ----- Setup guesses columns by name, remembers the wanted count, and can filter on blank cells -----
  /** Import a CSV given as text and open its setup screen. */
  const studyCsv = async (name, text) => {
    await goHome();
    await importOne(csv(name, text));
    await study(row(name));
  };

  // Row 5 repeats row 1. "Spanish" has two right answers. Two rows have no topic.
  await studyCsv("phase-two", "Topic,QUESTION,Answer\nA,Spanish,Spain\nA,Spanish,Peru\n,French,France\n,Thai,Thailand\nA,spanish,spain\n");
  assert.equal(await page.locator("#qCol").inputValue(), "1", "question column found by name");
  assert.equal(await page.locator("#aCol").inputValue(), "2", "answer column found by name");
  assert.match(await available(), /^All 4$/, "the repeated card counts once");
  assert.equal(await asked(), "4", "10 wanted, 4 available");
  await setCount("3");
  await setCount("");
  assert.equal(await page.locator("#count").inputValue(), "3", "an empty count goes back to the last valid number");
  assert.equal(await asked(), "3");
  await btn(/^Add (a|another) filter$/).click();
  assert.equal(await filter(0).locator(".filter-col").inputValue(), "0", "filter suggests Topic");
  assert.match(await available(), /^All 4$/, "blank topics are ticked at first");
  await keepOnly(0, ["No Topic"]);
  assert.match(await available(), /^All 2$/, "only the cards without a topic");
  assert.equal(await asked(), "2", "never more than the cards available");
  await filter(0).locator(".chip", { hasText: /^A$/ }).locator("input").check();
  assert.equal(await asked(), "3", "back to the number asked for");
  await setCount("4");

  // ----- Fair options, and a double tap on "See results" saves one result -----
  await start().click();
  for (let n = 0; n < 4; n++) {
    await page.waitForSelector(".option");
    const q = await page.locator(".question").innerText();
    const options = await page.locator(".option .text").allInnerTexts();
    if (q === "Spanish") assert.ok(!(options.includes("Spain") && options.includes("Peru")), "only one right answer offered: " + options);
    await page.locator(".option").first().click();
    // Two clicks in the same moment, before the first one has finished saving.
    if (n === 3) await page.evaluate(() => { const b = document.getElementById("nextBtn"); b.click(); b.click(); });
    else await page.locator("#nextBtn").click();
  }
  await page.waitForSelector(".score");
  await pastQuizzes();
  assert.equal(await page.locator("button.session").count(), 1, "one result saved");
  assert.match(await page.locator("button.session").innerText(), /A, No Topic|No Topic, A/, "history names the blank value");

  // ----- Nothing to ask: the setup screen says why -----
  await studyCsv("one-answer", "Q,A\n1,yes\n2,yes\n");
  assert.match(await page.locator(".status").innerText(), /no wrong answer to offer/);
  await start().click();
  assert.equal(await page.locator(".option").count(), 0, "no quiz with a single option");

  // ----- Cards that bring their own wrong answers: used as options, shown nowhere else -----
  await studyCsv("own-wrong", "question,answer,Wrong 1,wrong 2,wrong 3,explanation\n"
    + "Increase £80 by 15%,£92,£12,£95,£68,15% of £80 is £12. £80 + £12 = £92.\n");
  const texts = (selector) => page.locator(selector).allTextContents();
  const ordinary = ["question", "answer", "explanation"];
  /** The setup screen offers only the ordinary columns, and has guessed the first two. */
  const checkOwnSetup = async () => {
    for (const id of ["#qCol", "#aCol"]) assert.deepEqual(await texts(`${id} option`), ordinary);
    assert.deepEqual([await page.locator("#qCol").inputValue(), await page.locator("#aCol").inputValue()], ["0", "1"]);
    assert.deepEqual(await texts(".show-cols .chip"), ordinary);
    assert.equal(await columnsSummary(), "All 3 columns");
    assert.equal(await page.locator(".filter").count(), 0);
  };
  await checkOwnSetup();
  assert.match(await available(), /^All 1$/, "the only card can be asked");
  await btn("Add a filter").click();
  assert.deepEqual(await texts(".filter-col option"), ordinary);
  await btn(/^Remove the filter on/).click();

  // Choices saved by 0.8.0 can point at the wrong columns.
  await page.evaluate(async () => {
    const lib = (await (await import("/js/db.js")).listLibraries()).find((l) => l.name === "own-wrong");
    localStorage.setItem("last:" + lib.id, JSON.stringify({ qCol: 0, aCol: 2, set: "all", count: 10, filters: [{ col: 3, values: ["£95"] }], show: [0, 1, 2, 3, 4, 5] }));
  });
  await goHome();
  await study(row("own-wrong"));
  await checkOwnSetup();

  await start().click();
  await page.waitForSelector(".option");
  // An unfinished quiz of 0.8.0 lists every column.
  await page.evaluate(() => {
    const quiz = JSON.parse(localStorage.getItem("sheet2quiz-unfinished"));
    quiz.parts[0].opts.showCols = [0, 1, 2, 3, 4, 5];
    localStorage.setItem("sheet2quiz-unfinished", JSON.stringify(quiz));
  });
  await page.reload();
  await btn("Continue").click();
  await page.waitForSelector(".option");
  assert.deepEqual((await texts(".option .text")).sort(), ["£12", "£68", "£92", "£95"]);
  await page.locator(".option", { hasText: "£95" }).click();
  assert.deepEqual(await texts(".flashcard dt"), ["answer", "explanation"], "no wrong columns on the card");
  await page.locator("#nextBtn").click();
  await page.waitForSelector(".score");
  const missedText = async () => (await page.locator(".missed").innerText());
  assert.match(await missedText(), /Your pick: £95[\s\S]*explanation: 15%/);
  assert.doesNotMatch(await missedText(), /wrong \d/i, "no wrong columns in missed cards");
  await pastQuizzes();
  await page.locator("button.session").first().click();
  await page.waitForSelector(".missed");
  assert.doesNotMatch(await missedText(), /wrong \d/i, "no wrong columns in past quizzes");

  // Remove these libraries again so the counts below stay the same.
  for (const name of ["phase-two", "one-answer", "own-wrong"]) await removeLibrary(name);

  // ----- Restore: a bad file changes nothing, also when only its second library is bad -----
  const restore = (text) => page.setInputFiles("input[type=file][accept='.json']", { name: "backup.json", mimeType: "application/json", buffer: Buffer.from(text) });
  const oldLib = { id: "old-lib", name: "Old backup", headers: ["Country", "Capital"], rows: [["France", "Paris"], ["Spain", "Madrid"]], createdAt: 1 };
  // An older session: a single `filter` instead of a `filters` list.
  const oldSession = { id: "old-session", libraryId: "old-lib", date: 1, qCol: 0, aCol: 1, qName: "Country", aName: "Capital", filter: { col: "Country", values: ["Spain"] }, total: 2, correct: 1, percent: 50, missed: [1] };
  await open("settings");
  await restore("not json");
  await page.getByText("This is not a Sheet2Quiz backup file. Nothing was changed.").waitFor();
  await restore(JSON.stringify({ version: 1, libraries: [oldLib, { ...oldLib, id: "bad", rows: undefined }], sessions: [] }));
  await page.getByText(/Library 2 has a missing or wrong list of rows/).waitFor();
  await restore(JSON.stringify({ version: 1, libraries: [oldLib], sessions: [{ ...oldSession, percent: "1%;background:url(http://evil.example/x.png)" }] }));
  await page.getByText(/Quiz result 1 has a missing or wrong percent/).waitFor();
  await page.reload();
  await rows.first().waitFor();
  assert.equal(await libCount(), 3, "bad backups changed nothing");

  // ----- Restore: says what is in the file, and "Cancel" changes nothing -----
  await open("settings");
  let question = "";
  page.once("dialog", (d) => { question = d.message(); d.dismiss(); });
  await restore(JSON.stringify({ version: 1, libraries: [oldLib], sessions: [oldSession] }));
  await page.waitForTimeout(300);
  assert.match(question, /1 library and 1 quiz result\./);
  await goHome();
  assert.equal(await libCount(), 3, "nothing restored after Cancel");

  // ----- Restore: a good, older file. Past quizzes must not use a style attribute -----
  await open("settings");
  page.once("dialog", (d) => d.accept());
  await restore(JSON.stringify({ version: 1, libraries: [oldLib], sessions: [oldSession] }));
  await page.getByText("Backup restored").waitFor();
  const oldRow = row("Old backup");
  await open("progress");
  await page.locator("#progressLibrary").selectOption({ label: "Old backup" });
  await page.locator("button.session", { hasText: "Spain" }).waitFor();
  assert.equal(await page.locator(".past [style]").count(), 0, "no style attributes built from stored data");

  // ----- Failed saves: a message, nothing half saved, and the results still show -----
  /** Make every save fail (as a full disk would), or work again. */
  const breakSaving = (broken) => page.evaluate((b) => {
    const proto = IDBObjectStore.prototype;
    window.realPut ??= proto.put;
    proto.put = b ? function (...args) { const r = window.realPut.apply(this, args); this.transaction.abort(); return r; } : window.realPut;
  }, broken);
  await goHome();
  await breakSaving(true);
  await choose("samples/world-capitals.csv");
  await page.locator("#importBtn").click();
  await page.getByText(/^Could not save/).waitFor();
  await goHome();
  assert.equal(await libCount(), 4, "a failed import adds nothing");
  await study(oldRow);
  await setCount("1");
  await start().click();
  await page.locator(".option").first().click();
  await page.locator("#nextBtn").click();
  await page.waitForSelector(".score");
  assert.match(await page.locator(".save-warning").innerText(), /Not saved.*not in your history/, "results show with a warning");
  await breakSaving(false);

  // ----- Deleting a library also removes its history and its remembered settings -----
  const remembered = () => page.evaluate(() => localStorage.getItem("last:old-lib"));
  assert.ok(await remembered(), "settings were remembered");
  await removeLibrary("Old backup");
  assert.equal(await libCount(), 3);
  assert.equal(await remembered(), null, "its settings are gone");

  // ----- Reading files: Windows-1252, warnings before saving, line breaks on the card -----
  // Row 3 has no price and is one cell short. é and £ are single Windows-1252 bytes.
  const messy = Buffer.from('Item,Price\n"caf\xE9\nau lait",\xA33\ntea\nbun,\xA31\n', "latin1");
  await choose({ name: "messy.csv", mimeType: "text/csv", buffer: messy });
  const warning = page.locator(".warnings");
  await warning.waitFor();
  assert.match(await warning.innerText(), /fewer cells than the headings \(first: row 3\)/);
  assert.match(await warning.innerText(), /likely answer column/);
  await page.locator("#importBtn").click();
  await title("Libraries").waitFor();
  await study(row("messy"));
  await start().click();
  for (let n = 0; n < 2; n++) {
    await page.waitForSelector(".option");
    const isCafe = (await page.locator(".question").innerText()).includes("au lait");
    await page.locator(".option", { hasText: isCafe ? "£3" : "£1" }).click();
    if (isCafe) assert.equal(await page.locator(".question").innerText(), "café\nau lait", "line break kept on the card");
    await page.locator("#nextBtn").click();
  }
  await page.waitForSelector(".score");

  // ----- A retry is saved and labelled, but does not change the average, best or last score -----
  /** Answer the question on screen, wrongly only for the word `miss` (the order is shuffled), and continue. */
  const answer = async (miss) => {
    await page.waitForSelector(".option");
    const word = await page.locator(".question").innerText();
    const correct = { one: "uno", two: "dos" }[word];
    await page.locator(".option", word === miss ? { hasNotText: correct } : { hasText: correct }).first().click();
    await page.locator("#nextBtn").click();
  };
  const change = () => page.locator(".change").innerText();
  await studyCsv("numbers", "Word,Meaning\none,uno\ntwo,dos\n");
  await setCount("2");
  await start().click();
  await answer("two");
  await answer("two");
  await page.waitForSelector(".score");
  assert.equal(await change(), "First quiz");
  assert.match(await page.locator(".missed").innerText(), /two\s+Your pick: uno\s+Answer: dos/, "results show the pick and the right answer");
  await btn("Retry these").click();
  await answer();
  await page.locator(".score", { hasText: "1/1" }).waitFor();
  assert.equal(await change(), "Last quiz: 50%", "compared with the quiz before the retry");
  await pastQuizzes();
  assert.equal(await page.locator("button.session").count(), 2, "quiz and retry are both listed");
  assert.match(await page.locator(".average").innerText(), /Average 50%\s+1 quiz · best 50%/, "only the quiz counts");
  assert.match(await page.locator("button.session").first().innerText(), /1 missed card\s+Retry\s+1\/1/);
  assert.match(await page.locator("button.session").last().innerText(), /All cards\s+1\/2/);

  // ----- Delete one past quiz, with Undo -----
  await page.locator("button.session").last().click();
  await btn("Delete this quiz").click();
  await title("Progress").waitFor();
  await page.waitForFunction(() => document.querySelectorAll("button.session").length === 1);
  await btn("Undo").click();
  await page.waitForFunction(() => document.querySelectorAll("button.session").length === 2);
  const saved = await page.evaluate(async () => (await (await import("/js/db.js")).allSessions()).sort((a, b) => b.date - a.date)[0]);
  assert.equal(saved.kind, "retry");
  assert.deepEqual(saved.answers.map((a) => [typeof a.key, a.ok]), [["string", true]], "answers are saved with a key");
  await goHome();
  // "one" was right in the quiz, "two" in the retry: every answer counts for the state of a card.
  assert.equal(await row("numbers").locator(".states").getAttribute("aria-label"), "2 known, 0 to review, 0 not asked yet");
  assert.match(await rows.first().innerText(), /numbers\s+2 cards · Today/, "the library used last comes first");
  assert.match(await page.locator(".review-banner").innerText(), /^1 card to review/, "the one missed in the very first quiz");

  // ----- Practise: cards to review from two libraries, saved as one review each -----
  await studyCsv("colours", "Word,Meaning\nred,rojo\nblue,azul\n");
  await setCount("1");
  await start().click();
  await page.waitForSelector(".option");
  const wrong = { red: "azul", blue: "rojo" }[await page.locator(".question").innerText()];
  await page.locator(".option", { hasText: wrong }).click();
  await page.locator("#nextBtn").click();
  await page.waitForSelector(".score");
  await goHome();
  await btn("Practise").click();
  await page.locator(".option").first().click();
  await page.reload();
  await page.locator("dialog.resume").waitFor();
  assert.match(await page.locator("dialog.resume").innerText(), /Cards to review: 1 of 2 answered/);
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Continue", "Enter continues, not discards");
  await page.keyboard.press("Enter");
  await page.locator(".option").first().click();
  await page.locator("#nextBtn").click();
  await page.waitForSelector(".score");
  assert.equal(await change(), "Cards from 2 libraries");
  const practised = await page.evaluate(async () => (await (await import("/js/db.js")).allSessions()).sort((a, b) => b.date - a.date).slice(0, 2));
  assert.deepEqual(practised.map((x) => [x.kind, x.total]), [["review", 1], ["review", 1]]);
  assert.notEqual(practised[0].libraryId, practised[1].libraryId);
  await removeLibrary("colours");

  // ----- Progress by category -----
  await studyCsv("groups", "Word,Meaning,Group\none,uno,low\ntwo,dos,low\nnine,nueve,high\n");
  await start().click();
  for (let n = 0; n < 3; n++) {
    await page.locator(".option").first().click();
    await page.locator("#nextBtn").click();
  }
  await page.waitForSelector(".score");
  await pastQuizzes();
  assert.deepEqual(await page.locator(".category-name").allInnerTexts(), ["low", "high"]);
  await page.selectOption("#categoryColumn", { label: "Word" });
  assert.equal(await page.locator(".categories li").count(), 3);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `progress fits at ${width}px`);
  }
  await removeLibrary("groups");

  // ----- Security rule: a large XLSX still imports (the reader needs a worker for it) -----
  await importOne({ name: "large.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: largeXlsx() });
  await row("large").waitFor();

  // ----- Same name: update the library and keep its history -----
  const before = await libCount();
  await choose(csv("numbers", "Word,Meaning\nthree,tres\none,uno\ntwo,dos\n"));
  await page.getByText("You already have a library called numbers").waitFor();
  assert.ok(await page.getByLabel("Update it and keep my history").isChecked(), "updating is the first choice");
  await page.locator("#importBtn").click();
  await title("Libraries").waitFor();
  await page.getByText("Updated numbers: 3 cards").waitFor();
  assert.equal(await libCount(), before, "no second library");
  assert.equal(await row("numbers").locator(".states").getAttribute("aria-label"), "2 known, 0 to review, 1 not asked yet");

  // ----- Rename, from the library menu -----
  await study(row("numbers"));
  assert.equal(await setChip("To review").innerText(), "To review 0");
  assert.ok(await setChip("To review").locator("input").isDisabled(), "nothing to review");
  assert.equal(await setChip("Not asked").innerText(), "Not asked 1");
  await page.locator(".menu summary").click();
  await btn("Rename").click();
  await page.fill("#libName", "numbers in Spanish");
  await btn("Save name").click();
  await title("numbers in Spanish").waitFor();

  // ----- Several files at once, dropped on the screen: only problems stop, then a summary -----
  await goHome();
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(["Q,A\n1,x\n2,y\n"], "dropped.csv"));
    data.items.add(new File(["nothing"], "picture.png"));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer: data, cancelable: true }));
  });
  await title("Import finished").waitFor();
  assert.match(await page.locator("ul.summary").innerText(), /dropped\.csv\s+Imported dropped: 2 cards[\s\S]*picture\.png\s+Not imported\. Unsupported file type/);
  await btn("Done").click();
  await title("Libraries").waitFor();
  assert.equal(await libCount(), before + 1);
  await choose([csv("fine", "Q,A\n1,x\n2,y\n"), csv("short", "Q,A\n1,x\n2\n3,z\n")]);
  await title("Check your import").waitFor();
  assert.match(await page.locator(".file-head").innerText(), /short\.csv/, "only the file with a warning stops");
  await btn("Skip this file").click();
  await title("Import finished").waitFor();
  assert.match(await page.locator("ul.summary").innerText(), /Skipped/);
  await btn("Done").click();
  await title("Libraries").waitFor();
  await removeLibrary("fine");

  // ----- Cards to review can be asked on their own, and count as a review -----
  await study(row("dropped"));
  await start().click();
  for (let n = 0; n < 2; n++) {
    await page.waitForSelector(".option");
    const right = { 1: "x", 2: "y" }[await page.locator(".question").innerText()];
    await page.locator(".option", n ? { hasText: right } : { hasNotText: right }).first().click();
    await page.locator("#nextBtn").click();
  }
  await page.waitForSelector(".score");
  await btn("Another round").click();
  await setChip("To review").locator("input").check();
  assert.equal(await asked(), "1");
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `setup fits at ${width}px`);
  }
  await start().click();
  await page.locator(".option").first().click();
  await page.locator("#nextBtn").click();
  await page.waitForSelector(".score");
  const review = await page.evaluate(async () => (await (await import("/js/db.js")).allSessions()).sort((a, b) => b.date - a.date)[0]);
  assert.equal(review.kind, "review");
  await removeLibrary("dropped");

  // ----- Search: shown from 6 libraries, and only narrows the list -----
  assert.equal(await libCount(), 6);
  await page.fill("#search", "NUMB");
  assert.equal(await libCount(), 1);
  await page.fill("#search", "zzz");
  await page.getByText("No library has that name.").waitFor();
  await page.fill("#search", "");
  assert.equal(await libCount(), 6);

  // ----- Phone widths: nothing scrolls sideways, and buttons are large enough -----
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    for (const place of ["home", "progress", "settings", "help"]) {
      await open(place);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${place} fits at ${width}px`);
      const small = await page.locator("button:visible, a:visible, select:visible").evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().height < 44).map((el) => el.textContent));
      assert.deepEqual(small, [], `touch targets on ${place}`);
      const logo = page.locator("main .brand img");
      assert.equal(await logo.count(), place === "progress" ? 0 : 1, `logo on ${place}`);
      if (place !== "progress") assert.ok(await logo.evaluate((el) => el.complete && el.naturalWidth > 0), "the logo loads");
    }
  }
  await goHome();

  // ----- The theme saved by an earlier version is copied to our own name -----
  await page.evaluate(() => { localStorage.removeItem("sheet2quiz-theme"); localStorage.setItem("theme", "dark"); });
  await page.reload();
  await rows.first().waitFor();
  assert.equal(await theme(), "dark", "old theme choice kept");
  assert.equal(await page.evaluate(() => localStorage.getItem("sheet2quiz-theme")), "dark");

  // ----- Quiz screen: a long question, folded options, keys, no logo button -----
  await page.setViewportSize({ width: 390, height: 740 });
  const long = "Which process moves water molecules from a dilute solution to a more concentrated one through a partially permeable membrane?!!!!!";
  assert.equal(long.length, 130);
  await goHome();
  await importOne(csv("cells", `Question,Answer,Notes\n${long},Osmosis,Water only\nQ2,Diffusion,a\nQ3,Respiration,b\nQ4,Transport,c\n`));
  await study(row("cells"));
  await setCount("4");
  await start().click();
  const visibleOptions = () => page.locator(".option:visible").count();
  let seenLong = false;
  for (let n = 0; n < 4; n++) {
    await page.waitForSelector(".option:not(:disabled)");
    assert.equal(await page.locator("#appbar button, #appbar a").count(), 1, "Exit is the only thing to press in the top bar");
    assert.equal(await page.locator(".segments span").count(), 4);
    const q = await page.locator(".question").innerText();
    const correct = { [long]: "Osmosis", Q2: "Diffusion", Q3: "Respiration", Q4: "Transport" }[q];
    const texts = await page.locator(".option .text").allInnerTexts();
    await page.keyboard.press(String(texts.findIndex((t) => t !== correct) + 1)); // answer wrongly, by key
    await page.locator("#nextBtn").waitFor();
    assert.equal(await visibleOptions(), 2, "only the pick and the right answer");
    assert.equal(await page.evaluate(() => document.activeElement.id), "nextBtn");
    assert.match(await page.locator(".quiz [role=status]").textContent(), new RegExp(`The answer is ${correct}`));
    if (q === long) {
      seenLong = true;
      const bar = await page.locator(".actionbar").boundingBox();
      const answerRow = await page.locator(".flashcard .is-answer").boundingBox();
      assert.ok(answerRow.y + answerRow.height <= bar.y, "the card is visible without scrolling");
    }
    await btn("Show the other options").click();
    assert.equal(await visibleOptions(), 4);
    await page.locator("#nextBtn").focus();
    await page.keyboard.press("Enter");
  }
  assert.ok(seenLong);
  await page.waitForSelector(".score");
  assert.equal(await page.locator("#quizStatus > *").count(), 0, "progress is gone after the quiz");

  // ----- A refresh during a quiz: offered once. Exit still saves nothing -----
  const dialog = page.locator("dialog.resume");
  await btn("Another round").click();
  await start().click();
  await page.locator(".option").first().click();
  await page.reload();
  await dialog.waitFor();
  assert.match(await dialog.innerText(), /cells: 1 of 4 answered/);
  await btn("Continue").click();
  await page.waitForSelector(".option");
  assert.equal(await page.locator("#quizStatus .count").innerText(), "2/4");
  await page.reload();
  await dialog.waitFor();
  await btn("No, discard it").click();
  await page.reload();
  await rows.first().waitFor();
  await page.waitForTimeout(300);
  assert.equal(await dialog.count(), 0, "offered only once");
  await study(row("cells"));
  await start().click();
  await page.locator(".option").first().click();
  await page.locator("#exitBtn").click();
  await title("Libraries").waitFor();
  await page.reload();
  await rows.first().waitFor();
  await page.waitForTimeout(300);
  assert.equal(await dialog.count(), 0, "Exit saves nothing");
  await removeLibrary("cells");

  // ----- Import check: long words stay whole, and the table scrolls sideways -----
  await choose(csv("wide", "Topic,Question,Answer,Extra,More\nPhotosynthesis,Electrophysiology,Mitochondria,Chromatography,Thermoregulation\n"));
  await title("Check your import").waitFor();
  const preview = await page.locator(".preview").evaluate((el) => ({ scrolls: el.scrollWidth > el.clientWidth,
    wrapped: [...el.querySelectorAll("td > div")].filter((d) => d.getClientRects()[0].height > 2 * parseFloat(getComputedStyle(d).lineHeight)).length }));
  assert.deepEqual(preview, { scrolls: true, wrapped: 0 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "only the table scrolls");
  await goBack();
  await title("Libraries").waitFor();
  await page.setViewportSize({ width: 390, height: 800 });

  // ----- Very long words: nothing scrolls sideways at 320px. Escape and Undo by keyboard -----
  const word = "Pneumono".repeat(8);
  const fits = async (screen) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${screen} fits with a long word`);
  await page.setViewportSize({ width: 320, height: 800 });
  await choose(csv(word, `Q,A,${word}\n${word},${word}a,${word}\n${word}q,${word}b,${word}x\n`));
  await title("Check your import").waitFor();
  await fits("import check");
  await page.locator("#importBtn").click();
  await title("Libraries").waitFor();
  await fits("libraries");
  await study(row(word));
  await btn("Add a filter").click();
  await fits("setup");
  await page.locator(".menu summary").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".menu").getAttribute("open"), null, "Escape closes the menu");
  assert.equal(await page.evaluate(() => document.activeElement.tagName), "SUMMARY", "focus is back on the menu button");
  await start().click();
  for (let n = 0; n < 2; n++) {
    await page.waitForSelector(".option:not(:disabled)");
    await fits("question");
    await page.keyboard.press("1");
    await page.locator("#nextBtn").waitFor();
    await fits("answer");
    await page.keyboard.press("Enter");
  }
  await page.waitForSelector(".score");
  await fits("results");
  await pastQuizzes();
  await fits("progress");
  await page.locator("button.session").click();
  await btn("Delete this quiz").waitFor();
  await fits("past quiz");
  await btn("Delete this quiz").click();
  await title("Progress").waitFor();
  await page.getByText("No quizzes yet").waitFor();
  await page.keyboard.press("Shift+Tab");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Undo", "Undo is one step back from the heading");
  await page.keyboard.press("Enter");
  await page.waitForSelector("button.session");
  await removeLibrary(word);

  // ----- Computer layout: side menu, two columns, search beside the title, drop area -----
  for (const width of [900, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await goHome();
    const menu = await page.locator("#nav").boundingBox();
    assert.deepEqual([menu.x, menu.y, menu.width, menu.height], [0, 0, 220, 800], "side menu");
    assert.ok(await page.locator("#nav .brand").isVisible() && await page.locator("main .brand").isHidden(), "logo once, in the side menu");
    const one = await rows.nth(0).boundingBox(), two = await rows.nth(1).boundingBox();
    assert.ok(one.y === two.y && two.x > one.x, "two columns");
    const heading = await title("Libraries").boundingBox(), search = await page.locator("#search").boundingBox();
    assert.ok(search.x > heading.x + heading.width && search.y < heading.y + heading.height, "search beside the title");
    assert.ok(await page.locator(".import-btn").isHidden(), "the drop area replaces Import");
    await page.locator(".drop-area").focus();
    await Promise.all([page.waitForEvent("filechooser"), page.keyboard.press("Enter")]);
    for (const place of ["home", "progress", "settings", "help"]) {
      await open(place);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${place} fits at ${width}px`);
    }
  }
  await goHome();
  await study(rows.first());
  assert.ok(await page.locator("#nav").isHidden(), "no side menu on the setup screen");
  await page.setViewportSize({ width: 390, height: 800 });
  await goHome();
  assert.ok(await page.locator(".drop-area").isHidden() && await page.locator(".import-btn").isVisible(), "a phone has the Import button");

  // ----- A new version: offered, hidden during a quiz, and other apps' caches are left alone -----
  await ctx.setOffline(false); // offline since the offline check above; a new version needs the network
  await page.evaluate(async () => { await navigator.serviceWorker.ready; await caches.open("field-guide-v1"); });
  const bar = page.locator(".update-bar");
  assert.equal(await bar.count(), 0, "no update offered yet");
  await study(row("numbers"));
  await start().click();
  await page.waitForSelector(".option");
  const worker = readFileSync(join(site, "sw.js"), "utf8");
  writeFileSync(join(site, "sw.js"), worker.replace(/const VERSION = "[^"]+"/, 'const VERSION = "v-next"'));
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update(); });
  await bar.waitFor({ state: "attached" });
  assert.ok(await bar.isHidden(), "not offered during a quiz");
  await page.locator("#exitBtn").click();
  await bar.waitFor();
  assert.match(await bar.innerText(), /New version ready/);
  await Promise.all([page.waitForEvent("load"), bar.getByRole("button", { name: "Reload" }).click()]);
  await rows.first().waitFor();
  assert.deepEqual((await page.evaluate(() => caches.keys())).sort(), ["field-guide-v1", "sheet2quiz-v-next"]);
  assert.equal(await bar.count(), 0);

  assert.deepEqual(errors.filter((e) => !/net::ERR_INTERNET_DISCONNECTED/.test(e)), [], "no console errors");
  console.log("E2E OK");
} finally {
  await browser.close();
  server.kill();
  rmSync(site, { recursive: true, force: true });
}
