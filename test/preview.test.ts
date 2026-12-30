import assert from "node:assert/strict";
import { test } from "vitest";
import { composePage } from "../src/compose/compose";
import { previewCard } from "../src/compose/preview";
import { sectionCardDesign } from "../src/settings/normalize";
import { blankSection, CARD_DESIGNS, defaultPicturesCard, defaultSettings } from "../src/settings/schema";
import { fakeVault } from "./fake-vault";

const NOW = new Date(2026, 11, 30, 10);

test("the Pictures look preview carries the line a real picture card carries, in every design", async () => {
  const vault = fakeVault([{ path: "Hokusai.md", embeds: ["Art/wave.jpg"] }], { attachments: ["Art/wave.jpg"] });
  const file = vault.app.vault.getFileByPath("Art/wave.jpg");
  assert.ok(file);
  for (const { id } of CARD_DESIGNS) {
    const design = { ...defaultPicturesCard(), design: id, underTitle: "file.folder", propertiesShown: ["file.name"] };
    const settings = { ...defaultSettings(), picturesCard: design };
    const real = (await composePage(vault.app, settings, { pictures: true, now: NOW })).sections[0].cards[0];
    const preview = await previewCard(vault.app, file, { settings, design, metaKey: "date", deks: async () => "", now: NOW });
    const parts = (card: typeof real) => ({
      reason: card.reason, underTitle: card.underTitle, fields: card.fields.map((field) => field.text),
      design: card.design, image: card.image, imageSlot: card.imageSlot, dek: card.dek,
    });
    assert.equal(preview.reason, "wave.jpg", id);
    assert.deepEqual(parts(preview), parts(real), id);
  }
});

test("a note section's preview gives no reason, and reads the note's opening line", async () => {
  const vault = fakeVault([{ path: "Book.md", fm: { cover: "jacket.jpg" } }], { attachments: ["jacket.jpg"] });
  const settings = defaultSettings();
  const design = sectionCardDesign(blankSection({ id: "recent" }), settings);
  const preview = await previewCard(vault.app, vault.file("Book.md"), {
    settings, design: { ...design, design: "summary", summaryLines: 2 }, metaKey: "date", deks: async () => "An opening line.", now: NOW,
  });
  assert.equal(preview.reason, "");
  assert.equal(preview.dek, "An opening line.");
});
