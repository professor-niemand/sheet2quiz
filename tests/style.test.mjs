/**
 * style.test.mjs: checks the colours in web/css/style.css. Text needs a contrast of 4.5:1 and
 * the borders of controls 3:1, in every theme (WCAG 2.2, 1.4.3 and 1.4.11). Also checks the rules
 * for long words and wide screens. Run with: npm test
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../web/css/style.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The colour variables of the rule that starts with `selector`: { bg: "#F4F6FB", ... }. */
function colours(selector) {
  const from = css.indexOf(selector + " {");
  assert.ok(from >= 0, selector);
  const block = css.slice(from, css.indexOf("}", from));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6})/g)].map((m) => [m[1], m[2].toUpperCase()]));
}

const light = colours(":root");
const themes = {
  light,
  dim: { ...light, ...colours(':root[data-theme="dim"]') },
  dark: { ...light, ...colours(':root[data-theme="dark"]') },
};

/** Relative luminance of a #RRGGBB colour, as WCAG defines it. */
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast between two colours, 1 to 21. */
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const TEXT = [["fg", "bg"], ["fg", "card"], ["fg", "accent-soft"], ["muted", "bg"], ["muted", "card"], ["accent", "bg"], ["accent", "card"], ["accent", "accent-soft"],
  ["on-accent", "accent"], ["ok-text", "ok-bg"], ["ok-text", "card"], ["ok-text", "bg"], ["bad-text", "bad-bg"], ["bad-text", "card"], ["bad-text", "bg"],
  ["review-text", "review-bg"], ["toast-fg", "toast-bg"], ...[1, 2, 3, 4, 5, 6].map((n) => ["on-tile", "tile-" + n])];
const CONTROLS = [["control", "bg"], ["control", "card"], ["accent", "bg"], ["accent", "card"], ["bad", "bg"], ["bad", "bad-bg"], ["ok", "bg"], ["ok", "card"], ["ok-text", "ok-bg"]];

for (const [name, theme] of Object.entries(themes)) {
  test(`${name}: text and control borders have enough contrast`, () => {
    const weak = [];
    for (const [pairs, needed] of [[TEXT, 4.5], [CONTROLS, 3]])
      for (const [a, b] of pairs) {
        assert.ok(theme[a] && theme[b], `${a} and ${b} are defined`);
        const ratio = contrast(theme[a], theme[b]);
        if (ratio < needed) weak.push(`${a} on ${b}: ${ratio.toFixed(2)}, needs ${needed}`);
      }
    assert.deepEqual(weak, []);
  });
}

test("Auto on a dark system uses the same colours as Dark", () => {
  assert.deepEqual(colours(":root:not([data-theme])"), colours(':root[data-theme="dark"]'));
});

test("inputs, options and buttons use the stronger border colour", () => {
  for (const selector of ["button", "select, input[type=number], input[type=search], input[type=text]", ".chip"]) {
    const at = css.indexOf("\n" + selector + " {");
    assert.ok(at >= 0, selector);
    assert.match(css.slice(at, css.indexOf("}", at)), /border: 1px solid var\(--control\)/, selector);
  }
});

test("no colours are written outside the theme section", () => {
  const rules = css.slice(css.indexOf("* { box-sizing"));
  assert.deepEqual(rules.match(/#[0-9A-Fa-f]{3,8}\b|rgba?\(/g), null);
});

test("a very long word breaks instead of widening the page, but not inside tables", () => {
  assert.match(css, /\nbody \{ overflow-wrap: anywhere; \}/);
  for (const selector of [".preview th, .preview td", ".example"]) {
    const at = css.indexOf("\n" + selector + " {");
    assert.match(css.slice(at, css.indexOf("}", at)), /overflow-wrap: break-word/, selector);
  }
});

test("the computer layout comes after the phone rules, so that it wins", () => {
  const wide = css.indexOf("@media (min-width: 900px)");
  assert.ok(wide > css.indexOf("\n.toast button {"), "last in the file");
  for (const rule of ["body.has-nav { padding-left: 220px; }", "ul.libs { grid-template-columns: repeat(2, minmax(0, 1fr));", ".page-head .import-btn { display: none; }"])
    assert.ok(css.indexOf(rule) > wide, rule);
});
