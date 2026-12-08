import assert from "node:assert/strict";
import { test } from "vitest";
import { BATCH_SIZE, BatchLoader } from "../src/compose/batches";

/** 2,000 entries in groups of uneven size, one of them empty. */
const sizes = [7, 0, 1200, 1, 500, 292];
const groups = sizes.map((n, g) => ({ entries: Array.from({ length: n }, (_, i) => `${g}:${i}`) }));
const total = sizes.reduce((a, b) => a + b, 0);

function harness() {
  const built: string[] = [];
  const mounted: { group: number; first: number; cards: string[] }[] = [];
  const loader = new BatchLoader(
    groups,
    async (entry: string) => {
      built.push(entry);
      await Promise.resolve();
      return `card ${entry}`;
    },
    (group, first, cards) => mounted.push({ group, first, cards })
  );
  return { built, mounted, loader };
}

test("the suite's base has 2,000 entries", () => {
  assert.equal(total, 2000);
});

test("opening builds and draws at most 48 cards", async () => {
  const { built, mounted, loader } = harness();
  assert.equal(BATCH_SIZE, 48);
  assert.equal(await loader.next(), true);
  assert.equal(built.length, 48);
  assert.equal(mounted.flatMap((m) => m.cards).length, 48);
});

test("scrolling to the end builds and draws every card exactly once, in order", async () => {
  const { built, mounted, loader } = harness();
  let batches = 0;
  while (await loader.next()) batches++;
  batches++;
  assert.equal(loader.done, true);
  const expected = groups.flatMap((g) => g.entries);
  assert.deepEqual(built, expected);
  assert.deepEqual(
    mounted.flatMap((m) => m.cards),
    expected.map((e) => `card ${e}`)
  );
  assert.equal(batches, Math.ceil(total / 48));
  // Each drawing names its group and the position of its first card there.
  for (const { group, first, cards } of mounted) {
    cards.forEach((card, i) => assert.equal(card, `card ${group}:${first + i}`));
  }
  assert.equal(await loader.next(), false);
  assert.equal(built.length, total);
});

test("a batch that spans groups draws into each group in turn", async () => {
  const { mounted, loader } = harness();
  await loader.next();
  assert.deepEqual(
    mounted.map((m) => [m.group, m.first, m.cards.length]),
    [
      [0, 0, 7],
      [2, 0, 41],
    ]
  );
});

test("asking again while a batch is building does not build it twice", async () => {
  const { built, loader } = harness();
  const a = loader.next();
  const b = loader.next();
  await Promise.all([a, b]);
  assert.equal(built.length, 48);
});

test("a cancelled loader draws nothing more, even a batch already building", async () => {
  const { mounted, loader } = harness();
  const pending = loader.next();
  loader.cancel();
  assert.equal(await pending, false);
  assert.equal(mounted.length, 0);
  assert.equal(await loader.next(), false);
});

test("a base with no entries is done at once", async () => {
  const built: string[] = [];
  const loader = new BatchLoader([{ entries: [] }], async (e: string) => (built.push(e), e), () => assert.fail("drew"));
  assert.equal(loader.done, true);
  assert.equal(await loader.next(), false);
  assert.equal(built.length, 0);
});

test("a card that fails to build stops that batch and is reported", async () => {
  const loader = new BatchLoader(
    [{ entries: ["a", "b"] }],
    async (e: string) => {
      if (e === "b") throw new Error("broken");
      return e;
    },
    () => assert.fail("drew a failed batch")
  );
  await assert.rejects(loader.next(), /broken/);
});
