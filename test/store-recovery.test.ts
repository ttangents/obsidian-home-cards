import assert from "node:assert/strict";
import { test } from "vitest";
import { normalizeSettingsV4 } from "../src/settings/normalize";
import { describeRecovery, SettingsRecovery } from "../src/settings/recovery";
import type { HomeCardsSettings } from "../src/settings/schema";
import { SettingsStore, type Debounced } from "../src/settings/store";

function harness(initial: unknown, enableRecovery = true, tidy?: (settings: HomeCardsSettings) => void) {
  let saved: unknown = initial;
  let privateCopy: unknown = null;
  let failPrivate = false;
  let failDisk = false;
  let pauseDisk: (() => Promise<void>) | undefined;
  let onPrivateSave: (() => void) | undefined;
  let onDiskFailure: (() => void) | undefined;
  let saves = 0;
  let prompts = 0;
  let scheduled: (() => void) | undefined;
  let finished: (() => void) | undefined;
  const restart = () => new SettingsStore({
    storage: {
      load: () => Promise.resolve(structuredClone(saved)),
      save: async (value) => {
        if (failDisk) {
          onDiskFailure?.();
          throw new Error("Save interrupted");
        }
        const pause = pauseDisk;
        pauseDisk = undefined;
        if (pause) await pause();
        saved = structuredClone(value);
        saves++;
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
    tidy,
    onRecovery: (review) => { if (review) prompts++; },
    debounce: (run) => Object.assign(() => { scheduled = run; }, {
      cancel: () => { if (scheduled === run) scheduled = undefined; },
    }) satisfies Debounced,
    afterWrite: () => {
      const notify = finished;
      finished = undefined;
      notify?.();
    },
  });
  return {
    restart,
    async runScheduledWrite() {
      const run = scheduled;
      assert.ok(run, "A retry should be scheduled without another edit");
      const done = new Promise<void>((resolve) => { finished = resolve; });
      run();
      await done;
    },
    get saved() { return saved; }, get saves() { return saves; }, get prompts() { return prompts; },
    deliver: (value: unknown) => { saved = value; },
    interceptPrivateSave: (callback: () => void) => { onPrivateSave = callback; },
    privateFull: () => { failPrivate = true; },
    pauseNextSave: () => {
      let start!: () => void;
      let resume!: () => void;
      const started = new Promise<void>((resolve) => { start = resolve; });
      const paused = new Promise<void>((resolve) => { resume = resolve; });
      pauseDisk = async () => { start(); await paused; };
      return { started, resume };
    },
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


test("a failed version 4 save keeps its edits after two restarts and retries over the same file", async () => {
  const h = harness(current);
  const first = h.restart();
  await first.load();
  first.settings.greetingName = "Staged edit";
  h.interruptDisk(true);
  await first.commit();
  assert.deepEqual(h.saved, current);
  const restarted = h.restart();
  await restarted.load();
  assert.equal(restarted.settings.greetingName, "Staged edit");
  const reopened = h.restart();
  await reopened.load();
  assert.equal(reopened.settings.greetingName, "Staged edit");
  h.interruptDisk(false);
  await h.runScheduledWrite();
  assert.deepEqual(h.saved, { ...current, greetingName: "Staged edit" });
});

test("the scheduled retry keeps a version 4 file that arrives after restart", async () => {
  const h = harness(current);
  const first = h.restart();
  await first.load();
  first.settings.greetingName = "Staged edit";
  h.interruptDisk(true);
  await first.commit();

  const restarted = h.restart();
  await restarted.load();
  const arrival = { ...current, greetingName: "Other device" };
  h.deliver(arrival);
  h.interruptDisk(false);
  await h.runScheduledWrite();

  assert.equal(h.saves, 0);
  assert.deepEqual(h.saved, arrival);
  assert.equal(restarted.recoveryReview?.settings.greetingName, "Staged edit");
  assert.deepEqual(restarted.recoveryReview?.incoming, arrival);
});

test("an ordinary truncated save keeps both copies available after restart", async () => {
  const h = harness(current);
  const first = h.restart();
  await first.load();
  first.settings.greetingName = "Staged edit";
  h.interruptDisk(true, () => h.deliver(false));
  await first.commit();
  const restarted = h.restart();
  await restarted.load();
  assert.equal(restarted.recoveryReview?.restoreFirst, true);
  assert.equal(restarted.recoveryReview?.settings.greetingName, "Staged edit");
  assert.deepEqual(restarted.recoveryReview?.incoming, current);
  assert.equal(h.saved, false);
});

test("a version 4 delivery during staging leaves both the arrival and the unsaved edit recoverable", async () => {
  const h = harness(current);
  const first = h.restart();
  await first.load();
  first.settings.greetingName = "Here";
  const arrival = { ...current, greetingName: "From another device" };
  h.interceptPrivateSave(() => { h.deliver(arrival); });
  await first.commit();
  assert.equal(h.saves, 0);
  assert.deepEqual(h.saved, arrival);
  const reopened = h.restart();
  await reopened.load();
  assert.equal(reopened.recoveryReview?.settings.greetingName, "Here");
  assert.deepEqual(reopened.recoveryReview?.incoming, arrival);
});

test("a reload during the debounce preserves an edit made while reviewing settings", async () => {
  const h = harness(current);
  const store = h.restart();
  await store.load();
  h.deliver(older);
  await store.reload();
  store.settings.greetingName = "Edited before reload";
  store.touch();
  const editedArrival = { ...older, greetingName: "New delivery" };
  h.deliver(editedArrival);
  await store.reload();
  assert.equal(store.settings.greetingName, "Edited before reload");
  const reopened = h.restart();
  await reopened.load();
  assert.equal(reopened.recoveryReview?.settings.greetingName, "Edited before reload");
  assert.deepEqual(reopened.recoveryReview?.incoming, editedArrival);
  assert.equal(h.saves, 0);
});

test("a snooze expiring during review does not invalidate the first choice", async () => {
  const expired = { ...current, marks: { ...current.marks, snoozed: { "Expired.md": "2000-01-01" } } };
  let ended = false;
  const h = harness(expired, true, (settings) => { if (ended) delete settings.marks.snoozed["Expired.md"]; });
  await h.restart().load();
  h.deliver(older);
  const restarted = h.restart();
  await restarted.load();
  assert.ok(restarted.recoveryReview);
  assert.equal(restarted.settings.marks.snoozed["Expired.md"], "2000-01-01");
  ended = true;
  assert.equal(await restarted.resolveRecovery(restarted.recoveryReview, "device"), true);
  assert.deepEqual(h.saved, current);
});

for (const choice of ["device", "incoming"] as const) {
  test(`an edit during the recovery write survives when keeping the ${choice} copy`, async () => {
    const h = harness(current);
    const store = h.restart();
    await store.load();
    h.deliver(older);
    await store.reload();
    assert.ok(store.recoveryReview);
    const write = h.pauseNextSave();
    const resolution = store.resolveRecovery(store.recoveryReview, choice);
    await write.started;
    store.settings.marks.pinned = ["Renamed during recovery.md"];
    const edit = store.commit();
    write.resume();
    assert.equal(await resolution, choice === "device");
    await edit;
    if (choice === "device") {
      assert.deepEqual(h.saved, { ...current, marks: { ...current.marks, pinned: ["Renamed during recovery.md"] } });
    } else {
      assert.deepEqual(h.saved, normalizeSettingsV4(older));
      const reopened = h.restart();
      await reopened.load();
      assert.deepEqual(reopened.recoveryReview?.settings.marks.pinned, ["Renamed during recovery.md"]);
      assert.deepEqual(reopened.recoveryReview?.incoming, normalizeSettingsV4(older));
    }
  });
}
