/**
 * parts.js: small pieces of screen that more than one view shows.
 *
 * Depends on: ui.js, icons.js, engine.js. Exports: brand, stateBar, legend, missedCard
 */
import { h } from "./ui.js";
import { icon } from "./icons.js";
import { columnsToShow, wrongColumns } from "./engine.js";

/** The logo with the app's name. The picture is decorative: the name next to it says the same. */
export const brand = (extra = "") => h("p", { class: `brand ${extra}`.trim() },
  h("img", { src: "icons/logo.svg", alt: "", width: 32, height: 32 }),
  h("span", {}, "Sheet", h("span", { class: "brand-2" }, "2"), "Quiz"));

const STATE_NAMES = [["known", "Known"], ["review", "To review"], ["unasked", "Not asked yet"]];

/**
 * A bar with one part per card state, as wide as its number of cards. `states` is
 * { known, review, unasked } as numbers, or null when nothing was ever asked.
 */
export function stateBar(states) {
  const bar = h("span", { class: "states", role: "img",
    "aria-label": states ? `${states.known} known, ${states.review} to review, ${states.unasked} not asked yet` : "No cards asked yet" });
  for (const [name] of STATE_NAMES) {
    if (!states?.[name]) continue;
    const part = h("span", { class: `state-${name}` });
    part.style.flexGrow = states[name]; // the security rule blocks style attributes, but not this
    bar.append(part);
  }
  return bar;
}

/** What the three colours of the bars mean. */
export const legend = () => h("p", { class: "legend" },
  STATE_NAMES.map(([name, label]) => h("span", {}, h("span", { class: `dot state-${name}` }), label)));

/**
 * One missed card, as a list item: the question, what was picked, the right answer, then the
 * other chosen columns. opts: { qCol, aCol, showCols }. `picked` is "" when it was never saved.
 * `source` is the library name, given when a list mixes libraries. Wrong columns are left out
 * here too, because `showCols` can come from a quiz that was started in 0.8.0.
 */
export function missedCard(lib, { qCol, aCol, showCols }, rowIdx, picked, source) {
  const row = lib.rows[rowIdx];
  const extra = columnsToShow(lib.headers.length, showCols, qCol, aCol, wrongColumns(lib.headers)).filter((c) => c !== qCol && c !== aCol && row[c] !== "");
  /** A marked answer. Words and an icon, so right and wrong never depend on colour alone. */
  const mark = (className, iconName, label, text) => h("span", { class: `mark ${className}` }, icon(iconName, 14), h("span", {}, `${label}: ${text}`));
  return h("li", { class: "panel missed" },
    source ? h("span", { class: "hint" }, source) : null,
    h("strong", { class: "missed-question" }, row[qCol]),
    h("div", { class: "marks" },
      picked ? mark("wrong", "exit", "Your pick", picked) : null,
      mark("right", "check", "Answer", row[aCol])),
    extra.map((c) => h("p", { class: "muted" }, `${lib.headers[c]}: ${row[c]}`)));
}
