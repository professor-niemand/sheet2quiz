/**
 * icons.js: a small set of inline SVG icons.
 *
 * Each icon is just the path data of a 24x24 stroke drawing. Icons take the colour of the
 * surrounding text (stroke="currentColor"), so they follow every theme automatically and
 * need no image files. To add an icon, add a line to PATHS and use icon("name").
 *
 * Exports: icon
 */
import { svgEl } from "./ui.js";

// name -> SVG path data (drawn for this project)
const PATHS = {
  upload: "M12 15V4M7 9l5-5 5 5M4 15v4h16v-4",
  download: "M12 4v11M7 10l5 5 5-5M4 19h16",
  restore: "M5 12a7 7 0 1 0 2-5M5 4v4h4",
  play: "M7 5l12 7-12 7z",
  chart: "M5 20v-8M12 20V5M19 20v-5",
  trash: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10 11v6M14 11v6",
  back: "M15 5l-7 7 7 7",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  exit: "M6 6l12 12M18 6L6 18",
  next: "M9 5l7 7-7 7",
  plus: "M12 5v14M5 12h14",
  check: "M5 13l4 4L19 7",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l4 4",
  review: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  libraries: "M4 9h11v11H4zM9 9V4h11v11h-5",
  settings: "M4 8h7M15 8h5M15 5v6M4 16h3M11 16h9M7 13v6",
  menu: "M12 5h.01M12 12h.01M12 19h.01",
  info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8h.01",
  help: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.1.9-1.1 1.8M12 16.8h.01",
  file: "M6 3h8l5 5v13H6zM14 3v5h5",
  edit: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
};

/** Return an <svg> element for the named icon. `size` is in pixels. */
export function icon(name, size = 20) {
  return svgEl("svg", {
    viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor",
    "stroke-width": 2, "stroke-linecap": "round", "stroke-linejoin": "round",
    "aria-hidden": "true", focusable: "false", // decorative: the button text names the action
  }, svgEl("path", { d: PATHS[name] }));
}
