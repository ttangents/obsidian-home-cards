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
  const { built, mounted, loader } = harness();
  const pending = loader.next();
  loader.cancel();
  assert.equal(await pending, false);
  assert.equal(mounted.length, 0);
  const builds = built.length;
  assert.equal(await loader.next(), false);
  assert.equal(built.length, builds, "nothing is built after cancelling");
  assert.equal(mounted.length, 0);
  assert.equal(loader.done, true);
});

test("a request during the last batch waits until its cards are drawn", async () => {
  let release: () => void = () => undefined;
  const hold = new Promise<void>((r) => (release = r));
  const mounted: string[] = [];
  const loader = new BatchLoader(
    [{ entries: ["a", "b"] }],
    async (e: string) => {
      await hold;
      return e;
    },
    (_g, _f, cards) => mounted.push(...cards)
  );
  const first = loader.next();
  const second = loader.next();
  assert.equal(loader.done, false, "not done while the last batch is building");
  release();
  assert.deepEqual(await Promise.all([first, second]), [false, false]);
  assert.deepEqual(mounted, ["a", "b"], "both callers saw the cards drawn, once");
  assert.equal(loader.done, true);
});

test("a folded group is built only when the reader opens it, in its own order", async () => {
  const folded = new Set([0]);
  const built: string[] = [];
  const mounted: [number, number, string[]][] = [];
  const loader = new BatchLoader(
    [{ entries: Array.from({ length: 2000 }, (_, i) => `a${i}`) }, { entries: ["b0", "b1"] }],
    async (e: string) => (built.push(e), e),
    (g, first, cards) => mounted.push([g, first, cards]),
    (g) => folded.has(g)
  );
  assert.equal(await loader.next(), false, "only folded cards remain");
  assert.deepEqual(built, ["b0", "b1"]);
  assert.equal(loader.done, false);
  // Opening the group builds its first batch.
  folded.delete(0);
  assert.equal(await loader.next(), true);
  assert.equal(built.length, 2 + 48);
  assert.deepEqual(mounted[mounted.length - 1].slice(0, 2), [0, 0]);
  while (await loader.next());
  assert.deepEqual(built.slice(2), Array.from({ length: 2000 }, (_, i) => `a${i}`));
  assert.equal(loader.done, true);
});

/** A loader whose builds wait until `release`; group 0 is open, the rest folded. */
function held(sizes: number[]) {
  let release: () => void = () => undefined;
  const hold = new Promise<void>((r) => (release = r));
  const folded = new Set(sizes.map((_, g) => g).slice(1));
  const mounted: [number, number, number][] = [];
  const loader = new BatchLoader(
    sizes.map((n, g) => ({ entries: Array.from({ length: n }, (_, i) => `${g}:${i}`) })),
    async (e: string) => {
      await hold;
      return e;
    },
    (g, first, cards) => mounted.push([g, first, cards.length]),
    (g) => folded.has(g)
  );
  return { loader, mounted, folded, release: () => release() };
}

test("a group opened while a batch is building is drawn first, then page order resumes", async () => {
  const { loader, mounted, folded, release } = held([200, 100]);
  const building = loader.next();
  // The reader opens the second group while the first batch is building.
  folded.delete(1);
  const opening = loader.drawGroup(1);
  release();
  await building;
  assert.deepEqual(mounted, [[0, 0, 48]], "the batch already building is drawn as it was");
  assert.equal(await opening, true);
  assert.deepEqual(mounted[1], [1, 0, 48], "the opened group comes first");
  // The opened group still has 52 cards, yet the next batch is in page order.
  await loader.next();
  assert.deepEqual(mounted[2], [0, 48, 48], "page order resumes after one batch");
});

test("two groups opened during one batch are each drawn before their opening resolves", async () => {
  const { loader, mounted, folded, release } = held([200, 100, 100]);
  const building = loader.next();
  folded.delete(1);
  folded.delete(2);
  let bDone = false;
  let cDone = false;
  const drawnFor = (g: number) => mounted.some(([group]) => group === g);
  // Each opening resolves only once its own group's cards are drawn.
  const b = loader.drawGroup(1).then(() => {
    assert.ok(drawnFor(1), "B's cards are drawn when B's opening resolves");
    bDone = true;
  });
  const c = loader.drawGroup(2).then(() => {
    assert.ok(drawnFor(2), "C's cards are drawn when C's opening resolves");
    cDone = true;
  });
  release();
  await building;
  await c;
  assert.equal(cDone, true);
  // The first opened group was not lost to the second.
  await b;
  assert.equal(bDone, true);
  const first = (g: number) => mounted.findIndex(([group]) => group === g);
  assert.ok(first(1) > 0 && first(2) > 0, "both groups were drawn");
  assert.ok(first(1) < first(2), "in the order the reader opened them");
  assert.ok(first(2) <= 2, "neither waited behind the first group's remaining cards");
});

