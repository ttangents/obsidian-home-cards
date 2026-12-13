import assert from "node:assert/strict";
import { test } from "vitest";
import { standInIndex } from "../src/compose/images";

test("a note always gets the same stand-in picture", () => {
  for (const path of ["a.md", "Reports/Agentic AI.md", "ü/ñ.md"]) {
    assert.equal(standInIndex(path, 12), standInIndex(path, 12));
    const i = standInIndex(path, 12);
    assert.ok(Number.isInteger(i) && i >= 0 && i < 12);
  }
  assert.equal(standInIndex("anything.md", 1), 0);
});

test("stand-in pictures spread over the folder", () => {
  const counts = new Array<number>(12).fill(0);
  for (let n = 0; n < 1200; n++) counts[standInIndex(`Notes/note ${n}.md`, 12)]++;
  assert.ok(Math.min(...counts) > 60 && Math.max(...counts) < 140, counts.join(","));
});
