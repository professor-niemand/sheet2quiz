/**
 * sw.test.mjs: checks for offline use and privacy. Runs web/sw.js and web/js/theme.js
 * against small fake browser objects, and reads the files that must agree with each other.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import vm from "node:vm";

/** Text of a file, given its path from the project folder. */
const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

/** Load sw.js with fake caches. `stored` is { cacheName: { url: response } }. */
function loadWorker(stored = {}) {
  const handlers = {}, added = [], calls = { skipWaiting: 0 };
  const find = (name, req) => stored[name]?.[req.url];
  const caches = {
    keys: async () => Object.keys(stored),
    delete: async (name) => delete stored[name],
    open: async (name) => ({ addAll: async (list) => { added.push(...list); }, match: async (req) => find(name, req) }),
    match: async (req) => Object.keys(stored).map((n) => find(n, req)).find(Boolean), // searches every cache
  };
  /** Stand-in for the browser's Request: only remembers what it was given. */
  class Request { constructor(url, options = {}) { this.url = url; this.cache = options.cache; } }
  const self = { addEventListener: (type, fn) => { handlers[type] = fn; }, skipWaiting: async () => { calls.skipWaiting++; }, clients: { claim: async () => {} } };
  vm.runInNewContext(read("web/sw.js") + "\nself.info = { CACHE, FILES };", { self, caches, Request, fetch: async () => "network" });
  /** Fire an event and wait for whatever the worker asked to wait for. */
  const fire = async (type, event = {}) => {
    let result;
    handlers[type]?.({ ...event, waitUntil: (p) => { result = p; }, respondWith: (p) => { result = p; } });
    return result;
  };
  return { fire, added, calls, stored, ...self.info };
}

/** Run theme.js with a fake page and the given saved values. */
function loadTheme(saved) {
  const store = new Map(Object.entries(saved));
  const window = {};
  vm.runInNewContext(read("web/js/theme.js"), {
    window,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    document: { documentElement: { setAttribute() {}, removeAttribute() {} }, querySelector: () => null },
  });
  return { theme: window.appTheme, store };
}

test("activate deletes only old Sheet2Quiz caches", async () => {
  const sw = loadWorker({ "sheet2quiz-v1": {}, "field-guide-v1": {} });
  sw.stored[sw.CACHE] = {};
  await sw.fire("activate");
  assert.deepEqual(Object.keys(sw.stored).sort(), ["field-guide-v1", sw.CACHE].sort());
});

test("files are answered from our own cache only", async () => {
  const request = { url: "./index.html", method: "GET" };
  const sw = loadWorker({ "field-guide-v1": { "./index.html": "someone else's page" } });
  assert.equal(await sw.fire("fetch", { request }), "network");
});

test("install skips the browser's normal cache and waits to be asked before taking over", async () => {
  const sw = loadWorker();
  await sw.fire("install");
  assert.equal(sw.added.length, sw.FILES.length);
  assert.ok(sw.added.every((r) => r.cache === "reload"));
  assert.equal(sw.calls.skipWaiting, 0);
  await sw.fire("message", { data: "skip-waiting" });
  assert.equal(sw.calls.skipWaiting, 1);
});

test("every cached file and manifest icon exists", () => {
  const files = loadWorker().FILES;
  const icons = JSON.parse(read("web/manifest.webmanifest")).icons.map((i) => "./" + i.src);
  for (const file of [...files, ...icons]) assert.ok(file === "./" || existsSync(new URL("../web/" + file, import.meta.url)), file);
  for (const icon of icons) assert.ok(files.includes(icon), "cached: " + icon);
});

test("every file of the app is cached, so nothing is missing offline", () => {
  const files = loadWorker().FILES;
  const found = readdirSync(new URL("../web/", import.meta.url), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile() && !f.name.endsWith("-LICENSE") && f.name !== "sw.js")
    .map((f) => "." + `${f.parentPath}/${f.name}`.split("/web").pop().replace(/\/+/g, "/"));
  assert.ok(found.length > 10);
  assert.deepEqual(found.filter((f) => !files.includes(f)), []);
});

test("the old theme setting is copied to our own name", () => {
  const { theme, store } = loadTheme({ theme: "dim" });
  assert.equal(theme.get(), "dim");
  assert.equal(store.get("sheet2quiz-theme"), "dim");
  assert.equal(store.get("theme"), "dim", "the shared setting is left alone");
  theme.set("dark");
  assert.equal(store.get("sheet2quiz-theme"), "dark");
  assert.equal(store.get("theme"), "dim");
});

test("our own theme setting wins, and an unknown old value is not copied", () => {
  assert.equal(loadTheme({ theme: "dim", "sheet2quiz-theme": "light" }).theme.get(), "light");
  const other = loadTheme({ theme: "solarized" });
  assert.equal(other.theme.get(), "auto");
  assert.equal(other.store.has("sheet2quiz-theme"), false);
});

test("the security rule is in the page, before any script", () => {
  const html = read("web/index.html");
  const rule = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; manifest-src 'self'; worker-src 'self' blob:; base-uri 'none'; form-action 'none'";
  const at = html.indexOf(`<meta http-equiv="Content-Security-Policy" content="${rule}">`);
  assert.ok(at > 0 && at < html.indexOf("<script"));
});

test("app colours match in the manifest, theme script, page and CSS", () => {
  const bg = read("web/css/style.css").match(/--bg: (#[0-9A-Fa-f]{6})/)[1];
  const manifest = JSON.parse(read("web/manifest.webmanifest"));
  assert.equal(manifest.background_color, bg);
  assert.equal(manifest.theme_color, bg);
  assert.ok(read("web/js/theme.js").includes(`light: "${bg}"`));
  assert.ok(read("web/index.html").includes(`name="theme-color" content="${bg}"`));
  assert.ok(manifest.icons.some((i) => i.purpose === "maskable"));
});

test("Android backs nothing up", () => {
  const app = read("android/app/src/main/AndroidManifest.xml");
  assert.match(app, /android:allowBackup="false"/);
  assert.match(app, /android:dataExtractionRules="@xml\/data_extraction_rules"/);
  const rules = read("android/app/src/main/res/xml/data_extraction_rules.xml");
  for (const domain of ["root", "file", "database", "sharedpref", "external"])
    assert.equal(rules.split(`<exclude domain="${domain}" path="." />`).length - 1, 2, domain);
  assert.doesNotMatch(rules, /<include/);
});

test("the package files carry the version that version.js shows", () => {
  const version = read("web/js/version.js").match(/APP_VERSION = "([^"]+)"/)[1];
  const lock = JSON.parse(read("package-lock.json"));
  for (const found of [JSON.parse(read("package.json")).version, lock.version, lock.packages[""].version])
    assert.equal(found, version);
});
