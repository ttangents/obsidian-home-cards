import assert from "node:assert/strict";
import { test } from "vitest";
import { basesCardDesign } from "../src/compose/bases-options";
import { composePage } from "../src/compose/compose";
import { DekCache } from "../src/compose/dek-cache";
import { newCardSection, normalizeSettingsV4 } from "../src/settings/normalize";
import { fakeVault } from "./fake-vault";

test("a section can show summaries after migrating with the old opening sentence switch off", async () => {
  const vault = fakeVault([{ path: "Book.md", body: "The complete opening sentence." }]);
  const settings = normalizeSettingsV4({
    version: 3,
    showDeks: false,
    dedupe: false,
    sections: [{ id: "quiet" }, { id: "reading" }],
  });
  settings.sections[1].card.summaryLines = 2;
  const cache = new DekCache();
  let summaryRequests = 0;
  const composed = await composePage(vault.app, settings, {
    deks: (file) => { summaryRequests++; return cache.get(vault.app, file, settings); },
  });

  assert.equal(composed.sections[0].cards[0].dek, "");
  assert.equal(composed.sections[1].cards[0].dek, "The complete opening sentence.");
  assert.equal(summaryRequests, 1);
  assert.equal(vault.reads.get("Book.md"), 1);
});

test("new sections use the saved default design without changing migrated sections", () => {
  const migrated = normalizeSettingsV4({
    version: 3,
    dekLines: 5,
    imageProperties: "jacket, cover",
    sections: [{ id: "reading", image: "cover", fields: ["author"] }],
    pages: [{ id: "people", name: "People", sections: [{ id: "people-list", image: "none" }] }],
  });
  assert.deepEqual(migrated.cardDefaults, { design: "summary", summaryLines: 5 });
  const cover = structuredClone(migrated.sections[0].card);
  const people = structuredClone(migrated.pages[0].sections?.[0].card);

  migrated.cardDefaults = { design: "poster", summaryLines: 0 };
  const section = newCardSection(migrated);
  assert.equal(section.card?.design, "poster");
  assert.equal(section.card?.summaryLines, 0);
  assert.equal(section.card?.picture, "automatic");
  assert.ok(section.card);
  migrated.sections.push({ ...section, card: section.card, todayDateProperty: "due" });
  migrated.cardDefaults = { design: "row", summaryLines: 2 };
  const restarted = normalizeSettingsV4(JSON.parse(JSON.stringify(migrated)));

  assert.deepEqual(restarted.cardDefaults, migrated.cardDefaults);
  assert.equal(restarted.imageProperties, "jacket, cover");
  assert.deepEqual(restarted.sections[0].card, cover);
  assert.deepEqual(restarted.pages[0].sections?.[0].card, people);
  assert.deepEqual(restarted.sections[1].card, section.card);
  assert.equal(newCardSection(restarted).card?.design, "row");
});

test("a named Bases design uses the default summary length and the earlier options keep theirs", () => {
  const settings = normalizeSettingsV4({ version: 3, showDeks: false });
  assert.deepEqual(settings.cardDefaults, { design: "summary", summaryLines: 0 });
  settings.cardDefaults = { design: "poster", summaryLines: 2 };
  const option = (config: Record<string, unknown>) => ({
    get: (key: string) => config[key],
    getAsPropertyId: () => null,
  });
  const legacy = basesCardDesign(option({ image: "cover" }), settings);
  const named = basesCardDesign(option({ design: "summary" }), settings);
  assert.equal(legacy.design, "cover");
  assert.equal(legacy.summaryLines, 0);
  assert.equal(named.design, "summary");
  assert.equal(named.summaryLines, 2);
});
