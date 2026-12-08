import assert from "node:assert/strict";
import { test } from "vitest";
import { normalizeSettingsV4 } from "../src/settings/normalize";
import { describeRecovery, SettingsRecovery } from "../src/settings/recovery";
import { SettingsStore, type Debounced } from "../src/settings/store";

function harness(initial: unknown, enableRecovery = true) {
  let saved: unknown = initial;
  let privateCopy: unknown = null;
  let failPrivate = false;
  let failDisk = false;
  let onPrivateSave: (() => void) | undefined;
  let onDiskFailure: (() => void) | undefined;
  let saves = 0;
  let prompts = 0;
  const restart = () => new SettingsStore({
    storage: {
      load: () => Promise.resolve(structuredClone(saved)),
      save: (value) => {
        if (failDisk) {
          onDiskFailure?.();
          return Promise.reject(new Error("Save interrupted"));
        }
        saved = structuredClone(value);
        saves++;
        return Promise.resolve();
      },
    },
    recovery: enableRecovery ? new SettingsRecovery({
      loadLocalStorage: () => structuredClone(privateCopy),
      saveLocalStorage: (_key, value) => {
        if (failPrivate) throw new Error("Storage quota reached");
        privateCopy = structuredClone(value);
        onPrivateSave?.();
      },
    }) : undefined,
    onRecovery: (review) => { if (review) prompts++; },
    debounce: () => Object.assign(() => undefined, { cancel: () => undefined }) satisfies Debounced,
  });
  return {
    restart, get saved() { return saved; }, get saves() { return saves; }, get prompts() { return prompts; },
    deliver: (value: unknown) => { saved = value; },
    interceptPrivateSave: (callback: () => void) => { onPrivateSave = callback; },
    privateFull: () => { failPrivate = true; },
    interruptDisk: (fail: boolean, callback?: () => void) => {
      failDisk = fail;
      onDiskFailure = callback;
    },
  };
}

const older = { version: 3, marks: { pinned: ["Offline.md"] }, pages: [{ id: "offline", name: "Offline page" }] };
const current = normalizeSettingsV4({ version: 3, marks: { pinned: ["Current.md"] } });
current.sections[0].card.design = "poster";

test("an offline device's older file stays intact while the updated device restarts and reviews it", async () => {
  const h = harness(current);
  const open = h.restart();
  await open.load();
  h.deliver(older);

  const restarted = h.restart();
  await restarted.load();
  const review = restarted.recoveryReview;
  assert.ok(review);
  assert.equal(review.settings.sections[0].card.design, "poster");
  assert.deepEqual(restarted.settings.marks.pinned, ["Current.md"]);
  assert.deepEqual(review.incoming, older);
  await restarted.commit();
  await restarted.reload();
  assert.equal(h.saves, 0);
  assert.equal(h.prompts, 1);
  assert.deepEqual(h.saved, older);

  assert.equal(await restarted.resolveRecovery(review, "device"), true);
  assert.equal(h.saves, 1);
  assert.deepEqual(h.saved, current);
  assert.equal(restarted.recoveryReview, null);
});

test("keeping incoming settings takes the incoming pins and pages through migration", async () => {
  const h = harness(current);
  const store = h.restart();
  await store.load();
  h.deliver(older);
  await store.reload();
  const review = store.recoveryReview;
  assert.ok(review);

  assert.equal(await store.resolveRecovery(review, "incoming"), true);
  assert.deepEqual(h.saved, normalizeSettingsV4(older));
  assert.equal(store.settings.pages[0].name, "Offline page");
  assert.equal(store.recoveryReview, null);
});

test("a stale review cannot replace a different incoming file", async () => {
  const h = harness(current);
  const store = h.restart();
  await store.load();
  h.deliver(older);
  await store.reload();
  const review = store.recoveryReview;
  assert.ok(review);
  const changed = { ...older, greetingName: "New arrival" };
  h.deliver(changed);

  assert.equal(await store.resolveRecovery(review, "device"), false);
  assert.deepEqual(h.saved, changed);
  assert.deepEqual(store.recoveryReview?.incoming, changed);
  assert.equal(h.saves, 0);
});

test("an arriving version 4 file wins over a migration paused after its private copy was staged", async () => {
  const h = harness(older);
  const store = h.restart();
  await store.load();
  h.interceptPrivateSave(() => { h.deliver(current); });
  await store.commit();

  assert.deepEqual(h.saved, current);
  assert.equal(h.saves, 0);
});

