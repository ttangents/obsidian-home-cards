import assert from "node:assert/strict";
import { test } from "vitest";
import { basesCardDesign, basesDesignMenu } from "../src/compose/bases-options";
import { staggeredPositions } from "../src/render/staggered";
import { defaultSettings, usesStaggeredColumns } from "../src/settings/schema";

test("unequal cards go into the shortest column in reading order", () => {
  assert.deepEqual(staggeredPositions([240, 100, 154, 165, 200, 100, 50], 3, 12), {
    cards: [
      { column: 0, top: 0 },
      { column: 1, top: 0 },
      { column: 2, top: 0 },
      { column: 1, top: 112 },
      { column: 2, top: 166 },
      { column: 0, top: 252 },
      { column: 1, top: 289 },
    ],
    height: 366,
  });
});

test("appending a batch keeps the placements of cards already on screen", () => {
  const heights = [320, 142, 190, 120, 210, 280, 90, 180, 120];
  for (const columns of [1, 2, 3, 4, 5]) {
    const first = staggeredPositions(heights.slice(0, 4), columns, 12);
    const all = staggeredPositions(heights, columns, 12);
    assert.deepEqual(all.cards.slice(0, 4), first.cards);
    const bottoms = Array<number>(columns).fill(-12);
    all.cards.forEach(({ column, top }, index) => {
      assert.ok(top >= bottoms[column] + 12);
      if (index) assert.ok(top >= all.cards[index - 1].top);
      bottoms[column] = top + heights[index];
    });
    assert.equal(all.height, Math.max(...bottoms));
  }
  assert.deepEqual(staggeredPositions([], 2, 12), { cards: [], height: 0 });
});

test("only Cover and Poster can use Staggered columns", () => {
  for (const design of ["cover", "poster", "summary", "row"] as const) {
    assert.equal(usesStaggeredColumns({ design, layout: "staggered-columns" }), design === "cover" || design === "poster");
    assert.equal(usesStaggeredColumns({ design, layout: "grid" }), false);
    assert.equal(usesStaggeredColumns({ design, layout: "shelf" }), false);
  }
});

test("Bases enables Staggered columns on the named picture designs and keeps legacy Rows", () => {
  const values: Record<string, string> = { layout: "rows", image: "cover" };
  const config = { get: (key: string) => values[key], getAsPropertyId: () => null };
  const settings = defaultSettings();
  const layout = basesDesignMenu(config).find((option) => "key" in option && option.key === "cardLayout");
  assert.ok(layout?.type === "dropdown");
  assert.deepEqual(layout.options, { grid: "Grid", "staggered-columns": "Staggered columns" });
  assert.equal(layout.shouldHide?.(), true);
  assert.equal(basesCardDesign(config, settings).design, "row");
  values.cardLayout = "staggered-columns";
  for (const design of ["poster", "cover", "summary", "row"] as const) {
    values.design = design;
    assert.equal(usesStaggeredColumns(basesCardDesign(config, settings)), design === "cover" || design === "poster");
    assert.equal(layout.shouldHide?.(), design === "summary" || design === "row");
  }
  delete values.cardLayout;
  values.design = "cover";
  assert.equal(basesCardDesign(config, settings).layout, "grid");
  delete values.design;
  assert.equal(basesCardDesign(config, settings).design, "row");
});

test("Bases offers the choice for cards without a picture in Grid and Staggered columns, and reads it", () => {
  const settings = defaultSettings();
  const read = (values: Record<string, unknown>) => {
    const config = { get: (key: string) => values[key], getAsPropertyId: () => null };
    const item = basesDesignMenu(config).find((option) => "key" in option && option.key === "withoutPicture");
    assert.ok(item && "shouldHide" in item);
    return { hidden: item.shouldHide?.(), design: basesCardDesign(config, settings) };
  };
  const staggered = { design: "cover", cardLayout: "staggered-columns" };
  assert.equal(read(staggered).hidden, false);
  assert.equal(read(staggered).design.withoutPicture, "stand-in", "the default keeps stand-ins");
  assert.equal(read({ ...staggered, withoutPicture: "none" }).design.withoutPicture, "none");
  assert.equal(read({ ...staggered, withoutPicture: "odd" }).design.withoutPicture, "stand-in");
  assert.equal(read({ ...staggered, cardLayout: "grid" }).hidden, false);
  assert.equal(read({ ...staggered, pictureSource: "none" }).hidden, true);
  assert.equal(read({ design: "summary", cardLayout: "staggered-columns" }).hidden, true);
});
