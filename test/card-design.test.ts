import assert from "node:assert/strict";
import { test } from "vitest";
import {
  migrateSectionCardDesign,
  migratePictureProperties,
  migratePageView,
  normalizeSectionCardDesign,
  normalizeSettings,
  normalizeSettingsV4,
} from "../src/settings/normalize";
import { defaultPicturesCard, POSTER_CAPTIONS } from "../src/settings/schema";

test("legacy card designs preserve a cover, a thumbnail, and a text card with their details", () => {
  const legacy = normalizeSettings({
    version: 3,
    showDeks: true,
    dekLines: 5,
    sections: [
      { id: "read", image: "cover", fields: ["author", "due"] },
      { id: "people", image: "thumbnail" },
      { id: "work", image: "none", fields: ["status"] },
    ],
  });

  const [reading, people, work] = legacy.sections.map((section) => migrateSectionCardDesign(section, legacy));
  assert.deepEqual(reading, {
    design: "cover", layout: "grid", picture: "automatic", pictureFit: "crop",
    pictureShape: "wide", withoutPicture: "stand-in", posterCaption: "frosted", underTitle: "", propertiesShown: ["author", "due"], summaryLines: 5,
  }, "settings from before the choice keep their stand-ins");
  assert.equal(people.design, "summary");
  assert.equal(people.picture, "automatic");
  assert.equal(work.design, "summary");
  assert.equal(work.picture, "none");
  assert.deepEqual(work.propertiesShown, ["status"]);

  legacy.sections[0].fields.push("year");
  assert.deepEqual(reading.propertiesShown, ["author", "due"]);
});

test("turning off old summaries carries through on a named page with its own sections", () => {
  const legacy = normalizeSettings({
    version: 2, showDeks: false, dekLines: 7,
    pages: [{ id: "library", name: "Library", sections: [{ id: "books", image: "cover" }] }],
  });
  const [books] = legacy.pages[0].sections!;
  assert.equal(migrateSectionCardDesign(books, legacy).summaryLines, 0);
});

test("legacy Rows becomes List, and only the old default picture property order gains banner", () => {
  assert.equal(migratePageView("rows"), "list");
  assert.equal(migratePageView("grid"), "overview");
  assert.equal(migratePictureProperties("cover, image"), "cover, image, banner");
  assert.equal(migratePictureProperties("cover,image"), "cover, image, banner");
  assert.equal(migratePictureProperties("image, cover"), "image, cover");
  assert.equal(migratePictureProperties(" jacket, image "), " jacket, image ");
  assert.equal(migratePictureProperties(""), "");
});

test("valid layout and picture choices survive a version 4 round trip", () => {
  const base = migrateSectionCardDesign({ image: "cover", fields: [] }, { showDeks: true, dekLines: 3 });
  for (const layout of ["shelf", "staggered-columns"] as const) {
    const saved = {
      design: "cover", layout, picture: "properties-only", pictureFit: "whole",
      pictureShape: "tall", withoutPicture: "none", posterCaption: "fade", underTitle: "writer", propertiesShown: ["due", "status"], summaryLines: 0,
    };
    assert.deepEqual(normalizeSectionCardDesign(JSON.parse(JSON.stringify(saved)), base), saved);
  }
});

test("unreadable preferences fall back without deleting valid fields or inheriting a blank's meaning", () => {
  const base = migrateSectionCardDesign({ image: "cover", fields: ["author"] }, { showDeks: true, dekLines: 3 });
  const normalized = normalizeSectionCardDesign({
    design: "poster", layout: "unknown", picture: "none", pictureFit: true, pictureShape: "square", withoutPicture: "blank", posterCaption: "glass",
    underTitle: "", propertiesShown: [" due ", "", "due", "author", "status", "year"], summaryLines: 20,
  }, base);
  assert.deepEqual(normalized, {
    design: "poster", layout: "grid", picture: "none", pictureFit: "crop", pictureShape: "square", withoutPicture: "stand-in", posterCaption: "frosted",
    underTitle: "", propertiesShown: ["due", "author", "status"], summaryLines: 8,
  });
  assert.deepEqual(normalizeSectionCardDesign([], base), base);
  assert.deepEqual(normalizeSectionCardDesign({ propertiesShown: [] }, base).propertiesShown, []);
});

test("a Poster's caption style is Frosted unless Dark fade was chosen, and an unknown one keeps the fallback", () => {
  const base = migrateSectionCardDesign({ image: "cover", fields: [] }, { showDeks: false, dekLines: 3 });
  assert.equal(base.posterCaption, "frosted");
  assert.equal(defaultPicturesCard().posterCaption, "frosted");
  for (const { id } of POSTER_CAPTIONS) assert.equal(normalizeSectionCardDesign({ posterCaption: id }, base).posterCaption, id);
  for (const stored of [undefined, null, "", "Fade", 1, ["fade"], { id: "fade" }]) {
    assert.equal(normalizeSectionCardDesign({ design: "poster", posterCaption: stored }, base).posterCaption, "frosted");
    assert.equal(normalizeSectionCardDesign({ posterCaption: stored }, { ...base, posterCaption: "fade" }).posterCaption, "fade");
  }
});

test("a caption style survives a restart in a section and in the Pictures look, and settings saved before it read as Frosted", () => {
  const fresh = normalizeSettingsV4(undefined);
  fresh.sections[0].card = { ...fresh.sections[0].card, design: "poster", posterCaption: "fade" };
  fresh.picturesCard = { ...fresh.picturesCard, posterCaption: "fade" };
  const stored = JSON.parse(JSON.stringify(fresh)) as typeof fresh;
  const restarted = normalizeSettingsV4(stored);
  assert.equal(restarted.sections[0].card.posterCaption, "fade");
  assert.equal(restarted.picturesCard.posterCaption, "fade");

  const older = JSON.parse(JSON.stringify(fresh)) as { sections: { card: Record<string, unknown> }[]; picturesCard: Record<string, unknown> };
  delete older.sections[0].card.posterCaption;
  delete older.picturesCard.posterCaption;
  const upgraded = normalizeSettingsV4(older);
  assert.deepEqual(upgraded.sections[0].card, { ...restarted.sections[0].card, posterCaption: "frosted" });
  assert.deepEqual(upgraded.picturesCard, { ...restarted.picturesCard, posterCaption: "frosted" });
});
