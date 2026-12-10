import assert from "node:assert/strict";
import { test } from "vitest";
import { newCardSection, normalizeSettingsV4, selectSectionSource } from "../src/settings/normalize";
import { effectiveSectionLayout, sectionLayouts } from "../src/settings/schema";

test("each design offers its supported layouts and falls back to Grid when needed", () => {
  const choices = {
    summary: ["grid", "shelf"],
    cover: ["grid", "staggered-columns", "shelf"],
    poster: ["grid", "staggered-columns"],
    row: [],
  } as const;
  for (const design of ["summary", "cover", "poster", "row"] as const) {
    const allowed: readonly string[] = choices[design];
    assert.deepEqual(sectionLayouts(design).map(({ id }) => id), allowed);
    for (const layout of ["grid", "staggered-columns", "shelf"] as const) {
      assert.equal(effectiveSectionLayout({ design, layout }), allowed.includes(layout) ? layout : "grid");
    }
  }
});

test("a new Continue working section starts as a Summary shelf and survives a restart", () => {
  const settings = normalizeSettingsV4(undefined);
  settings.cardDefaults = { design: "poster", summaryLines: 2 };
  const section = newCardSection(settings);

  selectSectionSource(section, "continue", settings.cardDefaults);
  assert.equal(section.kind, "continue");
  assert.equal(section.card?.design, "summary");
  assert.equal(section.card?.layout, "shelf");
  assert.equal(section.card?.summaryLines, 2);
  assert.equal(section.image, "thumbnail");

  const restarted = normalizeSettingsV4(JSON.parse(JSON.stringify({ ...settings, sections: [section] })));
  assert.equal(restarted.sections[0].card?.layout, "shelf");
  assert.equal(restarted.sections[0].card?.design, "summary");
  assert.equal(restarted.version, 4);

  selectSectionSource(section, "recent-opened", settings.cardDefaults);
  assert.equal(section.card?.design, "poster");
  assert.equal(section.card?.layout, "grid");
});

test("changing the source of a saved section keeps its card preferences", () => {
  for (const layout of ["grid", "staggered-columns", "shelf"] as const) {
    const [section] = normalizeSettingsV4({
      version: 4,
      sections: [{
        id: "reading",
        kind: "recent-opened",
        card: { design: "cover", layout, underTitle: "author", propertiesShown: ["year"] },
      }],
    }).sections;
    assert.equal(section.kind, "recent-opened");
    assert.equal(section.card?.design, "cover");
    assert.equal(section.card?.layout, layout);
    assert.equal(section.card?.underTitle, "author");
    assert.deepEqual(section.card?.propertiesShown, ["year"]);

    const saved = structuredClone(section.card);
    selectSectionSource(section, "continue");
    assert.equal(section.kind, "continue");
    assert.deepEqual(section.card, saved);
  }
});