test("opening a group whose cards fail to build does not wait for ever", async () => {
  const folded = new Set([1]);
  const loader = new BatchLoader(
    [{ entries: ["a"] }, { entries: ["b"] }],
    async (e: string) => {
      if (e === "b") throw new Error("broken");
      return e;
    },
    () => undefined,
    (g) => folded.has(g)
  );
  await loader.next();
  folded.delete(1);
  await assert.rejects(loader.drawGroup(1), /broken/);
  // Asked again, it tries again and settles rather than loops.
  await assert.rejects(loader.drawGroup(1), /broken/);
  assert.equal(loader.undrawn(1), 1, "the card is still to draw");
});

test("a batch that fails to build loses no cards: the next one builds them again", async () => {
  let fail = true;
  const mounted: string[] = [];
  const loader = new BatchLoader(
    [{ entries: Array.from({ length: 100 }, (_, i) => `c${i}`) }],
    async (e: string) => {
      if (fail && e === "c60") throw new Error("broken");
      return e;
    },
    (_g, _first, cards) => mounted.push(...cards)
  );
  await loader.next();
  await assert.rejects(loader.next(), /broken/);
  assert.equal(mounted.length, 48, "the failed batch draws nothing");
  assert.equal(loader.undrawn(0), 52);
  fail = false;
  while (await loader.next());
  assert.deepEqual(mounted, Array.from({ length: 100 }, (_, i) => `c${i}`), "every card once, in order");
});

test("a group's cards count as drawn only once drawn, not while building", async () => {
  const { loader, release } = held([60]);
  const building = loader.next();
  assert.equal(loader.undrawn(0), 60, "building, not yet drawn");
  release();
  await building;
  assert.equal(loader.undrawn(0), 12);
});

test("each group says how many of its cards are still to draw", async () => {
  const { loader } = harness();
  assert.deepEqual(sizes.map((_, g) => loader.undrawn(g)), sizes);
  await loader.next();
  assert.deepEqual(sizes.map((_, g) => loader.undrawn(g)), [0, 0, 1200 - 41, 1, 500, 292]);
  while (await loader.next());
  assert.deepEqual(sizes.map((_, g) => loader.undrawn(g)), sizes.map(() => 0));
});

test("a group the reader holds is not spilled into, but draws when asked for by name", async () => {
  const held = new Set([1]);
  const mounted: [number, number][] = [];
  const loader = new BatchLoader(
    [{ entries: ["a0", "a1"] }, { entries: Array.from({ length: 60 }, (_, i) => `b${i}`) }],
    async (e: string) => e,
    (g, _first, cards) => mounted.push([g, cards.length]),
    () => false,
    48,
    (g) => held.has(g)
  );
  await loader.next();
  assert.deepEqual(mounted, [[0, 2]], "the batch for the first group stops short of the held one");
  assert.equal(await loader.next(), false, "with only a held group left, nothing more comes on its own");
  assert.deepEqual(mounted, [[0, 2]], "and it is not drawn on its own");
  await loader.drawGroup(1);
  assert.deepEqual(mounted[1], [1, 48], "asked for by name, it draws");
});

test("a group the reader takes hold of while a batch builds is not drawn into, and loses no cards", async () => {
  const held = new Set<number>();
  let release: () => void = () => undefined;
  const hold = new Promise<void>((r) => (release = r));
  const mounted: [number, number, number][] = [];
  const started: string[] = [];
  const loader = new BatchLoader(
    [{ entries: ["a0", "a1"] }, { entries: Array.from({ length: 60 }, (_, i) => `b${i}`) }],
    async (e: string) => {
      started.push(e);
      await hold;
      return e;
    },
    (g, first, cards) => mounted.push([g, first, cards.length]),
    () => false,
    48,
    (g) => held.has(g)
  );
  const building = loader.next();
  assert.equal(started.filter((e) => e.startsWith("b")).length, 46, "the batch is building 46 of the second group's cards");
  // Now the reader focuses that group's button.
  held.add(1);
  release();
  await building;
  assert.deepEqual(mounted, [[0, 0, 2]], "the held group's share is not drawn");
  assert.equal(loader.undrawn(1), 60);
  await loader.drawGroup(1);
  assert.deepEqual(mounted[1], [1, 0, 48], "asked for, it draws from its first card");
});

