import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "vitest";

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
