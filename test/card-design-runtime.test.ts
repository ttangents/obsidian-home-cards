import assert from "node:assert/strict";
import { test } from "vitest";
import { basesCardDesign, basesDesignMenu } from "../src/compose/bases-options";
import { buildCard, type CardContext } from "../src/compose/card";
import { imageLinkFor } from "../src/compose/images";
import { defaultSettings } from "../src/settings/schema";
import { fakeVault } from "./fake-vault";

const config = (stored: Record<string, unknown>) => ({
  get: (key: string) => stored[key],
  getAsPropertyId: () => null,
});

test("Bases maps the old view options and preserves every explicit design", () => {
  const settings = defaultSettings();
  assert.equal(basesCardDesign(config({ layout: "rows", image: "cover" }), settings).design, "row");
  assert.equal(basesCardDesign(config({ image: "cover" }), settings).design, "cover");
  assert.equal(basesCardDesign(config({ image: "thumbnail" }), settings).picture, "automatic");
  assert.equal(basesCardDesign(config({}), settings).picture, "none");
  for (const design of ["summary", "cover", "poster", "row"] as const) {
    const stored = Object.freeze({ design, image: "cover", layout: "rows" });
    assert.equal(basesCardDesign(config(stored), settings).design, design);
    assert.equal(stored.layout, "rows");
  }
  const opts = basesDesignMenu(config({}));
  assert.ok(opts.some((option) => "key" in option && option.key === "design"));
  for (const [design, visible] of [["summary", false], ["cover", true], ["row", false]] as const) {
    const frame = basesDesignMenu(config({ design })).find((item) => "key" in item && item.key === "pictureShape");
    assert.ok(frame);
    assert.equal(frame.shouldHide?.(), !visible);
  }
});

test("the card model separates the section reason, note details and summary", async () => {
  const vault = fakeVault([{ path: "Reading note.md", fm: { author: "[[Author|Ada]]", progress: 0, finished: false } }]);
  const file = vault.file("Reading note.md");
  const settings = defaultSettings();
  const design = basesCardDesign(config({ design: "cover" }), settings);
  const context: CardContext = {
    settings, now: new Date(2026, 11, 9), metaKey: "date", fields: [], image: "cover", icons: new Map(),
    cacheOf: (note) => vault.app.metadataCache.getFileCache(note),
    deks: async () => "Read the next chapter.",
    design: { ...design, underTitle: "author", propertiesShown: ["progress", "finished"] },
  };
  const result = await buildCard(context, file, "Overdue by 3 days");
  assert.equal(result.reason, "Overdue by 3 days");
  assert.equal(result.underTitle, "Ada");
  assert.deepEqual(result.fields.map((field) => [field.name, field.text]), [["Progress", "0"], ["Finished", "No"]]);
  assert.equal(result.dek, "Read the next chapter.");
  assert.equal(result.design?.design, "cover");
});

test("Properties only does not fall back to an embedded picture", () => {
  const cache = {
    embeds: [{ link: "illustration.png" }],
  } as Parameters<typeof imageLinkFor>[0];
  assert.equal(imageLinkFor(cache, "cover, image", false), null);
  assert.equal(imageLinkFor(cache, "cover, image"), "illustration.png");
});
