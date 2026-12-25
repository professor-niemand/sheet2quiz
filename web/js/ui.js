/**
 * ui.js: small shared helpers used by every view.
 *
 * Nothing here knows about quizzes or libraries. It only builds DOM, shows messages
 * and saves files, so views stay short and readable.
 *
 * Exports: h, svgEl, mount, setExit, setNav, toast, download, fmtDate, fmtTime, plural
 */

const root = document.getElementById("app"); // every view renders into this element

/**
 * Build a DOM element, hyperscript style.
 *   h("button", { class: "primary", onclick: fn }, "Save")
 * - `class` sets className, `on<event>` props add listeners, `true` sets a boolean attribute,
 *   `false`/`null` skip the attribute, anything else becomes a plain attribute.
 * - Children can be strings, DOM nodes, null (skipped) or nested arrays.
 * Strings are always added as text nodes, never as HTML, so imported spreadsheet
 * content cannot inject markup. Do not add an innerHTML shortcut here.
 */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}

/** Build an SVG element (SVG needs its own namespace, so h() cannot be used). */
export function svgEl(tag, attrs = {}, ...kids) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
}

/**
 * Replace the current screen with new content.
 * Also scrolls to the top and moves keyboard/screen-reader focus to the page heading,
 * so a new screen is announced instead of leaving focus on a button that no longer exists.
 */
export function mount(...nodes) {
  // Views may pass nested arrays or null (for example an optional chart): flatten and skip those.
  root.replaceChildren(...nodes.flat().filter(Boolean));
  window.scrollTo(0, 0);
  const title = root.querySelector("h1");
  if (title) {
    title.tabIndex = -1; // focusable by script only, not part of the Tab order
    title.focus({ preventScroll: true });
  }
}

/**
 * Show or hide the top bar with the Exit button.
 *   setExit(fn)    show it; clicking Exit runs fn immediately (no confirmation)
 *   setExit(null)  hide it
 * The bar is sticky, so Exit stays visible while the page scrolls. While it is showing, the
 * body has the class "in-quiz", which also hides the "New version ready" bar. The quiz screen
 * turns it on; the router turns it off whenever another screen opens.
 */
export function setExit(fn) {
  const btn = document.getElementById("exitBtn");
  document.getElementById("appbar").hidden = !fn;
  btn.onclick = fn || null;
  if (!fn) document.getElementById("quizStatus").replaceChildren(); // the progress of a quiz that was left
  document.body.classList.toggle("in-quiz", Boolean(fn));
}

// Which place of the bottom bar each screen belongs to. Screens not listed hide the bar.
const PLACES = { home: "home", progress: "progress", settings: "settings", help: "settings" };

/** Show the bottom bar with the right place marked, or hide it, for the screen called `name`. */
export function setNav(name) {
  document.getElementById("nav").hidden = !PLACES[name];
  document.body.classList.toggle("has-nav", Boolean(PLACES[name])); // makes room for the bar
  for (const b of document.querySelectorAll("#nav [data-place]")) {
    if (b.dataset.place === PLACES[name]) b.setAttribute("aria-current", "page");
    else b.removeAttribute("aria-current");
  }
}

let showing = null; // the message on screen now

/**
 * Show a short message at the bottom of the screen for a few seconds. It replaces the one
 * showing. `action` adds a button: { label, run, time }, with `time` in milliseconds. A message
 * with a button stays while it is pointed at or has focus. It goes first in the page, so that
 * Shift+Tab from a screen's heading reaches it in time.
 */
export function toast(msg, action) {
  showing?.remove();
  const t = showing = h("div", { class: "toast", role: "status" }, msg);
  if (action) t.append(h("button", { type: "button", onclick: () => { t.remove(); action.run(); } }, action.label));
  if (action) document.body.prepend(t);
  else document.body.append(t);
  const hide = () => {
    if (action && t.matches(":hover, :focus-within")) setTimeout(hide, 1000);
    else t.remove();
  };
  setTimeout(hide, action?.time ?? 3500);
}

/**
 * Save text as a file.
 * Browsers: a temporary link with the `download` attribute.
 * Android app (Capacitor): the WebView ignores those downloads, so the file is written
 * to the app cache and the system share sheet opens instead.
 * Returns false when the file was not shared after all. A browser never tells us that, so there
 * the answer is always true.
 */
export async function download(name, text, type) {
  const cap = window.Capacitor;
  if (cap?.isNativePlatform?.()) {
    try {
      const { Filesystem, Share } = cap.Plugins;
      const f = await Filesystem.writeFile({ path: name, data: text, directory: "CACHE", encoding: "utf8" });
      await Share.share({ title: name, url: f.uri });
    } catch (err) {
      // Closing the share sheet counts as an error on some devices; stay quiet in that case.
      if (!/cancel/i.test(String(err))) toast("Could not share the file: " + err.message);
      return false;
    }
    return true;
  }
  const a = h("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000); // free the temporary URL
  return true;
}

/** Format a timestamp for display, in the user's own locale. */
export const fmtDate = (ts) => new Date(ts).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Format the time of day of a timestamp, in the user's own locale. */
export const fmtTime = (ts) => new Date(ts).toLocaleTimeString(undefined, { timeStyle: "short" });

/** "1 card", "3 cards". Only handles regular English plurals, which is all the UI needs. */
export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
