import assert from "node:assert/strict";
import { test } from "vitest";
import { SettingsRecovery } from "../src/settings/recovery";
import { normalizeSettingsV4 } from "../src/settings/normalize";

function device() {
  let record: unknown = null;
  let full = false;
  const open = () => new SettingsRecovery({
    loadLocalStorage: () => record,
    saveLocalStorage: (_key, value) => {
      if (full) throw new Error("Storage quota reached");
      record = JSON.parse(JSON.stringify(value)) as unknown;
    },
  });
  return { open, fill: () => { full = true; }, damage: () => { record = { settings: { version: 4 } }; } };
}

test("restart after staging an unfinished migration retries only while the old file is identical", () => {
  const local = device();
  const original = { version: 3, marks: { pinned: ["First.md"] } };
  const migrated = normalizeSettingsV4(original);
  migrated.sections[0].card.design = "poster";

  assert.deepEqual(local.open().prepareSave(original, migrated), { state: "ready", settings: migrated });
  assert.deepEqual(local.open().read(original), { state: "ready", settings: migrated, pending: true });

  const returned = { version: 3, marks: { pinned: ["Offline.md", "First.md"] } };
  const recovery = local.open().prepareSave(returned, migrated);
  assert.equal(recovery.state, "review");
  if (recovery.state !== "review") throw new Error("Expected both settings copies");
  assert.equal(recovery.settings.sections[0].card.design, "poster");
  assert.deepEqual(recovery.incoming, returned);
  assert.deepEqual(local.open().read(returned), recovery);
});

test("reading back version 4 closes the migration window even if the previous file later returns verbatim", () => {
  const local = device();
  const original = { version: 3, greetingName: "Reader" };
  const migrated = normalizeSettingsV4(original);
  assert.equal(local.open().prepareSave(original, migrated).state, "ready");

  assert.equal(local.open().read(migrated).state, "ready");
  const recovery = local.open().read(original);
  assert.equal(recovery.state, "review");
  if (recovery.state !== "review") throw new Error("Expected a review after the first version 4 save");
  assert.deepEqual(recovery.settings, migrated);
  assert.deepEqual(recovery.incoming, original);
  assert.equal(local.open().prepareSave({ version: 5 }, migrated).state, "newer");
});

test("an old file on a device with no version 4 copy can be read as a regular migration", () => {
  const original = { version: 2, marks: { pinned: ["Offline.md"] } };
  const local = device();
  assert.deepEqual(local.open().read(original), { state: "ready", settings: normalizeSettingsV4(original) });
});

test("a full or corrupt recovery store closes the save path while leaving the old data available", () => {
  const original = { version: 3, marks: { pinned: ["Keep.md"] } };
  const normalized = normalizeSettingsV4(original);
  const local = device();
  local.fill();
  assert.deepEqual(local.open().prepareSave(original, normalized), { state: "local-unavailable", settings: normalized });

  const damaged = device();
  damaged.damage();
  assert.deepEqual(damaged.open().read(original), { state: "local-unavailable", settings: normalized });
  assert.equal(damaged.open().prepareSave(original, normalized).state, "local-unavailable");
  assert.deepEqual(original.marks.pinned, ["Keep.md"]);
});

test("a malformed synced file blocks a save and keeps the last readable version 4 settings", () => {
  const local = device();
  const settings = normalizeSettingsV4({ version: 3, greetingName: "Reader" });
  assert.equal(local.open().read(settings).state, "ready");
  const malformed = { version: "4" };
  assert.deepEqual(local.open().read(malformed), { state: "unreadable", settings });
  assert.equal(local.open().prepareSave(malformed, settings).state, "unreadable");
});

test("a staged copy from an earlier build can still export its truncated source file", () => {
  const previous = { version: 3, marks: { pinned: ["Draft.md"] } };
  const settings = normalizeSettingsV4(previous);
  const recovery = new SettingsRecovery({
    loadLocalStorage: () => ({ settings, migrationFrom: JSON.stringify(previous) }),
    saveLocalStorage: () => assert.fail("Reading a damaged file must preserve the stored copy"),
  });
  assert.deepEqual(recovery.read(false), { state: "review", settings, incoming: previous, restoreFirst: true });
});
