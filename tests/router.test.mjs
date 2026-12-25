/**
 * router.test.mjs: checks Back, Forward and Exit in web/js/router.js, using a small fake
 * browser whose history works like the real one: go() is answered later by "popstate".
 * Run with: npm test
 */
import test from "node:test";
import assert from "node:assert/strict";

/** Let the fake history deliver its events. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

let copies = 0;

/**
 * A fresh router in a fresh fake browser. `state` is what the browser kept for this page from
 * before a reload, with `depth` older entries under it.
 */
async function browser(state = null) {
  const node = { hidden: false, classList: { toggle() {} }, replaceChildren() {} };
  globalThis.document = { getElementById: () => node, querySelectorAll: () => [], body: node };
  const listeners = [];
  const b = { left: false, states: Array.from({ length: (state?.depth ?? 0) + 1 }, (_, depth) => ({ depth })), at: state?.depth ?? 0, log: [] };
  if (!state) b.states = [null];
  globalThis.window = { scrollY: 0, scrollTo: (_, y) => { window.scrollY = y; }, addEventListener: (type, fn) => type === "popstate" && listeners.push(fn) };
  globalThis.history = {
    get state() { return b.states[b.at]; },
    pushState(s) { b.states.length = ++b.at; b.states.push(s); },
    replaceState(s) { b.states[b.at] = s; },
    back() { this.go(-1); },
    go(n) {
      setTimeout(() => {
        if (b.at + n < 0) { b.left = true; return; }
        if (b.at + n >= b.states.length) return;
        b.at += n;
        listeners.forEach((fn) => fn({ state: b.states[b.at] }));
      });
    },
  };
  const router = await import(`../web/js/router.js?copy=${++copies}`);
  for (const name of ["home", "setup", "quiz", "results", "progress", "settings", "help"])
    router.register(name, (...args) => { b.screen = [name, ...args].join(" "); b.log.push(b.screen); });
  router.start();
  await settle();
  return Object.assign(b, router);
}

test("Back returns to the previous screen with the same content, and Forward goes on again", async () => {
  const b = await browser();
  assert.equal(b.screen, "home");
  b.go("setup", "lib1");
  b.go("progress", "lib1");
  history.back(); await settle();
  assert.equal(b.screen, "setup lib1");
  history.go(1); await settle();
  assert.equal(b.screen, "progress lib1");
  history.go(-2); await settle();
  assert.equal(b.screen, "home");
  history.back(); await settle();
  assert.ok(b.left, "Back on the first screen leaves the app, as usual");
});

test("Back during a quiz goes home, and Forward does not bring the quiz back", async () => {
  const b = await browser();
  b.go("setup", "lib1");
  b.go("quiz", "lib1");
  history.back(); await settle();
  assert.equal(b.screen, "home");
  history.go(1); await settle();
  assert.equal(b.screen, "home");
  assert.equal(b.log.filter((s) => s.startsWith("quiz")).length, 1);
});

test("Back goes home from a quiz that was not opened from home", async () => {
  const b = await browser();
  b.go("progress", "lib1");
  b.go("setup", "lib1");
  b.go("quiz", "lib1");
  history.back(); await settle();
  assert.equal(b.screen, "home");
  assert.equal(b.at, 0);
});

test("a double tap on Exit goes home once and does not leave the app", async () => {
  const b = await browser();
  b.go("setup", "lib1");
  b.go("quiz", "lib1");
  b.go("home");
  b.go("home");
  await settle();
  assert.equal(b.screen, "home");
  assert.equal(b.left, false);
  assert.equal(b.at, 0);
  b.go("settings");
  assert.equal(b.screen, "settings", "the app still reacts");
});

test("results replace the quiz, and Back from results or a second round goes home", async () => {
  const b = await browser();
  b.go("setup", "lib1"); b.go("quiz", "lib1"); b.go("results", "lib1"); b.go("quiz", "retry"); b.go("results", "retry");
  assert.equal(b.at, 1);
  b.go("setup", "lib1");
  history.back(); await settle();
  assert.equal(b.screen, "home");
});

test("switching between Progress and Settings does not pile up history", async () => {
  const b = await browser();
  b.go("progress"); b.go("settings"); b.go("settings"); b.go("progress"); b.go("progress", "lib2");
  assert.equal(b.at, 1);
  history.back(); await settle();
  assert.equal(b.screen, "home");
});

test("after a reload on an inner screen the app opens home, at the first history entry", async () => {
  const b = await browser({ depth: 2 });
  assert.equal(b.screen, "home");
  assert.equal(b.at, 0);
  history.go(1); await settle();
  assert.equal(b.screen, "home", "an entry the app no longer remembers leads home");
});

test("screens opened before home was reopened are forgotten", async () => {
  const b = await browser();
  b.go("setup", "deleted library");
  b.go("home"); await settle();
  history.go(1); await settle();
  assert.equal(b.screen, "home");
});

test("leaveCheck says when a slow screen is no longer wanted; refresh redraws only the open screen", async () => {
  const b = await browser();
  const left = b.leaveCheck();
  assert.equal(left(), false);
  b.go("settings", 1);
  assert.equal(left(), true);
  const drawn = b.log.length;
  b.refresh("home");
  assert.equal(b.log.length, drawn);
  b.refresh("settings");
  assert.equal(b.log.length, drawn + 1);
  assert.equal(b.screen, "settings 1");
});

test("a screen that cannot load shows a message instead of failing silently", async () => {
  const b = await browser();
  const messages = [];
  document.createElement = () => ({ append(text) { messages.push(text); }, setAttribute() {}, remove() {} });
  document.createTextNode = (text) => text;
  document.body.append = () => {};
  const { error } = console;
  console.error = () => {};
  b.register("progress", async () => { throw new Error("Could not read the data."); });
  b.go("progress");
  await settle();
  console.error = error;
  assert.deepEqual(messages, ["Could not read the data."]);
});

test("onLeave runs once when its screen is left, by another screen or by Back", async () => {
  const b = await browser();
  let left = 0;
  b.go("setup", "lib1");
  b.go("quiz", "lib1");
  b.onLeave(() => left++);
  history.back(); await settle();
  assert.equal(left, 1);
  b.go("setup", "lib1");
  assert.equal(left, 1, "forgotten after it ran");
  b.onLeave(() => left++);
  b.go("quiz", "lib1");
  assert.equal(left, 2);
});

test("Help is a tab: changing between tabs does not pile up steps", async () => {
  const b = await browser();
  b.go("settings");
  b.go("help");
  b.go("progress");
  history.back(); await settle();
  assert.equal(b.screen, "home");
});
