import assert from "node:assert/strict";
import { test } from "vitest";
import {
  migrateSectionCardDesign,
  migratePictureProperties,
  migratePageView,
  normalizeSectionCardDesign,
  normalizeSettings,
} from "../src/settings/normalize";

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
    pictureShape: "wide", withoutPicture: "stand-in", underTitle: "", propertiesShown: ["author", "due"], summaryLines: 5,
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
      pictureShape: "tall", withoutPicture: "none", underTitle: "writer", propertiesShown: ["due", "status"], summaryLines: 0,
    };
    assert.deepEqual(normalizeSectionCardDesign(JSON.parse(JSON.stringify(saved)), base), saved);
  }
});

test("unreadable preferences fall back without deleting valid fields or inheriting a blank's meaning", () => {
  const base = migrateSectionCardDesign({ image: "cover", fields: ["author"] }, { showDeks: true, dekLines: 3 });
  const normalized = normalizeSectionCardDesign({
    design: "poster", layout: "unknown", picture: "none", pictureFit: true, pictureShape: "square", withoutPicture: "blank",
    underTitle: "", propertiesShown: [" due ", "", "due", "author", "status", "year"], summaryLines: 20,
  }, base);
  assert.deepEqual(normalized, {
    design: "poster", layout: "grid", picture: "none", pictureFit: "crop", pictureShape: "square", withoutPicture: "stand-in",
    underTitle: "", propertiesShown: ["due", "author", "status"], summaryLines: 8,
  });
  assert.deepEqual(normalizeSectionCardDesign([], base), base);
  assert.deepEqual(normalizeSectionCardDesign({ propertiesShown: [] }, base).propertiesShown, []);
});