test("blocked storage leaves the old file untouched and a failed first save can retry on restart", async () => {
  const full = harness(older);
  const store = full.restart();
  await store.load();
  full.privateFull();
  await store.commit();
  assert.deepEqual(full.saved, older);
  assert.equal(full.saves, 0);

  const interrupted = harness(older);
  const first = interrupted.restart();
  await first.load();
  first.settings.greetingName = "Recover me";
  interrupted.interruptDisk(true);
  await first.commit();
  assert.equal(interrupted.saves, 0);
  const restarted = interrupted.restart();
  await restarted.load();
  assert.equal(restarted.settings.greetingName, "Recover me");
  interrupted.interruptDisk(false);
  await restarted.commit();
  assert.equal(interrupted.saves, 1);
  assert.equal(restarted.settings.version, 4);
});

test("a truncated first migration keeps the original settings and the staged edits available after restart", async () => {
  const h = harness(older);
  const store = h.restart();
  await store.load();
  store.settings.greetingName = "An unsynced edit";
  const damaged = { version: "partially written" };
  h.interruptDisk(true, () => h.deliver(damaged));
  await store.commit();

  const reopened = h.restart();
  await reopened.load();
  const review = reopened.recoveryReview;
  assert.ok(review?.restoreFirst);
  assert.deepEqual(review.incoming, older);
  assert.equal(reopened.settings.greetingName, "An unsynced edit");
  h.interruptDisk(false);
  assert.equal(await reopened.resolveRecovery(review, "device"), false);
  assert.equal(h.saves, 0);
  assert.deepEqual(h.saved, damaged);

  h.deliver(older);
  await reopened.reload();
  assert.equal(reopened.recoveryReview, null);
  assert.equal(reopened.settings.greetingName, "An unsynced edit");
  await reopened.commit();
  assert.equal(h.saves, 1);
  assert.deepEqual(h.saved, { ...normalizeSettingsV4(older), greetingName: "An unsynced edit" });
});

test("an older device's offline save remains visible in the updated device's comparison", async () => {
  const offline = harness({ version: 3 }, false);
  const oldStore = offline.restart();
  await oldStore.load();
  oldStore.settings.marks.pinned = ["From phone.md"];
  oldStore.settings.pages = normalizeSettingsV4(older).pages;
  await oldStore.commit();

  const updated = harness(current);
  const newStore = updated.restart();
  await newStore.load();
  updated.deliver(offline.saved);
  await newStore.reload();
  const review = newStore.recoveryReview;
  assert.ok(review);
  const changes = describeRecovery(review);
  assert.ok(changes.find((group) => group.label === "Pinned notes")?.lines.includes("Only in incoming settings: From phone.md"));
  assert.ok(changes.find((group) => group.label === "Pages")?.lines.includes("Only in incoming settings: Offline page"));
  assert.equal(updated.saves, 0);
});

test("a failed recovery write keeps both reviewed copies through a restart", async () => {
  const h = harness(current);
  const store = h.restart();
  await store.load();
  h.deliver(older);
  await store.reload();
  const review = store.recoveryReview;
  assert.ok(review);
  h.interruptDisk(true, () => h.deliver({ version: "partially written" }));
  assert.equal(await store.resolveRecovery(review, "incoming"), false);
  assert.equal(h.saves, 0);

  const restarted = h.restart();
  await restarted.load();
  assert.deepEqual(restarted.recoveryReview?.settings, current);
  assert.deepEqual(restarted.recoveryReview?.incoming, older);
});

test("edits during review stay private and cannot be saved under a stale choice", async () => {
  const h = harness(current);
  const store = h.restart();
  await store.load();
  h.deliver(older);
  await store.reload();
  const first = store.recoveryReview;
  assert.ok(first);
  store.settings.greetingName = "Edited during review";
  await store.commit();
  assert.equal(h.saves, 0);
  assert.equal(await store.resolveRecovery(first, "device"), false);

  const restarted = h.restart();
  await restarted.load();
  const revised = restarted.recoveryReview;
  assert.ok(revised);
  assert.equal(revised.settings.greetingName, "Edited during review");
  assert.equal(await restarted.resolveRecovery(revised, "device"), true);
});
