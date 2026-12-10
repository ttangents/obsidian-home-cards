import assert from "node:assert/strict";
import { test } from "vitest";
import { composePage } from "../src/compose/compose";
import { planPage } from "../src/compose/plan";
import { normalizeSettingsV4 } from "../src/settings/normalize";
import { resolvePage } from "../src/settings/pages";
import { fakeVault } from "./fake-vault";

const NOW = new Date(2026, 11, 10, 14);
const beforeWork = new Date(2026, 11, 10, 9).getTime();
const old = new Date(2025, 10, 1).getTime();

test("Today explains the first matching reason and leaves subsequent sections free of repeats", async () => {
  const vault = fakeVault([
    { path: "Work/Overdue.md", fm: { deadline: "2026-12-08" }, mtime: old },
    { path: "Work/Due today.md", fm: { Deadline: new Date(2026, 11, 10, 23, 59) }, mtime: beforeWork },
    { path: "Work/Open yesterday.md", ctime: new Date(2026, 11, 9, 9).getTime(), mtime: beforeWork },
    { path: "Work/New today.md", ctime: beforeWork, mtime: beforeWork },
    { path: "Work/New yesterday.md", ctime: new Date(2026, 11, 9, 0).getTime(), mtime: beforeWork },
    { path: "Work/Old one.md", mtime: old },
    { path: "Work/Old two.md", mtime: old },
    { path: "Work/Quiet.md", mtime: old },
    { path: "Work/Snoozed.md", fm: { deadline: "2026-12-08" }, mtime: old },
    { path: "Work/Tomorrow.md", fm: { deadline: "2026-12-11" }, mtime: beforeWork },
    { path: "Work/Wrong property.md", fm: { due: "2026-12-08" }, mtime: beforeWork },
    { path: "Work/Invalid date.md", fm: { deadline: "2026-02-30" }, mtime: beforeWork },
    { path: "Work/Too old.md", ctime: new Date(2026, 11, 8, 23, 59).getTime(), mtime: beforeWork },
    { path: "Elsewhere.md", fm: { deadline: "2026-12-09" }, mtime: beforeWork },
  ]);
  const settings = normalizeSettingsV4({
    version: 4,
    dedupe: true,
    marks: { quiet: ["Work/Quiet.md"], snoozed: { "Work/Snoozed.md": "2026-12-12" } },
    sections: [
      { id: "today", kind: "today", todayDateProperty: "deadline", filterFolders: "Work", count: 8 },
      { id: "more", kind: "recent-modified", count: 12 },
    ],
  });
  const options = {
    now: NOW,
    activity: {
      events: () => ["Work/Overdue.md", "Work/Open yesterday.md"].map((path, index) => ({
        path, at: NOW.getTime() - (index + 1) * 60_000,
      })),
      visits: () => new Map(),
    },
  };
  const page = await composePage(vault.app, settings, options);
  const today = page.sections[0].cards;
  assert.deepEqual(today.slice(0, 5).map((card) => [card.title, card.reason]), [
    ["Overdue", "Overdue"],
    ["Due today", "Due today"],
    ["Open yesterday", "Continue working"],
    ["New today", "Created today"],
    ["New yesterday", "Created yesterday"],
  ]);
  assert.equal(today.length, 6);
  assert.match(today[5].title, /^Old (one|two)$/);
  assert.equal(today[5].reason, "Rediscover");
  assert.deepEqual(page.sections[0].more, []);
  assert.equal(new Set(today.map((card) => card.file.path)).size, today.length);
  assert.ok(page.sections[1].cards.some((card) => card.title === "Tomorrow"));
  assert.ok(page.sections[1].cards.some((card) => card.title === "Quiet"));
  for (const card of page.sections[1].cards) {
    assert.ok(!today.some((earlier) => earlier.file.path === card.file.path));
  }
  const refreshed = await composePage(vault.app, settings, options);
  assert.equal(refreshed.sections[0].cards[5].file.path, today[5].file.path);
  assert.equal(vault.reads.size, 0);
});

test("Today uses local calendar days and the default due property", async () => {
  const midnight = new Date(2026, 11, 11);
  const vault = fakeVault([
    { path: "Newly due.md", fm: { due: "2026-12-11" }, mtime: beforeWork },
    { path: "Old capture.md", ctime: new Date(2026, 11, 9, 23, 59).getTime(), mtime: beforeWork },
  ]);
  const settings = normalizeSettingsV4({ version: 4, sections: [{ id: "today", kind: "today" }] });
  const earlier = await composePage(vault.app, settings, { now: NOW });
  assert.deepEqual(earlier.sections[0].cards.map(({ title, reason }) => [title, reason]),
    [["Old capture", "Created yesterday"]]);
  const later = await composePage(vault.app, settings, { now: midnight });
  assert.deepEqual(later.sections[0].cards.map(({ title, reason }) => [title, reason]),
    [["Newly due", "Due today"]]);
});

test("an empty vault shows one line for the Home page", async () => {
  const vault = fakeVault([]);
  const settings = normalizeSettingsV4({ version: 4, sections: [{ id: "today", kind: "today" }] });
  const page = resolvePage(settings, {});
  assert.ok(page);
  const composed = await composePage(vault.app, settings, { now: NOW });
  assert.deepEqual(planPage(page, composed, {
    now: NOW, noteExists: () => false, folderExists: () => false, relate: null, relateStatus: "absent",
  }), { kind: "empty", text: "Cards appear here as you write notes." });
});
