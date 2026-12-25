// Unit tests for web/js/parse.js (reading spreadsheet files). Run with: npm test
// parse.js only needs the two vendored readers on `window`, so it runs in Node too. The XLSX
// files are built here, cell by cell, so each test shows exactly what the file holds.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { parseFile } from "../web/js/parse.js";

/** Load a vendored plain script (UMD) without a browser. */
function vendor(name) {
  const module = { exports: {} };
  new Function("module", "exports", readFileSync(new URL(`../web/vendor/${name}`, import.meta.url), "utf8"))(module, module.exports);
  return module.exports;
}
globalThis.window = { Papa: vendor("papaparse.min.js"), readXlsxFile: vendor("read-excel-file.min.js") };

/** A stand-in for the File the browser hands over: a Blob with a name. */
const file = (name, content) => Object.assign(new Blob([content]), { name });
const csv = async (content) => (await parseFile(file("t.csv", content))).sheets[0];

// ---------- A tiny XLSX writer ----------

/** Zip files without compression: all that a test workbook needs. */
function zip(files) {
  const local = [], central = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(path), data = Buffer.from(text), head = Buffer.alloc(30), dir = Buffer.alloc(46);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4);
    head.writeUInt32LE(crc32(data), 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22);
    head.writeUInt16LE(name.length, 26);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6);
    dir.writeUInt32LE(crc32(data), 16); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(name.length, 28); dir.writeUInt32LE(offset, 42);
    local.push(head, name, data);
    central.push(dir, name);
    offset += head.length + name.length + data.length;
  }
  const size = central.reduce((n, b) => n + b.length, 0), end = Buffer.alloc(22), count = Object.keys(files).length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(count, 8); end.writeUInt16LE(count, 10);
  end.writeUInt32LE(size, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}

/**
 * Build a workbook. `sheets` is [[name, rows]]; a cell is text, or { n, fmt } for a number
 * with a built-in Excel number format (9 = percent, 14 = date, 20 = time, 22 = date and time).
 */
function xlsx(sheets) {
  const formats = [0, 9, 14, 20, 22];
  const cell = (v, ref) => typeof v === "string"
    ? `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${v}</t></is></c>`
    : `<c r="${ref}" s="${formats.indexOf(v.fmt ?? 0)}"><v>${v.n}</v></c>`;
  const sheetXml = (rows) => `<worksheet><sheetData>${rows.map((row, r) =>
    `<row r="${r + 1}">${row.map((v, c) => cell(v, String.fromCharCode(65 + c) + (r + 1))).join("")}</row>`).join("")}</sheetData></worksheet>`;
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  return zip({
    "[Content_Types].xml": "<Types/>",
    "xl/workbook.xml": `<workbook xmlns:r="${rel}"><sheets>${sheets.map(([name], i) =>
      `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships>${sheets.map((_, i) =>
      `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="s" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `<styleSheet><cellXfs>${formats.map((id) => `<xf numFmtId="${id}"/>`).join("")}</cellXfs></styleSheet>`,
    ...Object.fromEntries(sheets.map(([, rows], i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(rows)])),
  });
}

// ---------- Text encodings (4a) ----------

test("UTF-8 is read as UTF-8, with or without a byte-order mark", async () => {
  for (const bom of ["", "\uFEFF"]) {
    const s = await csv(bom + "Item,Price\nbun,£5 – €6\n");
    assert.deepEqual(s.headers, ["Item", "Price"]);
    assert.deepEqual(s.rows, [["bun", "£5 – €6"]]);
  }
});

test("a file that is not valid UTF-8 is read as Windows-1252", async () => {
  // "Item,Price / café,£5 – €6" as Excel on Windows saves it: é=E9, £=A3, dash=96, euro=80.
  const bytes = Buffer.from("Item,Price\ncaf\xE9,\xA35 \x96 \x806\n", "latin1");
  assert.deepEqual((await csv(bytes)).rows, [["café", "£5 – €6"]]);
});

// ---------- Warnings (4b) ----------

test("a tidy file has no warnings", async () => {
  assert.deepEqual((await csv("Q,A\n1,x\n2,y\n")).warnings, []);
  assert.deepEqual((await csv("Only\n1\n2\n")).warnings, [], "one column: the delimiter guess is not a problem");
});

test("an unclosed quote is reported", async () => {
  const s = await csv('Q,A\n1,"x\n2,y\n3,z\n');
  assert.ok(s.warnings.some((w) => /quotation mark/.test(w)), s.warnings.join());
});

test("an unclosed quote in the headings explains why nothing was found", async () => {
  await assert.rejects(csv('Q,"A\n1,x\n2,y\n'), /quotation mark/);
});

test("kept line breaks inside a quoted cell", async () => {
  assert.deepEqual((await csv('Q,A\n1,"one\ntwo"\n')).rows, [["1", "one\ntwo"]]);
});

// ---------- XLSX: sheets, percentages, dates (13a) ----------

test("every sheet with data is returned, empty ones are left out", async () => {
  const bytes = xlsx([["Cover", []], ["Animals", [["Q", "A"], ["dog", "Hund"]]], ["Food", [["Q", "A"], ["bread", "Brot"]]]]);
  const { sheets } = await parseFile(file("book.xlsx", bytes));
  assert.deepEqual(sheets.map((s) => s.name), ["Animals", "Food"]);
  assert.deepEqual(sheets[1].rows, [["bread", "Brot"]]);
});

test("a workbook with no data is refused", async () => {
  await assert.rejects(parseFile(file("book.xlsx", xlsx([["Empty", []]]))), /column names/);
});

test("dates, times and both together keep their meaning", async () => {
  const bytes = xlsx([["S", [["What", "When"],
    ["date", { n: 45000, fmt: 14 }], ["time", { n: 0.3958333333333333, fmt: 20 }],
    ["midnight", { n: 0, fmt: 20 }], ["both", { n: 45000.75, fmt: 22 }]]]]);
  const { sheets } = await parseFile(file("book.xlsx", bytes));
  assert.deepEqual(sheets[0].rows.map((r) => r[1]), ["2023-03-15", "09:30", "00:00", "2023-03-15 18:00"]);
});

test("the reader does not say a number is a percentage, so the number is left as it is", async () => {
  const bytes = xlsx([["S", [["What", "Share"], ["half", { n: 0.5, fmt: 9 }]]]]);
  assert.deepEqual((await parseFile(file("book.xlsx", bytes))).sheets[0].rows, [["half", "0.5"]]);
});

test("the sample workbook still reads", async () => {
  const bytes = readFileSync(new URL("../samples/world-capitals.xlsx", import.meta.url));
  const [sheet] = (await parseFile(file("world-capitals.xlsx", bytes))).sheets;
  assert.deepEqual(sheet.headers, ["Country", "Capital", "Continent", "Language", "Fun fact"]);
  assert.deepEqual(sheet.warnings, []);
});

test("a CSV is one sheet named after the file", async () => {
  const { sheets } = await parseFile(file("my.words.csv", "Q,A\n1,x\n"));
  assert.deepEqual(sheets.map((s) => s.name), ["my.words"]);
});
