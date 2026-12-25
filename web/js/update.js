/**
 * update.js: registers the service worker (sw.js) and offers new versions of the app.
 *
 * When a new version has been downloaded, a "New version ready" bar with a Reload button
 * appears above the screen. The stylesheet hides it during a quiz, so a quiz is never
 * interrupted. Uses: ui.js.
 *
 * Exports: startOffline
 */
import { h } from "./ui.js";

/** Show the bar, once. */
function offer(registration) {
  if (document.querySelector(".update-bar")) return;
  /** Let the waiting version take over, then load the page again. */
  const reload = () => {
    // No waiting worker means another tab already switched versions: a plain reload is enough.
    if (!registration.waiting) return location.reload();
    navigator.serviceWorker.addEventListener("controllerchange", () => location.reload(), { once: true });
    registration.waiting.postMessage("skip-waiting");
  };
  document.getElementById("app").before(h("div", { class: "update-bar", role: "status" },
    h("span", {}, "New version ready"),
    h("button", { type: "button", onclick: reload }, "Reload")));
}

/** Offer the update once `worker` has finished downloading. */
function watch(registration, worker) {
  if (!worker) return;
  /** Without a controller this is the very first install, not an update. */
  const check = () => {
    if (worker.state === "installed" && navigator.serviceWorker.controller) offer(registration);
  };
  worker.addEventListener("statechange", check);
  check();
}

/** Turn on offline use. Does nothing in browsers without service workers. */
export async function startOffline() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.register("./sw.js");
    registration.addEventListener("updatefound", () => watch(registration, registration.installing));
    // A download may have finished, or started, before this page was listening.
    watch(registration, registration.waiting || registration.installing);
  } catch (e) { /* offline mode unavailable, app still works online */ }
}
