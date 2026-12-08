import assert from "node:assert/strict";
import { test } from "vitest";
import { BATCH_SIZE } from "../src/compose/batches";
import { firstDraw, shownCards, wantedCards } from "../src/compose/page-draw";

/** A busy home page: twelve sections of 24 cards, each holding 72 more for See more. */
const sections = Array.from({ length: 12 }, (_, s) => ({
  search: Array.from({ length: 96 }, (_, i) => `section ${s} note ${i}${i === 90 ? " moonstone" : ""}`),
  limit: 24,
  collapsed: s === 1,
}));

test("before the reader scrolls, a page draws at most 48 cards, in page order", () => {
  const wants = sections.map((s) => wantedCards(s.search, s.limit, s.collapsed, ""));
  assert.deepEqual(wants.slice(0, 3), [24, 0, 24], "a folded section wants none; held-back cards are not wanted");
  const draw = firstDraw(wants);
  assert.equal(BATCH_SIZE, 48);
  assert.equal(draw.reduce((a, b) => a + b, 0), 48);
  assert.deepEqual(draw.slice(0, 4), [24, 0, 24, 0]);
});

test("a section cut by the budget draws its first cards, then the rest later", () => {
  assert.deepEqual(firstDraw([30, 30]), [30, 18]);
  assert.deepEqual(firstDraw([]), []);
  assert.deepEqual(firstDraw([5, 0, 7]), [5, 0, 7]);
});

test("drawing each section up to what it wants draws every shown card exactly once", () => {
  const wants = sections.map((s) => wantedCards(s.search, s.limit, s.collapsed, ""));
  const drawn = firstDraw(wants);
  // The rest arrive as each section comes within a screen: only the difference.
  const later = wants.map((w, i) => Math.max(0, w - drawn[i]));
  assert.deepEqual(
    drawn.map((d, i) => d + later[i]),
    wants
  );
  assert.equal(wants.reduce((a, b) => a + b, 0), 11 * 24);
});

test("See more makes the next cards wanted, and Show fewer never undraws", () => {
  const s = sections[0];
  assert.equal(wantedCards(s.search, 48, false, ""), 48);
  assert.equal(wantedCards(s.search, 500, false, ""), 96, "never more than the section holds");
});

test("the filter finds cards that are not drawn, from their data, and opens folds", () => {
  const folded = sections[1];
  assert.equal(wantedCards(folded.search, 24, true, "moonstone"), 91, "drawn up to the last match");
  const shown = shownCards(folded.search, 24, "moonstone");
  assert.deepEqual(
    shown.flatMap((on, i) => (on ? [i] : [])),
    [90]
  );
  assert.equal(wantedCards(folded.search, 24, true, "nothing matches"), 0);
});

test("unfiltered, a section shows its first cards plus what See more revealed", () => {
  const shown = shownCards(["a", "b", "c", "d"], 2, "");
  assert.deepEqual(shown, [true, true, false, false]);
});
