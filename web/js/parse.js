/**
 * parse.js: reads an imported spreadsheet file into a library table.
 *
 * Two third-party libraries do the file parsing. Both are committed in web/vendor/ and
 * loaded by index.html as plain scripts, so import works offline:
 *   window.Papa          Papa Parse, for .csv / .tsv / .txt
 *   window.readXlsxFile  read-excel-file, for .xlsx
 * This file decodes the text, chooses between them and hands plain 2D grids to
 * normalizeTable() in engine.js, which does the cleaning.
 *
 * Percentages: the XLSX reader gives each cell's value but not its number format, so a cell
 * shown as 25% in Excel arrives as 0.25. It is left as that number; guessing would be worse.
 *
 * Exports: parseFile
 */
import { normalizeTable } from "./engine.js";

const QUOTE_WARNING = "A quotation mark is opened but never closed, so some rows may have been joined together. Check the file and import it again.";

/**
 * The text of a CSV file. Strict UTF-8 first; bytes that are not valid UTF-8 are read as
 * Windows-1252, which older Excel versions save. TextDecoder drops a byte-order mark itself.
 */
function decodeText(bytes) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { return new TextDecoder("windows-1252").decode(bytes); }
}

/**
 * An XLSX date cell as text. The reader returns dates, times and both as a Date in UTC, so
 * only the parts that carry meaning are kept: "2023-03-15", "09:30" or "2023-03-15 18:00".
 */
function dateText(date) {
  // Excel stores a fraction of a day, so round away errors such as 09:29:59.999.
  const [day, clock] = new Date(Math.round(date.getTime() / 1000) * 1000).toISOString().slice(0, 19).split("T");
  const time = clock.endsWith(":00") ? clock.slice(0, 5) : clock;
  // A time on its own counts from Excel's day zero (1899-12-30, or 1904-01-01 on old Macs).
  if (day === "1899-12-30" || (day === "1904-01-01" && time !== "00:00")) return time;
  return time === "00:00" ? day : `${day} ${time}`;
}

/** Read one CSV or TSV file into { name, headers, rows, warnings }. */
async function readText(file, name) {
  const text = decodeText(await file.arrayBuffer());
  // Papa guesses the delimiter.
  const res = window.Papa.parse(text, { skipEmptyLines: "greedy" });
  const unclosed = res.errors.some((e) => e.code === "MissingQuotes");
  try {
    const table = normalizeTable(res.data);
    if (unclosed) table.warnings.unshift(QUOTE_WARNING);
    return { name, ...table };
  } catch (err) {
    // An open quote in the headings swallows the whole file: say that, not only "no data".
    throw unclosed ? new Error(`${err.message} ${QUOTE_WARNING}`) : err;
  }
}

/** Read every sheet of an XLSX file that has data. Legacy .xls is not supported by the reader. */
async function readWorkbook(file) {
  // read-excel-file v9 returns every sheet as [{ sheet, data }].
  const book = await window.readXlsxFile(file);
  const sheets = [];
  let problem;
  for (const { sheet, data } of book) {
    const grid = data.map((r) => r.map((c) => (c instanceof Date ? dateText(c) : c)));
    // An empty or cover sheet must not stop the others from being read.
    try { sheets.push({ name: sheet, ...normalizeTable(grid) }); } catch (err) { problem ??= err; }
  }
  if (!sheets.length) throw problem ?? new Error("The file has no sheets.");
  return sheets;
}

/**
 * Read a File chosen by the user. Resolves to { sheets: [{ name, headers, rows, warnings }] }
 * with at least one sheet; a CSV is one sheet named after the file.
 * Rejects with a readable Error for unsupported or empty files (the caller shows it).
 */
export async function parseFile(file) {
  const ext = file.name.split(".").pop().toLowerCase();
  if (ext === "xlsx") return { sheets: await readWorkbook(file) };
  if (ext === "csv" || ext === "tsv" || ext === "txt") {
    return { sheets: [await readText(file, file.name.replace(/\.[^.]+$/, ""))] };
  }
  throw new Error("Unsupported file type. Use .csv, .tsv or .xlsx. For an old .xls file, save it as .xlsx first.");
}
