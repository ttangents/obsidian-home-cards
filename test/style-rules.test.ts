import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "vitest";
import { POSTER_CAPTIONS } from "../src/settings/schema";

interface Rule {
  selector: string;
  body: Map<string, string>;
}

function splitSelectors(list: string): string[] {
  const parts = [""];
  let depth = 0;
  for (const char of list) {
    if (char === "(") depth++;
    if (char === ")") depth--;
    if (char === "," && depth === 0) parts.push("");
    else parts[parts.length - 1] += char;
  }
  return parts.map((part) => part.trim().replace(/\s+/g, " "));
}

const rules: Rule[] = readdirSync("styles").filter((file) => file.endsWith(".css")).sort().flatMap((file) => {
  const bare = readFileSync(`styles/${file}`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  return [...bare.matchAll(/([^{};]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body]) => {
    const declared = new Map(body.split(";").filter((line) => line.includes(":")).map((line) => {
      const at = line.indexOf(":");
      return [line.slice(0, at).trim(), line.slice(at + 1).trim().replace(/\s+/g, " ")] as const;
    }));
    return splitSelectors(selectors).map((selector) => ({ selector, body: declared }));
  });
});

function style(selector: string): Map<string, string> {
  const found = rules.filter((rule) => rule.selector === selector);
  assert.ok(found.length > 0, `no rule for ${selector}`);
  return new Map(found.flatMap(({ body }) => [...body]));
}

const GRID = '.home-cards[data-view="grid"] ';
const POSTER = `${GRID}.hc-designed[data-design="poster"]`;
const caption = (id: string, part: string) => style(`${GRID}.hc-designed[data-poster-caption="${id}"].has-cover ${part}`);
const SECONDARY = ":is(.hc-design-reason, .hc-dek)";
const LIST = ':is(.home-cards .hc-designed[data-design="row"], .home-cards[data-view="rows"] .hc-designed)';

function assertTwoLines(body: Map<string, string>): void {
  assert.equal(body.get("display"), "-webkit-box");
  assert.equal(body.get("-webkit-box-orient"), "vertical");
  assert.equal(body.get("-webkit-line-clamp"), "2");
  assert.equal(body.get("overflow"), "hidden");
}

test("page action icons rest in the theme's icon color, and a page with a background puts a backing behind them", () => {
  assert.equal(style(".hc-tools .clickable-icon").get("color"), "var(--icon-color)");
  for (const state of [":hover", ":focus-visible", ".is-active"]) {
    assert.equal(style(`.hc-tools .clickable-icon${state}`).get("color"), "var(--icon-color-hover)");
  }
  const tools = style(".home-cards[data-pattern] .hc-tools");
  assert.match(tools.get("background") ?? "", /var\(--background-primary\) 78%, transparent/);
  assert.equal(tools.get("border-radius"), style(".hc-seg").get("border-radius"));
  assert.equal(tools.get("backdrop-filter"), "blur(8px)");
  assert.equal(tools.get("-webkit-backdrop-filter"), "blur(8px)");
  assert.match(tools.get("box-shadow") ?? "", /^inset .*var\(--background-modifier-border\)$/);
  for (const property of ["border", "border-width", "padding", "padding-block", "height", "min-height"]) {
    assert.equal(tools.has(property), false, `${property} would change the height the tools share with the switches`);
  }
  assert.match(style(".home-cards[data-pattern] .hc-seg").get("background") ?? "", /var\(--background-primary\) 72%/);
  const phone = style("body.is-phone .hc-tools .clickable-icon");
  assert.equal(phone.get("min-width"), "44px");
  assert.equal(phone.get("min-height"), "44px");
});

test("a background's name wraps inside its swatch's column and stops at two lines", () => {
  const label = style(".hc-swatch-label");
  assert.equal(label.get("white-space"), "normal");
  assert.equal(label.get("overflow-wrap"), "anywhere");
  assert.equal(label.get("line-height"), "var(--line-height-tight)");
  assertTwoLines(label);
  assert.equal(label.get("max-width"), style(".hc-swatch").get("width"));
  const picker = style(".hc-picker .hc-swatch-label");
  assert.equal(picker.get("width"), "100%");
  assert.equal(picker.get("max-width"), "76px");
  for (const { selector, body } of rules.filter((rule) => rule.selector.endsWith(".hc-swatch-label"))) {
    assert.notEqual(body.get("white-space"), "nowrap", selector);
    assert.ok([undefined, "-webkit-box"].includes(body.get("display")), selector);
  }
  assert.equal(style("button.hc-swatch-item").get("justify-content"), "flex-start");
});

test("a Poster's title stops at two lines and its other lines at one, lighter than the title", () => {
  assertTwoLines(style(`${POSTER}.has-cover .hc-title`));
  const line = style(`${POSTER} :is(.hc-design-reason:not(.hc-row-caption), .hc-dek:not(.is-empty))`);
  assert.equal(line.get("display"), "block");
  assert.equal(line.get("white-space"), "nowrap");
  assert.equal(line.get("overflow"), "hidden");
  assert.equal(line.get("text-overflow"), "ellipsis");
  assert.equal(line.get("font-weight"), "var(--font-normal)");
});

test("each Poster caption style has its own treatment", () => {
  for (const { id } of POSTER_CAPTIONS) caption(id, ".hc-design-copy");
  const frosted = caption("frosted", ".hc-design-copy");
  assert.match(frosted.get("background") ?? "", /var\(--background-primary\) 84%, transparent/);
  assert.match(frosted.get("backdrop-filter") ?? "", /^blur\(12px\)/);
  assert.equal(frosted.get("-webkit-backdrop-filter"), frosted.get("backdrop-filter"));
  assert.match(frosted.get("border-top") ?? "", /var\(--background-modifier-border\)/);
  assert.equal(caption("frosted", SECONDARY).get("color"), "var(--text-muted)");

  const fade = caption("fade", ".hc-design-copy");
  assert.equal(fade.get("--_hc-poster-shade"), "var(--hc-poster-scrim, var(--_hc-poster-scrim))");
  const shares = [...(fade.get("background") ?? "").matchAll(/var\(--_hc-poster-shade\) (\d+)%/g)].map((m) => Number(m[1]));
  assert.ok(shares.length >= 3 && shares.every((share, i) => i === 0 || share > shares[i - 1]), "the fade darkens in steps");
  assert.match(fade.get("background") ?? "", /^linear-gradient\( transparent,.*var\(--_hc-poster-shade\) \)$/);
  assert.ok(fade.has("text-shadow"));
  assert.equal(caption("fade", ".hc-title").get("color"), "var(--hc-poster-text, var(--_hc-poster-text))");
  assert.match(caption("fade", SECONDARY).get("color") ?? "", /var\(--hc-poster-text, var\(--_hc-poster-text\)\) 76%, transparent/);
  assert.equal(style(".home-cards").get("--_hc-poster-scrim"), "rgb(0 0 0 / 72%)");
});

test("no Poster caption reaches a card in List view", () => {
  const captions = rules.filter(({ selector }) =>
    selector.includes("data-poster-caption") || (selector.includes('[data-design="poster"]') && /\.hc-(?:design-copy|title|design-reason)/.test(selector)));
  assert.ok(captions.length >= 8);
  for (const { selector } of captions) assert.ok(selector.includes('.home-cards[data-view="grid"] '), `${selector} would reach List view`);
  for (const { selector, body } of rules.filter((rule) => /\.hc-design-copy$/.test(rule.selector) && !rule.selector.includes('[data-view="grid"]'))) {
    for (const property of ["backdrop-filter", "-webkit-backdrop-filter", "border-top", "text-shadow"]) assert.equal(body.has(property), false, selector);
  }
  const copy = style(`${LIST} .hc-design-copy`);
  assert.equal(copy.get("background"), "none");
  assert.equal(copy.get("margin"), "0");
  assert.equal(copy.get("padding"), "0");
  const title = style(`${LIST} .hc-title`);
  assert.equal(title.get("color"), "var(--text-normal)");
  assert.equal(title.get("white-space"), "nowrap");
});
