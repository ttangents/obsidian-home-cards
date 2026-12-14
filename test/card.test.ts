import assert from "node:assert/strict";
import { test } from "vitest";
import { buildCard, type CardContext } from "../src/compose/card";
import { defaultSettings } from "../src/settings/schema";
import { migrateSectionCardDesign } from "../src/settings/normalize";
import { fakeVault } from "./fake-vault";

const v = fakeVault([
  {
    path: "n.md",
    fm: { type: "Organization", date: "2026-08-03", tags: ["firm/vendor", "firm/vendor", "a", "b", "c"] },
    size: 5 * 1024,
  },
  { path: "same.md", fm: { type: "Report", status: "Report" } },
]);
const ctx = (over: Partial<CardContext> = {}): CardContext => ({
  settings: defaultSettings(),
  cacheOf: (f) => v.app.metadataCache.getFileCache(f),
  now: new Date(),
  metaKey: "date",
  fields: [],
  image: "none",
  icons: new Map([["organization", "building"]]),
  ...over,
});

test("a card carries the type verbatim, its icon, and deduped, capped tags", async () => {
  const card = await buildCard(ctx(), v.file("n.md"));
  assert.equal(card.rubric, "Organization");
  assert.equal(card.icon, "building");
  assert.deepEqual(card.tags, ["firm/vendor", "a", "b"]);
  assert.equal(card.dek, null);
});

test("the footer leads with the ranking figure, then the date, then the size", async () => {
  const settings = { ...defaultSettings(), showFileSize: true };
  const card = await buildCard(ctx({ settings }), v.file("n.md"), "7 links");
  const parts = card.meta.split(" · ");
  assert.equal(parts.length, 3);
  assert.equal(parts[0], "7 links");
  assert.match(parts[1], /2026/);
  assert.equal(parts[2], "5 KB");
});

test("a footer value that repeats the type is dropped", async () => {
  const card = await buildCard(ctx({ metaKey: "status" }), v.file("same.md"));
  assert.equal(card.meta, "");
});

test("search covers title, type, tags and a fetched dek", async () => {
  const card = await buildCard(ctx({ deks: async () => "Opening Line" }), v.file("n.md"));
  for (const needle of ["n", "organization", "firm/vendor", "opening line"]) {
    assert.ok(card.search.includes(needle), needle);
  }
});

test("tags off yields none", async () => {
  const settings = { ...defaultSettings(), showTags: false };
  assert.deepEqual((await buildCard(ctx({ settings }), v.file("n.md"))).tags, []);
});

test("a note with no picture takes the stand-in; one with a picture keeps its own", async () => {
  const standIn = { url: "app://stand-in.png", cacheKey: "1:Stand-ins/a.png", whole: false };
  const own = { url: "app://own.png", cacheKey: "1:own.png", whole: false };
  const base = { image: "cover" as const, fallbackPicture: () => standIn };
  const bare = await buildCard(ctx({ ...base, pictures: () => ({ pictures: [] }) }), v.file("n.md"));
  assert.equal(bare.fallbackPicture, standIn);
  assert.equal(bare.image, standIn.url);
  assert.equal(bare.imageMode, "cover");
  const pictured = await buildCard(ctx({ ...base, pictures: () => ({ pictures: [own] }) }), v.file("n.md"));
  assert.equal(pictured.fallbackPicture, undefined);
  assert.equal(pictured.image, own.url);
  const noSlot = await buildCard(ctx({ ...base, image: "none", pictures: () => ({ pictures: [] }) }), v.file("n.md"));
  assert.equal(noSlot.fallbackPicture, undefined, "a section without pictures shows none");
});

test("Grid or Staggered columns set to show no picture skips the stand-in; Shelf and pictured notes are unchanged", async () => {
  const standIn = { url: "app://stand-in.png", cacheKey: "1:Stand-ins/a.png", whole: false };
  const own = { url: "app://own.png", cacheKey: "1:own.png", whole: false };
  const cover = migrateSectionCardDesign({ image: "cover", fields: [] }, { showDeks: false, dekLines: 0 });
  const card = (design: typeof cover, pictures: typeof own[]) =>
    buildCard(ctx({ image: "cover", design, fallbackPicture: () => standIn, pictures: () => ({ pictures }) }), v.file("n.md"));
  const leaveOut = { ...cover, layout: "staggered-columns" as const, withoutPicture: "none" as const };

  const bare = await card(leaveOut, []);
  assert.equal(bare.fallbackPicture, undefined);
  assert.equal(bare.image, null, "no picture at all");
  assert.equal((await card(leaveOut, [own])).image, own.url, "a note's own picture stays");
  assert.equal((await card({ ...leaveOut, withoutPicture: "stand-in" }, [])).fallbackPicture, standIn, "the default keeps the stand-in");
  assert.equal((await card({ ...leaveOut, layout: "grid" }, [])).fallbackPicture, undefined, "Grid follows it too");
  assert.equal((await card({ ...leaveOut, layout: "shelf" }, [])).fallbackPicture, standIn, "a Shelf keeps its stand-ins");
  assert.equal((await card({ ...leaveOut, design: "poster" }, [])).fallbackPicture, undefined, "Poster follows it too");
});
