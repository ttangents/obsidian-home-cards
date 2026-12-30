/**
 * Structural guarantees: the layering, the registries' asset contract,
 * and the integrity of the built stylesheet.
 */

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "vitest";
import { BACKGROUNDS, PATTERN_VEILS, SECTION_KINDS, SURFACES, VIEW_MODES } from "../src/settings/schema";

const read = (p: string) => readFileSync(p, "utf8");
const cssPartials = () => readdirSync("styles").filter((f) => f.endsWith(".css")).map((f) => ({ file: join("styles", f), text: read(join("styles", f)) }));
const sources = (dir: string) =>
  readdirSync(dir).filter((f) => f.endsWith(".ts")).map((f) => ({ file: join(dir, f), text: read(join(dir, f)) }));

test("settings/ and compose/ import obsidian for types only", () => {
  for (const { file, text } of [...allSources("src/settings"), ...allSources("src/compose")]) {
    for (const line of text.split("\n")) {
      if (/from "obsidian"/.test(line)) assert.match(line, /^import type /, `${file}: ${line}`);
    }
  }
});

test("each layer imports only from the layers above it", () => {
  const order = ["settings", "compose", "render", "settings-tab"];
  for (const [rank, layer] of order.entries()) {
    for (const { file, text } of sources(join("src", layer))) {
      for (const m of text.matchAll(/^import (?:type )?.*from "\.\.\/([\w-]+)/gm)) {
        const target = m[1];
        // main.ts is the composition root: it hands each module what it
        // needs, so nothing imports the plugin class, not even its type.
        assert.notEqual(target, "main", `${file} imports the plugin class`);
        assert.ok(order.indexOf(target) <= rank, `${file} imports from ${target}`);
      }
    }
  }
});

/** Every source file under src/, recursively. */
function allSources(dir = "src"): { file: string; text: string }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return allSources(path);
    // The tile module is data the build writes, not code anyone edits.
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".generated.ts") ? [{ file: path, text: read(path) }] : [];
  });
}

/** Code without comments, so a comment may name what the code must not do. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

test("the plugin uses no private Obsidian API", () => {
  const forbidden: [RegExp, string][] = [
    [/\binternalPlugins\b/, "internal plugins registry"],
    [/\bmetadataTypeManager\b/, "property type manager"],
    [/\bviewRegistry\b/, "view registry"],
    [/\btabHeader\w*/, "tab header elements"],
    [/\.titleEl\b/, "a view's private title element"],
    [/\bplugins\.plugins\b/, "another plugin's instance"],
    [/\bplugins\.(getPlugin|enabledPlugins|manifests)\b/, "the private plugin registry"],
    [/\bapp\.plugins\b/, "the private plugin registry"],
    [/\bapp\.(setting|commands|dom|dragManager|customCss)\b/, "a private App member"],
    [/\bactiveLeaf\b/, "the deprecated active leaf"],
    [/\brequire\(|["']electron["']|\bbasePath\b/, "Node, Electron or the vault's disk path"],
    [/\.prototype\.\w+\s*=/, "a patched prototype"],
  ];
  for (const { file, text } of allSources()) {
    for (const [pattern, what] of forbidden) {
      assert.ok(!pattern.test(code(text)), `${file} reaches ${what}`);
    }
  }
});

