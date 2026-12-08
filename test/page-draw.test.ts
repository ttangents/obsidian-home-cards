import assert from "node:assert/strict";
import { test } from "vitest";
import { BATCH_SIZE } from "../src/compose/batches";
import { firstDraw, runs, shownCards, wantedCards } from "../src/compose/page-draw";

/** A busy home page: twelve sections of 24 cards, each holding 72 more for See more. */
const sections = Array.from({ length: 12 }, (_, s) => ({
  search: Array.from({ length: 96 }, (_, i) => `section ${s} note ${i}${i === 90 ? " moonstone" : ""}`),
  limit: 24,
  collapsed: s === 1,
}));

/* These test the plan only. The view that follows it is checked in a browser
 * through the harness (Roadmap ^r14): Node has no DOM. */
const count = (draw: number[][]) => draw.reduce((a, b) => a + b.length, 0);
const upTo = (n: number) => Array.from({ length: n }, (_, i) => i);

test("before the reader scrolls, a page draws at most 48 cards, in page order", () => {
  const wants = sections.map((s) => wantedCards(s.search, s.limit, s.collapsed, ""));
  assert.deepEqual(
    wants.slice(0, 3).map((w) => w.length),
    [24, 0, 24],
    "a folded section wants none; held-back cards are not wanted"
  );
  const draw = firstDraw(wants);
  assert.equal(BATCH_SIZE, 48);
  assert.equal(count(draw), 48);
  assert.deepEqual(draw.slice(0, 4), [upTo(24), [], upTo(24), []]);
});

test("the first batch gives a section cut by the budget its first cards, leaving the rest for later", () => {
  assert.deepEqual(firstDraw([upTo(30), upTo(30)]), [upTo(30), upTo(18)]);
  assert.deepEqual(firstDraw([]), []);
  assert.deepEqual(firstDraw([[0, 1, 2], [], [4, 9]]), [[0, 1, 2], [], [4, 9]]);
});

test("the first batch and what each section still wants together cover every shown card once", () => {
  const wants = sections.map((s) => wantedCards(s.search, s.limit, s.collapsed, ""));
  const drawn = firstDraw(wants);
  // The rest arrive as each section comes within a screen: only the difference.
  const later = wants.map((w, i) => w.filter((p) => !drawn[i].includes(p)));
  wants.forEach((w, i) => assert.deepEqual([...drawn[i], ...later[i]], w));
  assert.equal(count(wants), 11 * 24);
});

test("the first batch is the same each time it is worked out", () => {
  const wants = sections.map((s) => wantedCards(s.search, s.limit, s.collapsed, ""));
  assert.deepEqual(firstDraw(wants), firstDraw(wants));
});

test("See more makes the next cards wanted, and never more than the section holds", () => {
  const s = sections[0];
  assert.deepEqual(wantedCards(s.search, 48, false, ""), upTo(48));
  assert.deepEqual(wantedCards(s.search, 500, false, ""), upTo(96));
});

test("the filter finds cards that are not drawn, from their data, and opens folds", () => {
  const folded = sections[1];
  assert.deepEqual(wantedCards(folded.search, 24, true, "moonstone"), [90], "only the match, not the cards above it");
  const shown = shownCards(folded.search, 24, "moonstone");
  assert.deepEqual(
    shown.flatMap((on, i) => (on ? [i] : [])),
    [90]
  );
  assert.deepEqual(wantedCards(folded.search, 24, true, "nothing matches"), []);
});

test("a filter matching many cards draws 48 of them at once, in page order", () => {
  const wants = sections.map((s) => wantedCards(s.search, s.limit, s.collapsed, "note"));
  assert.equal(count(wants), 12 * 96, "every card matches");
  const draw = firstDraw(wants);
  assert.equal(count(draw), 48);
  assert.deepEqual(draw[0], upTo(48));
});

test("unfiltered, a section shows its first cards plus what See more revealed", () => {
  const shown = shownCards(["a", "b", "c", "d"], 2, "");
  assert.deepEqual(shown, [true, true, false, false]);
});

test("cards to draw are split into runs of neighbours, in order", () => {
  assert.deepEqual(runs([]), []);
  assert.deepEqual(runs([3]), [[3, 1]]);
  assert.deepEqual(runs([0, 1, 2, 5, 6, 9]), [
    [0, 3],
    [5, 2],
    [9, 1],
  ]);
});
