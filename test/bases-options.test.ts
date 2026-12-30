import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { BASES_FOLDS_MAX, basesCardDesign, basesDesignMenu, basesFoldKey, basesOptionsMenu, readBasesOptions, toggleFold, viewOptions } from "../src/compose/bases-options";
import { defaultSettings } from "../src/settings/schema";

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
  assert.notEqual(basesFoldKey("A.base", "View", "Fiction"), basesFoldKey("A.base", "View", "History"), "two groups of one view");
});

test("folding one group and reopening keeps that group folded and no other", () => {
  const fiction = basesFoldKey("A.base", "View", "Fiction");
  const history = basesFoldKey("A.base", "View", "History");
  const stored = toggleFold([], fiction, true);
  // Reopening reads the stored keys afresh.
  const reopened = new Set(JSON.parse(JSON.stringify(stored)) as string[]);
  assert.equal(reopened.has(fiction), true);
  assert.equal(reopened.has(history), false);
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
  assert.deepEqual(kept, [...many.slice(1), "new"]);
});

test("opening the Bases view does not write its .base file or any note", () => {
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

test("the picture property defaults to Automatic, the plugin's own picture properties", () => {
  const property = option({ image: "cover" }, "imageProperty");
  assert.ok(property?.type === "property");
  assert.equal(property.default, undefined, "no property is chosen for the reader");
  assert.equal(property.placeholder, "Automatic");
});

test("the view reads its options through the base's config, by the keys the menu stores", () => {
  for (const key of menu({}).map((o) => ("key" in o ? o.key : ""))) assert.ok(["layout", "image", "imageProperty"].includes(key));
  assert.deepEqual(viewOptions(config({})), { layout: "grid", image: "none", imageProperty: null });
  assert.deepEqual(viewOptions(config({ layout: "rows", image: "thumbnail", imageProperty: "note.poster" })), {
    layout: "rows",
    image: "thumbnail",
    imageProperty: "poster",
  });
  for (const image of ["none", "thumbnail", "cover"]) assert.equal(viewOptions(config({ image })).image, image);
});

test("layout and picture are always shown", () => {
  for (const key of ["layout", "image"]) assert.equal(option({ image: "none" }, key)?.shouldHide, undefined);
});

test("a base offers a caption style for a Poster that shows pictures, and reads it", () => {
  const captionOption = (stored: Record<string, unknown>) => basesDesignMenu(config(stored)).find((o) => "key" in o && o.key === "posterCaption");
  const item = captionOption({ design: "poster" });
  assert.ok(item?.type === "dropdown");
  assert.equal(item.displayName, "Caption style");
  assert.equal(item.default, "frosted");
  assert.deepEqual(item.options, { frosted: "Frosted", fade: "Dark fade" });
  const hidden = (stored: Record<string, unknown>) => captionOption(stored)?.shouldHide?.();
  assert.equal(hidden({ design: "poster" }), false);
  assert.equal(hidden({ design: "poster", pictureSource: "properties-only" }), false);
  assert.equal(hidden({ design: "poster", pictureSource: "none" }), true);
  for (const design of [undefined, "summary", "cover", "row", "odd"]) assert.equal(hidden({ design }), true, String(design));

  const read = (stored: Record<string, unknown>) => basesCardDesign(config(stored), defaultSettings()).posterCaption;
  assert.equal(read({}), "frosted");
  assert.equal(read({ design: "poster" }), "frosted");
  assert.equal(read({ design: "poster", posterCaption: "fade" }), "fade");
  assert.equal(read({ design: "poster", posterCaption: "odd" }), "frosted");
});