test("loading on its own for a group the reader then holds draws nothing there, and stops", async () => {
  const held = new Set<number>();
  const gates = new Map<string, () => void>();
  const started: string[] = [];
  const mounted: number[] = [];
  const loader = new BatchLoader(
    [{ entries: ["a0"] }, { entries: ["b0", "b1"] }, { entries: ["c0"] }],
    (e: string) =>
      new Promise<string>((resolve) => {
        started.push(e);
        gates.set(e, () => resolve(e));
      }),
    (g) => mounted.push(g),
    () => false,
    1,
    (g) => held.has(g)
  );
  // Batches of one; the third group is open, so it is there to be built.
  const opening = loader.next();
  gates.get("a0")?.();
  await opening;
  // The view asks for the second group on its own; its card starts building.
  const automatic = loader.drawGroup(1, false);
  assert.deepEqual(started, ["a0", "b0"], "the automatic request started building");
  // The reader focuses that group's button before the card is drawn.
  held.add(1);
  gates.get("b0")?.();
  await automatic;
  assert.deepEqual(mounted, [0], "nothing is drawn away from under the reader");
  assert.equal(loader.undrawn(1), 2);
  assert.deepEqual(started, ["a0", "b0"], "and it stops asking, building nothing else");
  // Pressed, the button draws.
  const pressed = loader.drawGroup(1);
  await Promise.resolve();
  gates.get("b0")?.();
  for (const e of started.slice(2)) gates.get(e)?.();
  await pressed;
  assert.deepEqual(mounted, [0, 1]);
});

test("a group that failed does not stay first: the next batch is in page order", async () => {
  let broken = true;
  const folded = new Set([1]);
  const mounted: [number, number][] = [];
  const loader = new BatchLoader(
    [{ entries: Array.from({ length: 100 }, (_, i) => `a${i}`) }, { entries: ["b0"] }],
    async (e: string) => {
      if (broken && e === "b0") throw new Error("broken");
      return e;
    },
    (g, first) => mounted.push([g, first]),
    (g) => folded.has(g)
  );
  await loader.next();
  folded.delete(1);
  await assert.rejects(loader.drawGroup(1), /broken/);
  broken = false;
  await loader.next();
  assert.deepEqual(mounted[1], [0, 48], "page order, not the failed group");
});

test("a share that fails to draw is drawn again later, and the shares before it are not", async () => {
  let failOnce = true;
  const mounted: string[] = [];
  const loader = new BatchLoader(
    [{ entries: ["a0", "a1"] }, { entries: ["b0", "b1"] }],
    async (e: string) => e,
    (g, _first, cards) => {
      if (g === 1 && failOnce) {
        failOnce = false;
        throw new Error("could not draw");
      }
      mounted.push(...cards);
    }
  );
  await assert.rejects(loader.next(), /could not draw/);
  assert.deepEqual(mounted, ["a0", "a1"]);
  assert.equal(loader.undrawn(0), 0, "the first group's share counts as drawn");
  assert.equal(loader.undrawn(1), 2, "the failed share does not");
  while (await loader.next());
  assert.deepEqual(mounted, ["a0", "a1", "b0", "b1"], "each card once");
});

test("a group asked for draws even when another group's share of its batch fails", async () => {
  let fail = true;
  const mounted: number[] = [];
  const entries = (g: string, n: number) => Array.from({ length: n }, (_, i) => `${g}${i}`);
  const folded = new Set([0]);
  const loader = new BatchLoader(
    [{ entries: entries("a", 30) }, { entries: entries("b", 10) }, { entries: entries("c", 5) }],
    async (e: string) => {
      if (fail && e === "b3") throw new Error("broken");
      return e;
    },
    (g, _first, cards) => mounted.push(...cards.map(() => g)),
    (g) => folded.has(g)
  );
  // The first group is opened: its 30 cards lead a batch that also takes
  // the second group's, one of which cannot be built, and the third's.
  folded.delete(0);
  await assert.rejects(loader.drawGroup(0), /broken/);
  assert.equal(loader.undrawn(0), 0, "the group asked for is drawn");
  assert.equal(loader.undrawn(1), 10, "the failed share is left to build again");
  assert.equal(loader.undrawn(2), 0, "a share after the failed one is drawn too");
  fail = false;
  while (await loader.next());
  assert.deepEqual(
    mounted,
    [...Array<number>(30).fill(0), ...Array<number>(5).fill(2), ...Array<number>(10).fill(1)],
    "each card once"
  );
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
