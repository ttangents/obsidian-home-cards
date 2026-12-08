import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { BASES_FOLDS_MAX, basesFoldKey, basesOptionsMenu, readBasesOptions, toggleFold } from "../src/compose/bases-options";

const reader = (stored: Record<string, unknown>) => (key: string) => stored[key];

test("a new base view shows a grid with no pictures", () => {
  assert.deepEqual(readBasesOptions(reader({}), null), { layout: "grid", image: "none", imageProperty: null });
});

test("the reader's choices are read as stored", () => {
  const options = readBasesOptions(reader({ layout: "rows", image: "cover" }), "note.poster");
  assert.deepEqual(options, { layout: "rows", image: "cover", imageProperty: "poster" });
});

test("a value this version does not know falls back to the default", () => {
  for (const bad of ["masonry", 3, null, ["grid"], { layout: "rows" }]) {
    assert.deepEqual(readBasesOptions(reader({ layout: bad, image: bad }), null), {
      layout: "grid",
      image: "none",
      imageProperty: null,
    });
  }
});

test("only a note property can name the picture", () => {
  assert.equal(readBasesOptions(reader({ image: "thumbnail" }), "file.name").imageProperty, null);
  assert.equal(readBasesOptions(reader({ image: "thumbnail" }), "formula.cover").imageProperty, null);
  assert.equal(readBasesOptions(reader({ image: "thumbnail" }), "note.").imageProperty, null);
  assert.equal(readBasesOptions(reader({ image: "thumbnail" }), "note.my cover").imageProperty, "my cover");
});

test("a group's fold key names the place, the view and the group", () => {
  assert.equal(basesFoldKey("Reading.base", "Books", "Fiction"), basesFoldKey("Reading.base", "Books", "Fiction"));
  assert.notEqual(basesFoldKey("A#B.base", "C", "x"), basesFoldKey("A.base", "B#C", "x"));
  assert.notEqual(basesFoldKey("A.base", "View", "x"), basesFoldKey("B.base", "View", "x"));
  assert.notEqual(basesFoldKey("A.base", "One", "x"), basesFoldKey("A.base", "Two", "x"));
});

test("folding adds a key once, newest last; unfolding removes it", () => {
  let keys = toggleFold([], "a", true);
  keys = toggleFold(keys, "b", true);
  keys = toggleFold(keys, "a", true);
  assert.deepEqual(keys, ["b", "a"]);
  assert.deepEqual(toggleFold(keys, "b", false), ["a"]);
  assert.deepEqual(toggleFold(keys, "missing", false), ["b", "a"]);
});

test("the remembered folds stay within their limit, the oldest going first", () => {
  const many = Array.from({ length: BASES_FOLDS_MAX }, (_, i) => `k${i}`);
  const kept = toggleFold(many, "new", true);
  assert.equal(kept.length, BASES_FOLDS_MAX);
  assert.equal(kept[0], "k1");
  assert.equal(kept[kept.length - 1], "new");
});

test("the Bases view reads its options and never writes the base or any file", () => {
  // A guard on the source: the byte-for-byte check of a .base file needs
  // Obsidian itself (see Roadmap r14).
  for (const file of ["src/render/bases-view.ts", "src/compose/bases-options.ts", "src/compose/batches.ts"]) {
    const source = readFileSync(file, "utf8");
    assert.doesNotMatch(source, /\.config\.set\(/, file);
    assert.doesNotMatch(source, /\bvault\.(modify|process|create|append|delete|rename|trash)|adapter\.|fileManager\./, file);
  }
});

const config = (stored: Record<string, unknown>) => ({
  get: (key: string) => stored[key],
  getAsPropertyId: (key: string) => (typeof stored[key] === "string" ? (stored[key] as `note.${string}`) : null),
});
const menu = (stored: Record<string, unknown>) => basesOptionsMenu(config(stored));
const option = (stored: Record<string, unknown>, key: string) => menu(stored).find((o) => "key" in o && o.key === key);

test("the options menu offers layout, picture and picture property, with today's look as the defaults", () => {
  const [layout, image, property] = menu({});
  assert.deepEqual(layout, { type: "dropdown", key: "layout", displayName: "Layout", default: "grid", options: { grid: "Grid", rows: "Rows" } });
  assert.deepEqual(image, {
    type: "dropdown",
    key: "image",
    displayName: "Picture",
    default: "none",
    options: { none: "None", thumbnail: "Small", cover: "Across the top" },
  });
  assert.equal(property.type, "property");
  assert.equal(property.displayName, "Picture property");
});

test("the picture property is hidden while the view shows no pictures", () => {
  const hidden = (stored: Record<string, unknown>) => option(stored, "imageProperty")?.shouldHide?.();
  assert.equal(hidden({}), true);
  assert.equal(hidden({ image: "none" }), true);
  assert.equal(hidden({ image: "thumbnail" }), false);
  assert.equal(hidden({ image: "cover" }), false);
  assert.equal(hidden({ image: "poster" }), true);
});

test("hiding follows the reader's latest choice, not the one when the menu opened", () => {
  const stored: Record<string, unknown> = {};
  const property = basesOptionsMenu(config(stored)).find((o) => "key" in o && o.key === "imageProperty");
  assert.equal(property?.shouldHide?.(), true);
  stored.image = "cover";
  assert.equal(property?.shouldHide?.(), false);
});

test("the picture property offers note properties only", () => {
  const property = option({}, "imageProperty");
  assert.ok(property?.type === "property" && property.filter);
  assert.equal(property.filter("note.cover"), true);
  assert.equal(property.filter("file.name"), false);
  assert.equal(property.filter("formula.picture"), false);
});

test("layout and picture are always shown", () => {
  for (const key of ["layout", "image"]) assert.equal(option({ image: "none" }, key)?.shouldHide, undefined);
});
