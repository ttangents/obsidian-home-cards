import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { buildCard } from "../src/compose/card";
import { renderCardPreview } from "../src/render/card";
import { CARD_DESIGNS, defaultPicturesCard, defaultSettings, POSTER_CAPTIONS, type SectionCardDesign } from "../src/settings/schema";
import { fakeVault } from "./fake-vault";

vi.mock("obsidian", () => ({ Keymap: {}, setIcon: () => undefined, setTooltip: () => undefined }));

function fakeElement(): HTMLElement {
  const make = () => fakeElement();
  return {
    dataset: {}, style: { setProperty: () => undefined }, addClass: () => undefined,
    createEl: make, createDiv: make, createSpan: make,
  } as unknown as HTMLElement;
}

async function drawn(over: Partial<SectionCardDesign>): Promise<HTMLElement> {
  const vault = fakeVault([{ path: "Book.md" }]);
  const design = { ...defaultPicturesCard(), picture: "none" as const, ...over };
  const card = await buildCard({
    settings: defaultSettings(), cacheOf: () => null, now: new Date(0), metaKey: "date", fields: [], image: "none", design, icons: new Map(),
  }, vault.file("Book.md"));
  return renderCardPreview(fakeElement(), card, { showGlyph: false, showRubric: false, showDeks: false });
}

test("a Poster card carries its caption style for the stylesheet, and no other design carries one", async () => {
  for (const { id } of POSTER_CAPTIONS) {
    assert.equal((await drawn({ design: "poster", posterCaption: id })).dataset.posterCaption, id);
    for (const { id: design } of CARD_DESIGNS) {
      const { dataset } = await drawn({ design, posterCaption: id });
      assert.equal(dataset.design, design);
      if (design !== "poster") assert.equal("posterCaption" in dataset, false, design);
    }
  }
});