test("the plugin looks up only its own classes in the page, never Obsidian's", () => {
  const method = String.raw`\b(?:find|findAll|querySelector|querySelectorAll|closest|matches)(?:<[^>]*>)?\(\s*`;
  const literal = new RegExp(method + String.raw`(["'\x60])((?:(?!\1).)*)\1`, "g");
  const named = new RegExp(method + String.raw`([A-Za-z_]\w*)\s*\)`, "g");
  const own = (name: string) => name === "home-cards" || name.startsWith("hc-");
  const check = (file: string, selector: string) => {
    for (const compound of selector.split(/,|\s+|[>+~](?![^(]*\))/)) {
      const names = [...compound.matchAll(/\.([\w-]+)/g)].map(([, name]) => name);
      if (!names.length) continue;
      assert.ok(names.some(own), `${file} looks up "${compound}", which names no Home Cards class`);
      for (const name of names) assert.ok(own(name) || /^(?:is|has)-/.test(name), `${file} looks up Obsidian's .${name}`);
    }
  };
  const selectorLike = /(["'\x60])((?::scope\s*>\s*)?\.[a-z][\w-]*-[\w-]*(?:(?!\1).)*)\1/g;
  const byClassName = /\bgetElementsByClassName\(\s*(["'\x60])((?:(?!\1).)*)\1/g;
  for (const { file, text } of allSources()) {
    const source = code(text);
    for (const [, , selector] of source.matchAll(literal)) check(file, selector);
    for (const [, , selector] of source.matchAll(selectorLike)) check(file, selector);
    for (const [, , names] of source.matchAll(byClassName)) check(file, names.trim().split(/\s+/).map((name) => `.${name}`).join(""));
    for (const [, id] of source.matchAll(named)) {
      const value = new RegExp(String.raw`\bconst\s+${id}\s*(?::[^=]+)?=\s*(["'\x60])((?:(?!\1).)*)\1`).exec(source);
      if (value) check(file, value[2]);
    }
  }
});

test("the plugin builds its suggestion rows from its own classes", () => {
  for (const { file, text } of allSources()) {
    assert.doesNotMatch(code(text), /\bsuggestion-(?:content|title|note|item|aux|flair|highlight)\b/, `${file} uses a class of Obsidian's suggestion list`);
  }
  assert.match(read("styles.css"), /\.hc-page-choice-note \{/);
});

test("only the marked legacy module reads another plugin's files", () => {
  for (const { file, text } of allSources()) {
    if (!/\bconfigDir\b/.test(code(text))) continue;
    // The backgrounds store falls back to its own plugin folder by configDir.
    assert.ok(/legacy-typify\.ts$|backgrounds\.ts$/.test(file), `${file} reads the configuration folder`);
  }
  assert.match(read("src/render/legacy-typify.ts"), /LEGACY COMPATIBILITY/);
});

test("frontmatter is written only through Obsidian's frontmatter API", () => {
  for (const { file, text } of allSources()) {
    assert.ok(!/["'`]---\\n/.test(code(text)), `${file} builds YAML text`);
  }
});

test("registries have unique ids", () => {
  for (const registry of [SECTION_KINDS, VIEW_MODES, SURFACES, BACKGROUNDS]) {
    const ids = registry.map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length);
  }
});

test("every pattern has both tiles, bundled in main.js, a veil in each mode and a selector", async () => {
  const css = read("styles/10-backgrounds.css");
  const { TILES } = await import("../src/render/tiles.generated");
  const veilBlocks = css.split(/\n\}/).filter((b) => /--_hc-veil-[a-z]+: \d+%;/.test(b));
  assert.equal(veilBlocks.length, 2, "one block of veils for light themes and one for dark");
  for (const { id } of BACKGROUNDS.filter((b) => b.id !== "plain")) {
    for (const mode of ["light", "dark"] as const) {
      assert.ok(existsSync(`assets/tiles/${id}-${mode}.webp`), `${id}-${mode}.webp`);
      assert.match(TILES[id]?.[mode] ?? "", /^data:image\/webp;base64,/, `${id} ${mode} tile in the bundle`);
    }
    for (const block of veilBlocks) assert.match(block, new RegExp(`--_hc-veil-${id}: \\d+%;`), `${id} veil in every mode`);
    assert.ok(css.includes(`.home-cards[data-pattern="${id}"]`), `${id} selector`);
  }
});

test("the stylesheet's veils equal PATTERN_VEILS, which the API lends", () => {
  const css = read("styles/10-backgrounds.css");
  const blocks = css.split(/\n\}/).filter((b) => /--_hc-veil-[a-z]+: \d+%;/.test(b));
  const [light, dark] = blocks.map((block) =>
    Object.fromEntries([...block.matchAll(/--_hc-veil-([a-z]+): (\d+)%;/g)].map((m) => [m[1], Number(m[2])]))
  );
  assert.ok(blocks[1]?.includes(".theme-dark"), "the second block is for dark themes");
  for (const [id, veil] of Object.entries(PATTERN_VEILS)) {
    assert.equal(light?.[id], veil.light, `${id} light veil`);
    assert.equal(dark?.[id], veil.dark, `${id} dark veil`);
  }
  assert.deepEqual(Object.keys(light ?? {}).sort(), Object.keys(PATTERN_VEILS).sort());
});

test("the tile module is current", async () => {
  const { assembleTiles, TILES_MODULE } = await import("../scripts/build-css.mjs");
  assert.equal(read(TILES_MODULE), assembleTiles(), "tiles.generated.ts is stale: run npm run css");
});

test("custom backgrounds have a rule for each kind, on the page and on swatches", () => {
  const css = read("styles/10-backgrounds.css");
  for (const fit of ["pattern", "picture"]) {
    assert.ok(css.includes(`.home-cards[data-pattern="custom"][data-fit="${fit}"]`), `${fit} on the page`);
    assert.ok(css.includes(`.hc-swatch[data-pattern="custom"][data-fit="${fit}"]`), `${fit} on a swatch`);
  }
  // Inline properties carry the image; the stylesheet must not name one.
  assert.ok(!/custom[^{]*\{[^}]*url\(/.test(css), "no image URL in the custom rules");
});

test("every surface has a rule, or is the default", () => {
  const css = read("styles/05-surfaces.css");
  for (const { id } of SURFACES.filter((x) => x.id !== "flat")) {
    assert.ok(css.includes(`[data-surface="${id}"]`), id);
  }
});

test("on a phone, Notes and Pictures name themselves in words in place of icons, and elsewhere stay icons", () => {
  const view = read("src/render/home-view.ts").replace(/\s+/g, " ");
  assert.match(view, /const kinds = controls\.createDiv\(\{ cls: "hc-seg hc-contents" \}\)/);
  const helper = view.slice(view.indexOf("const button = (parent: HTMLElement"));
  assert.match(helper.slice(0, helper.indexOf("return btn;")), /setIcon\(btn, icon\)/);
  const loop = view.slice(view.indexOf('for (const [pictures, label, icon] of [[false, "Notes", "file-text"], [true, "Pictures", "image"]] as const)'));
  assert.ok(loop.length < view.length, "the Notes and Pictures loop binds pictures, label and icon in that order");
  const body = loop.slice(0, loop.indexOf("contents.set("));
  assert.match(body, /const btn = button\(kinds, label, icon\);/);
  assert.match(body, /btn\.setAttr\("aria-label", label\)/);
  assert.match(body, /btn\.createSpan\(\{ cls: "hc-seg-label", text: label \}\)/);

  const header = /^\.?(hc-controls|hc-seg|hc-contents)\b/;
  const shown = new Map<string, string>();
  for (const { text } of cssPartials()) {
    const css = text.replace(/\/\*[\s\S]*?\*\//g, "");
    for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const [, selectors, block] = match;
      const before = css.slice(0, match.index);
      const nested = (before.match(/\{/g)?.length ?? 0) > (before.match(/\}/g)?.length ?? 0);
      const display = [...block.matchAll(/display:\s*([\w-]+)/g)].pop()?.[1];
      if (!display) continue;
      for (const selector of selectors.split(",").map((one) => one.trim().replace(/\s+/g, " "))) {
        const parts = selector.split(/\s*[>+~]\s*|\s+/);
        const target = parts.pop() ?? "";
        const inHeader = parts.some((part) => header.test(part));
        if (target.includes("hc-seg-label") || (/svg/.test(target) && (inHeader || !parts.length))) shown.set(nested ? `nested ${selector}` : selector, display);
      }
    }
  }
  assert.deepEqual(Object.fromEntries(shown), {
    ".hc-seg-label": "none",
    "body.is-phone .hc-contents .svg-icon": "none",
    "body.is-phone .hc-contents .hc-seg-label": "inline",
  });
});

test("no source file reaches the system clipboard, so the directory scan finds no clipboard access", () => {
  const reaches = /clipboard|execCommand/i;
  for (const { file, text } of allSources("src")) assert.ok(!reaches.test(text), file);
  if (existsSync("main.js")) assert.ok(!reaches.test(read("main.js")), "the built main.js");
});

/** The stylesheet budget in STANDARDS.md: Obsidian parses styles.css in every window at load. */
const STYLESHEET_BUDGET_BYTES = 150 * 1024;

test("the built stylesheet is current, within budget, balanced and carries its load-bearing rules", async () => {
  const { assembleCss } = await import("../scripts/build-css.mjs");
  const built = read("styles.css");
  assert.equal(built, assembleCss(), "styles.css is stale: run npm run css");
  assert.ok(Buffer.byteLength(built) <= STYLESHEET_BUDGET_BYTES, `styles.css is ${Buffer.byteLength(built)} bytes, over the 150 KB budget`);
  const bare = built.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.equal((bare.match(/{/g) ?? []).length, (bare.match(/}/g) ?? []).length);
  for (const selector of [
    ".hc-grid {", ".hc-card {", ".hc-top {", ".hc-dateline {", ".hc-seg {", ".hc-tools {", ".hc-picker {",
    '.home-cards[data-view="rows"] .hc-card {', ".home-cards.hc-in-bases {",
    ".setting-item.hc-picker-row {",
  ]) {
    assert.ok(built.includes(selector), selector);
  }
  assert.ok(!/url\(\s*["']?data:/.test(built), "images stay out of the stylesheet; they ship in main.js");
  // Hidden cards stay hidden in every layout: the rule must follow the
  // rows layout, which gives each card a display of its own.
  const hidden = built.indexOf(".home-cards .hc-card.is-hidden { display: none; }");
  assert.ok(hidden > built.lastIndexOf('.home-cards[data-view="rows"] .hc-card {'), "hidden cards must stay hidden in rows");
  assert.ok(!/\.hc-sub\b(?!row)/.test(built), "the old .hc-sub class is retired");
  const rules = [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
  const topLevel = (list: string) => list.split(/,(?![^(]*\))/).map((part) => part.trim());
  const subject = (selector: string) => selector.split(/\s+(?![^(]*\))/).pop() ?? "";
  const pictureCards = rules
    .filter((rule) => /display\s*:/.test(rule.body))
    .flatMap((rule) => topLevel(rule.selector).map((selector) => ({ selector, flex: /display\s*:\s*flex\b/.test(rule.body) })))
    .filter(({ selector }) => subject(selector).includes(".is-picture"));
  const branches = (selector: string) => topLevel(/^:is\(((?:[^()]|\([^()]*\))*)\)/.exec(selector)?.[1] ?? selector);
  assert.ok(
    pictureCards.some(({ selector, flex }) => {
      const each = branches(selector);
      if (!flex) return false;
      return each.some((b) => b.includes('[data-design="row"]') && !b.includes("[data-view")) && each.some((b) => b.includes('[data-view="rows"]') && !b.includes("[data-design"));
    }),
    "picture rows in Row design and in List view each set their own display"
  );
  for (const { selector } of pictureCards) assert.ok(subject(selector).includes(":not(.is-hidden)"), `${selector} would show a card the filter hides`);
});

type Specificity = [number, number, number];

function specificity(selector: string): Specificity {
  const total: Specificity = [0, 0, 0];
  const add = (more: Specificity) => more.forEach((n, i) => { total[i] += n; });
  let rest = selector;
  const nested = /:(is|not|has|where)\(((?:[^()]|\([^()]*\))*)\)/;
  for (let match = nested.exec(rest); match; match = nested.exec(rest)) {
    if (match[1] !== "where") {
      add(match[2].split(/,(?![^(]*\))/).map((part) => specificity(part.trim())).sort(compareSpecificity).pop() ?? [0, 0, 0]);
    }
    rest = rest.replace(match[0], "");
  }
  rest = rest.replace(/\[[^\]]*\]/g, () => { total[1]++; return ""; });
  rest = rest.replace(/::[\w-]+/g, () => { total[2]++; return ""; });
  total[0] += (rest.match(/#[\w-]+/g) ?? []).length;
  total[1] += (rest.match(/\.[\w-]+|:[\w-]+/g) ?? []).length;
  total[2] += (rest.replace(/[.#:][\w-]+/g, "").match(/[a-z][\w-]*/gi) ?? []).length;
  return total;
}

function compareSpecificity(a: Specificity, b: Specificity): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

test("no rule that sets a card's display outranks the one that hides a filtered card", () => {
  assert.deepEqual(specificity('.home-cards .hc-card.is-hidden'), [0, 3, 0]);
  assert.deepEqual(specificity(':is(.a .b[data-x="1"], .c).d:not(.e) > li::before'), [0, 5, 2]);
  assert.deepEqual(specificity(":where(.a .b) .c:hover"), [0, 2, 0]);

  const bare = read("styles.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [...bare.matchAll(/([^{};]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body], order) =>
    selectors.split(/,(?![^(]*\))/).map((selector) => ({ selector: selector.trim(), body, order })));
  const hidden = rules.find(({ selector, body }) => selector === ".home-cards .hc-card.is-hidden" && /display:\s*none/.test(body));
  assert.ok(hidden);
  const subject = (selector: string) => selector.split(/[\s>+~]+(?![^(]*\))/).pop() ?? "";
  const cards = rules.filter(({ selector, body }) => {
    const last = subject(selector);
    return /(?:^|[;\s])display\s*:(?!\s*none)/.test(body) && /\.(?:hc-card|hc-designed|is-picture|has-thumb|has-glyph)(?![\w-])/.test(last) && !/::/.test(last);
  });
  assert.ok(cards.some(({ selector }) => selector.includes(".is-picture")) && cards.some(({ selector }) => selector.endsWith(".hc-card")));
  for (const { selector, order } of cards) {
    if (subject(selector).includes(":not(.is-hidden)")) continue;
    const rank = compareSpecificity(specificity(selector), specificity(hidden.selector));
    assert.ok(rank < 0 || (rank === 0 && order < hidden.order), `${selector} would show a card the filter hides`);
  }
});

test("the manifest passes the directory's format checks", () => {
  const m = JSON.parse(read("manifest.json")) as Record<string, unknown>;
  const allowed = new Set(["id", "name", "version", "minAppVersion", "description", "author", "authorUrl", "fundingUrl", "isDesktopOnly"]);
  for (const key of Object.keys(m)) assert.ok(allowed.has(key), key);
  const d = String(m.description);
  assert.ok(d.length >= 10 && d.length <= 250);
  assert.match(d, /^[A-Z][A-Za-z0-9\s.,!?'"-]+\.$/);
  for (const key of ["id", "name", "description"]) {
    assert.ok(!/obsidian|plugin/i.test(String(m[key])), key);
  }
  assert.match(String(m.authorUrl), /^https:\/\/github\.com\/[\w-]+$/);
  assert.equal(m.isDesktopOnly, false);
  const versions = JSON.parse(read("versions.json")) as Record<string, string>;
  assert.equal(versions[String(m.version)], m.minAppVersion);
  const pkg = JSON.parse(read("package.json")) as { version: string };
  assert.equal(pkg.version, m.version);
});

test("the license names its holder", () => {
  assert.match(read("LICENSE"), /^Copyright \(c\) \d{4} \S/m);
});

test("every tile file belongs to a registered pattern and draws sharp at 400px", async () => {
  const ids = new Set(BACKGROUNDS.map((b) => b.id));
  for (const file of readdirSync("assets/tiles")) {
    const m = /^([a-z]+)-(light|dark)\.webp$/.exec(file);
    assert.ok(m && ids.has(m[1] as never), `stray tile: ${file}`);
    // WebP VP8 header: width sits in bytes 26-27 of a lossy file.
    const buf = readFileSync(`assets/tiles/${file}`);
    assert.equal(buf.toString("ascii", 12, 16), "VP8 ", `${file}: expected lossy WebP`);
    assert.equal(buf.readUInt16LE(26) & 0x3fff, 800, `${file}: expected 800px wide`);
  }
});

// ------------------------------------------------------- styling contract

/** The public tokens docs/STYLING.md lists, from its table. */
function documentedTokens(): Set<string> {
  return new Set([...read("docs/STYLING.md").matchAll(/^\| `(--hc-[a-z-]+)` \|/gm)].map((m) => m[1]));
}
/** Tokens from before the contract, still read as fallbacks. */
const LEGACY_TOKENS = new Set(["--hc-gap", "--hc-surface"]);

test("the styles read exactly the public tokens the guide documents", () => {
  const used = new Set<string>();
  for (const { text } of cssPartials()) {
    for (const m of code(text).matchAll(/var\((--hc-[a-z-]+)/g)) if (!LEGACY_TOKENS.has(m[1])) used.add(m[1]);
  }
  assert.deepEqual([...used].sort(), [...documentedTokens()].sort());
});

test("Home Cards reads every public token with its own default behind it", () => {
  for (const { file, text } of cssPartials()) {
    for (const m of code(text).matchAll(/var\(--hc-([a-z-]+),\s*([^;]*)/g)) {
      if (LEGACY_TOKENS.has(`--hc-${m[1]}`)) continue;
      const fallback = m[2].replace(/^var\(--hc-(gap|surface),\s*/, "");
      assert.ok(fallback.startsWith(`var(--_hc-${m[1]})`), `${file}: --hc-${m[1]} falls back to --_hc-${m[1]}`);
    }
  }
});

test("Home Cards declares public tokens only in its Style Settings layer", () => {
  for (const { file, text } of cssPartials()) {
    if (file.endsWith("95-style-settings.css")) continue;
    assert.ok(!/(^|[\s;{])--hc-[a-z-]+\s*:/.test(code(text)), `${file} declares a public token`);
  }
  for (const { file, text } of allSources()) {
    assert.ok(!/["'`]--hc-/.test(code(text)), `${file} sets a public token; use an --_hc- one`);
  }
});

test("Style Settings controls set public tokens with bounded ranges", () => {
  const block = read("styles/95-style-settings.css");
  assert.match(block, /\/\* @settings\s+name: Home Cards\s+id: home-cards/);
  const documented = documentedTokens();
  const controls = [...block.matchAll(/id: (hc-[a-z-]+)\n\s+title: [^\n]+\n(?:\s+description: [^\n]+\n)?\s+type: (variable-[a-z-]+)/g)];
  assert.ok(controls.length >= 5);
  for (const [, id, type] of controls) {
    assert.ok(documented.has(`--${id}`), `--${id} is a documented token`);
    if (type === "variable-number-slider") assert.match(block, new RegExp(`id: ${id}\\n[\\s\\S]*?min: [\\d.]+\\n\\s+max: [\\d.]+`), `${id} has bounds`);
  }
});

