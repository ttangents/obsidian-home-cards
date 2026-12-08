import assert from "node:assert/strict";
import { test } from "vitest";
import { PictureShapes } from "../src/compose/picture-shapes";

test("picture proportions persist locally by picture revision and save once per burst", () => {
  let stored: unknown;
  let saves = 0;
  const local = {
    loadLocalStorage: () => stored,
    saveLocalStorage: (_key: string, value: unknown) => { stored = structuredClone(value); saves++; },
  };
  let scheduled = 0;
  const shapes = new PictureShapes(local, () => { scheduled++; });
  assert.equal(shapes.get("1:Cover.jpg"), undefined);
  shapes.remember("1:Cover.jpg", 1200, 800);
  shapes.remember("1:Cover.jpg", 1200, 800);
  shapes.remember("1:Poster.jpg", 640, 800);
  assert.equal(saves, 0);
  assert.equal(scheduled, 1);
  shapes.flush();
  shapes.flush();
  assert.equal(saves, 1);
  const reopened = new PictureShapes(local, () => undefined);
  assert.equal(reopened.get("1:Cover.jpg"), 1.5);
  assert.equal(reopened.get("1:Poster.jpg"), 0.8);
  assert.equal(reopened.get("2:Cover.jpg"), undefined);
  assert.equal(reopened.get(undefined), undefined);
});

test("shape caching drops malformed sizes and ignores pictures without a vault key", () => {
  const out = new Map<string, unknown>();
  const cache = new PictureShapes({
    loadLocalStorage: () => [["valid", 2], ["negative", -2], ["broken", "5"], ["infinite", Infinity]],
    saveLocalStorage: (key, value) => { out.set(key, value); },
  }, () => undefined);
  assert.equal(cache.get("valid"), 2);
  for (const key of ["negative", "broken", "infinite"]) assert.equal(cache.get(key), undefined);
  cache.remember(undefined, 1400, 500);
  cache.remember("bad", 1400, 0);
  cache.flush();
  assert.equal(out.size, 0);
  cache.remember("different", 100, 200);
  cache.flush();
  assert.deepEqual([...out.values()], [[ ["valid", 2], ["different", 0.5] ]]);
});
