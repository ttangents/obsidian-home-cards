import assert from "node:assert/strict";
import { test } from "vitest";
import { composePage } from "../src/compose/compose";
import { normalizeSettingsV4 } from "../src/settings/normalize";
import { fakeVault } from "./fake-vault";

test("old home, folder and named page settings migrate without losing identity or marks", () => {
  const marks = {
    pinned: ["Reading/Book.md"], snoozed: { "Projects/Agenda.md": "2027-01-02" }, quiet: ["Old.md"],
  };
  for (const version of [undefined, 1, 2, 3]) {
    const v4 = normalizeSettingsV4({
      ...(version === undefined ? {} : { version }),
      defaultView: "rows", imageProperties: "jacket, cover", marks,
      sections: [{ id: "read", image: "cover", kind: "tag", tag: "reading", fields: ["author"] }],
      ...(version === undefined || version === 1
        ? { folderPages: [{ path: "Projects/Active", sections: [{ id: "project", image: "thumbnail" }] }] }
        : { pages: [{ id: "active", name: "Active", scope: { kind: "folder", folder: "Projects/Active" },
            sections: [{ id: "project", image: "thumbnail" }] }] }),
    });

    assert.equal(v4.version, 4);
    assert.equal(v4.defaultView, "list");
    assert.equal(v4.imageProperties, "jacket, cover");
    assert.deepEqual(v4.marks, marks);
    assert.equal(v4.sections[0].id, "read");
    assert.equal(v4.sections[0].tag, "reading");
    assert.equal(v4.sections[0].card.design, "cover");
    assert.deepEqual(v4.sections[0].card.propertiesShown, ["author"]);
    assert.equal(v4.pages[0].scope.folder, "Projects/Active");
    assert.equal(v4.pages[0].sections?.[0].id, "project");
    assert.equal(v4.pages[0].sections?.[0].card.design, "summary");
    assert.equal(v4.pages[0].sections?.[0].card.picture, "automatic");
  }
});

test("Today, Shelf, Staggered columns and Web images survive an unrelated edit and reload", () => {
  const input = {
    version: 4,
    defaultView: "overview",
    imageProperties: "cover, image",
    webImages: true,
    sections: [{
      id: "today", kind: "today", todayDateProperty: "deadline",
      card: { design: "cover", layout: "shelf", summaryLines: 0 },
    }],
    pages: [{ id: "gallery", name: "Gallery", sections: [{
      id: "art", card: { design: "poster", layout: "staggered-columns", picture: "properties-only", withoutPicture: "none" },
    }] }],
  };
  const loaded = normalizeSettingsV4(input);
  loaded.greetingName = "Reader";
  const restarted = normalizeSettingsV4(JSON.parse(JSON.stringify(loaded)));

  assert.equal(restarted.webImages, true);
  assert.equal(restarted.imageProperties, "cover, image");
  assert.equal(restarted.sections[0].kind, "today");
  assert.equal(restarted.sections[0].todayDateProperty, "deadline");
  assert.equal(restarted.sections[0].card.layout, "shelf");
  assert.equal(restarted.sections[0].card.summaryLines, 0);
  assert.equal(restarted.pages[0].sections?.[0].card.layout, "staggered-columns");
  assert.equal(restarted.pages[0].sections?.[0].card.picture, "properties-only");
  assert.deepEqual(restarted, loaded);
  assert.equal(restarted.pages[0].sections?.[0].card.withoutPicture, "none", "Show no picture survives a reload");
  assert.equal(restarted.sections[0].card.withoutPicture, "stand-in", "a card saved without the choice keeps stand-ins");
});

test("fresh settings use Automatic pictures and carry the extra property without opting in to web requests", () => {
  const fresh = normalizeSettingsV4(null);
  assert.equal(fresh.defaultView, "overview");
  assert.equal(fresh.imageProperties, "cover, image, banner");
  assert.equal(fresh.webImages, false);
  assert.ok(fresh.sections.every((section) => section.card.picture === "automatic"));

  const legacy = normalizeSettingsV4({ version: 3, sections: [{ id: "quiet", image: "none" }], webImages: true });
  assert.equal(legacy.sections[0].card.picture, "none");
  assert.equal(legacy.webImages, false);
});


test("a stored Today section uses its saved source and date property", async () => {
  const now = new Date(2026, 11, 9);
  const path = "Recently opened.md";
  const vault = fakeVault([{ path, fm: { deadline: "2026-12-09" } }]);
  const settings = normalizeSettingsV4({ version: 4, dedupe: false, sections: [
    { id: "today", kind: "today", todayDateProperty: "deadline" },
    { id: "working", kind: "continue" },
  ] });
  const page = await composePage(vault.app, settings, {
    now,
    activity: { events: () => [{ path, at: now.getTime() - 60_000 }], visits: () => new Map() },
  });
  assert.deepEqual(page.sections[0].cards.map((card) => [card.file.path, card.reason]), [[path, "Due today"]]);
  assert.deepEqual(page.sections[1].cards.map((card) => card.file.path), [path]);
  assert.equal(settings.sections[0].kind, "today");
  assert.equal(settings.sections[0].todayDateProperty, "deadline");
});
