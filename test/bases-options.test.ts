import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";
import { BASES_FOLDS_MAX, basesFoldKey, readBasesOptions, toggleFold } from "../src/compose/bases-options";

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

test("the Bases view reads its options and never writes the base's configuration", () => {
  const source = readFileSync("src/render/bases-view.ts", "utf8");
  assert.doesNotMatch(source, /\.config\.set\(/);
});
