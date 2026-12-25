/**
 * library.test.mjs: unit tests for web/js/library.js, which works out how the library list
 * looks, and for the bundled sample. Run with: npm test
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TILE_COLOURS, tileLetters, tileColour, lastUsed, sortByUse, searchLibraries, daysAgo, dayText, findSameName, freeName, remapChoices } from "../web/js/library.js";

test("tileLetters: initials of the first and last word, or the first two letters", () => {
  assert.equal(tileLetters("World capitals"), "WC");
  assert.equal(tileLetters("Romeo and Juliet"), "RJ");
  assert.equal(tileLetters("Biology"), "Bi");
  assert.equal(tileLetters("world-capitals_2024"), "W2");
  assert.equal(tileLetters("élan"), "Él");
  assert.equal(tileLetters("x"), "X");
});

test("tileLetters: names without letters still give something, and emoji are not cut in half", () => {
  assert.equal(tileLetters(""), "?");
  assert.equal(tileLetters("  !! "), "?");
  assert.equal(tileLetters("🎵🎶"), "?");
  assert.equal(tileLetters("𝒳𝒴𝒵"), "𝒳𝒴");
});

test("tileColour: always the same for one id, always in range, and different ids differ", () => {
  const ids = Array.from({ length: 200 }, (_, i) => `library-${i}`);
  const colours = ids.map(tileColour);
  assert.deepEqual(ids.map(tileColour), colours);
  assert.equal(new Set(colours).size, TILE_COLOURS);
  assert.ok(colours.every((c) => Number.isInteger(c) && c >= 1 && c <= TILE_COLOURS));
});

const libs = [{ id: "a", name: "Älpha", createdAt: 10 }, { id: "b", name: "Beta", createdAt: 20 }, { id: "c", name: "Gamma", createdAt: 30 }];
const sessions = [{ libraryId: "a", date: 25 }, { libraryId: "a", date: 15 }, { libraryId: "b", date: 40, kind: "retry" }, { libraryId: "gone", date: 99 }];

test("lastUsed: the newest session of any kind for each library", () => {
  const used = lastUsed(sessions);
  assert.equal(used.get("a"), 25);
  assert.equal(used.get("b"), 40);
  assert.equal(used.get("c"), undefined);
});

test("sortByUse: last quiz or import first, without changing the list it was given", () => {
  assert.deepEqual(sortByUse(libs, sessions).map((l) => l.id), ["b", "c", "a"]);
  assert.deepEqual(libs.map((l) => l.id), ["a", "b", "c"]);
});

test("searchLibraries: part of the name, any letter case, with or without accents", () => {
  const find = (text) => searchLibraries(libs, text).map((l) => l.id);
  assert.deepEqual(find("  BET "), ["b"]);
  assert.deepEqual(find("alpha"), ["a"]);
  assert.deepEqual(find(""), ["a", "b", "c"]);
  assert.deepEqual(find("zzz"), []);
});

test("daysAgo and dayText count calendar days, not 24-hour blocks", () => {
  const now = new Date(2026, 11, 25, 0, 30).getTime();
  const at = (...parts) => new Date(...parts).getTime();
  assert.equal(daysAgo(at(2026, 11, 24, 23, 50), now), 1);
  assert.equal(daysAgo(at(2026, 5, 25), now), 183, "a clock change in between does not matter");
  assert.equal(dayText(at(2026, 11, 25, 0, 10), now), "Today");
  assert.equal(dayText(at(2026, 11, 24, 23, 50), now), "Yesterday");
  assert.match(dayText(at(2026, 11, 20), now), /20/);
  assert.doesNotMatch(dayText(at(2026, 11, 20), now), /2026/);
  assert.match(dayText(at(2025, 11, 20), now), /2025/);
});

test("the bundled sample is the same file as samples/world-capitals.csv", () => {
  const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  assert.equal(read("web/samples/world-capitals.csv"), read("samples/world-capitals.csv"));
});

// ---------- Same names and updates (12) ----------

const named = (name, createdAt = 1) => ({ id: name + createdAt, name, createdAt });

test("findSameName: any letter case and outer spaces, the newest of several, or null", () => {
  const libs = [named("Biology", 1), named("biology ", 2), named("Chemistry", 3)];
  assert.equal(findSameName(libs, " BIOLOGY"), libs[1]);
  assert.equal(findSameName(libs, "Physics"), null);
});

test("freeName: the name, or the first numbered one that is not taken", () => {
  assert.equal(freeName("Biology", [named("Chemistry")]), "Biology");
  assert.equal(freeName("Biology", [named("biology"), named("Biology (2)")]), "Biology (3)");
});

test("remapChoices: saved columns follow their names; new columns are shown; missing ones are dropped", () => {
  const saved = { qCol: 0, aCol: 1, count: 20, set: "review", filters: [{ col: 2, values: ["x"] }, { col: 3, values: ["y"] }], show: [0, 1, 3] };
  assert.deepEqual(remapChoices(saved, ["Q", "A", "Topic", "Note"], ["Topic", "Extra", "A", "Q"]),
    { qCol: 3, aCol: 2, count: 20, set: "review", filters: [{ col: 0, values: ["x"] }], show: [1, 2, 3] });
});

test("remapChoices: a gone question column is left to the guess; nothing saved stays nothing", () => {
  assert.deepEqual(remapChoices({ qCol: 0, aCol: 1, filterCol: 1 }, ["Q", "A"], ["A"]), { aCol: 0, filters: [{ col: 0 }] });
  assert.deepEqual(remapChoices({}, ["Q"], ["Q"]), {});
});
