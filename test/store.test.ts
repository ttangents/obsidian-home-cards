/**
 * The settings store: when edits are written and when settings that sync
 * brings from another device replace the ones in memory.
 */

import assert from "node:assert/strict";
import { setImmediate as settled } from "node:timers/promises";
import { test } from "vitest";
import { pruneSnoozes } from "../src/compose/marks";
import { SettingsStore, UNREAD_SETTINGS_NOTICE, type Debounced } from "../src/settings/store";
import type { HomeCardsSettings } from "../src/settings/schema";

/** data.json on a fake disk, a timer the test fires by hand, and a record of saves. */
function harness(initial: unknown) {
  const disk = { data: initial };
  const saves: HomeCardsSettings[] = [];
  const errors: { message: string; detail: unknown }[] = [];
  const notices: string[] = [];
  let scheduled: (() => void) | null = null;
  const reloads: number[] = [];
  const store = new SettingsStore({
    storage: {
      load: () => Promise.resolve(structuredClone(disk.data)),
      save: (settings) => {
        saves.push(structuredClone(settings));
        disk.data = structuredClone(settings);
        return Promise.resolve();
      },
    },
    debounce: (run) => {
      const call = (() => {
        scheduled = run;
      }) as Debounced;
      call.cancel = () => {
        scheduled = null;
      };
      return call;
    },
    tidy: (settings) => void pruneSnoozes(settings.marks, new Date(2026, 9, 26)),
    afterReload: () => reloads.push(reloads.length),
    onError: (message, detail) => errors.push({ message, detail }),
    onUnsaved: (notice) => notices.push(notice),
  });
  return {
    store,
    disk,
    saves,
    errors,
    notices,
    reloads,
    fire: () => {
      const run = scheduled;
      scheduled = null;
      run?.();
    },
  };
}

const ENDED = { marks: { pinned: [], quiet: [], snoozed: { "Old.md": "2026-01-01" } } };

test("an ended snooze is dropped in memory without counting as an edit", async () => {
  const h = harness(ENDED);
  assert.equal(await h.store.load(), true);
  assert.deepEqual(h.store.settings.marks.snoozed, {});
  assert.equal(h.store.pending, false);
  assert.equal(h.saves.length, 0);
});

test("an ended snooze does not hold back settings that arrive by sync", async () => {
  const h = harness(ENDED);
  await h.store.load();
  // Another device adds a page and a pin.
  h.disk.data = {
    ...ENDED,
    pages: [{ id: "page-a", name: "Reading", scope: { kind: "tag", tag: "reading" } }],
    marks: { ...ENDED.marks, pinned: ["Pinned.md"] },
  };
  assert.equal(await h.store.reload(), true);
  assert.deepEqual(h.store.settings.pages.map((p) => p.name), ["Reading"]);
  assert.deepEqual(h.store.settings.marks.pinned, ["Pinned.md"]);
  assert.equal(h.reloads.length, 1);
  // Quitting writes nothing, so the other device's settings stay on disk.
  assert.equal(await h.store.write(), false);
  assert.equal(h.saves.length, 0);
});

test("an edit pending here wins over settings that arrive by sync", async () => {
  const h = harness({});
  await h.store.load();
  h.store.settings.greetingName = "Sam";
  h.store.touch();
  h.disk.data = { greetingName: "Other device" };
  assert.equal(await h.store.reload(), false);
  assert.equal(h.store.settings.greetingName, "Sam");
  h.fire();
  await settled();
  assert.equal(h.saves[h.saves.length - 1]?.greetingName, "Sam");
  assert.equal(h.store.pending, false);
});

test("the next real save carries the housekeeping", async () => {
  const h = harness(ENDED);
  await h.store.load();
  h.store.settings.dedupe = false;
  await h.store.commit();
  assert.equal(h.saves.length, 1);
  assert.deepEqual(h.saves[0].marks.snoozed, {});
});

test("a failed save keeps the edit pending for the next attempt", async () => {
  let fail = true;
  const errors: string[] = [];
  const store = new SettingsStore({
    storage: {
      load: () => Promise.resolve({}),
      save: () => (fail ? Promise.reject(new Error("disk full")) : Promise.resolve()),
    },
    debounce: () => Object.assign(() => undefined, { cancel: () => undefined }),
    onError: (message) => errors.push(message),
  });
  await store.load();
  await store.commit();
  assert.equal(store.pending, true);
  assert.equal(errors.length, 1);
  fail = false;
  assert.equal(await store.write(), true);
  assert.equal(store.pending, false);
});

test("a new install has no stored settings", async () => {
  const h = harness(null);
  assert.equal(await h.store.load(), false);
});

test("a reload waits while an editor holds the settings, then replaces them", async () => {
  const h = harness({ pages: [{ id: "page-a", name: "Reading", scope: { kind: "all" } }] });
  await h.store.load();
  const page = h.store.settings.pages[0];
  const release = h.store.hold();
  const inner = h.store.hold();
  h.disk.data = { pages: [{ id: "page-b", name: "Work", scope: { kind: "all" } }] };
  assert.equal(await h.store.reload(), false);
  assert.equal(h.store.settings.pages[0], page, "the editor's record is still in the settings");
  inner();
  inner();
  assert.equal(h.reloads.length, 0, "another editor is still open");
  release();
  await settled();
  assert.deepEqual(h.store.settings.pages.map((p) => p.name), ["Work"]);
  assert.equal(h.reloads.length, 1);
});

test("an editor that closes with an edit pending keeps its edit over a waiting reload", async () => {
  const h = harness({});
  await h.store.load();
  const release = h.store.hold();
  h.disk.data = { greetingName: "Other device" };
  await h.store.reload();
  h.store.settings.greetingName = "Sam";
  h.store.touch();
  release();
  await settled();
  assert.equal(h.store.settings.greetingName, "Sam");
  assert.equal(h.reloads.length, 0);
  h.fire();
  await settled();
  assert.equal(h.saves[h.saves.length - 1]?.greetingName, "Sam");
});

test("settings from a newer Home Cards load read-only and are never written", async () => {
  const { SETTINGS_VERSION } = await import("../src/settings/schema");
  const newer = { version: SETTINGS_VERSION + 1, greetingName: "Sam", futureKey: { kept: true } };
  const told: string[] = [];
  const disk = { data: newer as unknown };
  const saves: unknown[] = [];
  const store = new SettingsStore({
    storage: {
      load: () => Promise.resolve(structuredClone(disk.data)),
      save: (settings) => {
        saves.push(settings);
        return Promise.resolve();
      },
    },
    debounce: () => Object.assign(() => undefined, { cancel: () => undefined }),
    onNewer: () => told.push("newer"),
  });
  await store.load();
  assert.equal(store.readOnly, true);
  assert.equal(store.settings.greetingName, "Sam");
  assert.deepEqual(told, ["newer"]);

  store.settings.greetingName = "Changed here";
  await store.commit();
  assert.equal(await store.write(), false);
  assert.equal(saves.length, 0, "the newer build's settings stay on disk");

  // Settings that sync brings replace these even with an edit in memory.
  store.touch();
  disk.data = { ...newer, greetingName: "Other device" };
  assert.equal(await store.reload(), true);
  assert.equal(store.settings.greetingName, "Other device");
  assert.deepEqual(told, ["newer"], "the reader hears once");

  // Once this device's Home Cards catches up, it writes again.
  disk.data = { version: SETTINGS_VERSION };
  await store.reload();
  assert.equal(store.readOnly, false);
  await store.commit();
  assert.equal(saves.length, 1);
});

test("settings without a version, or with this build's, load for writing", async () => {
  const { storedVersion } = await import("../src/settings/store");
  assert.equal(storedVersion({}), 0);
  assert.equal(storedVersion({ version: "9" }), 0);
  assert.equal(storedVersion(null), 0);
  assert.equal(storedVersion({ version: 2 }), 2);
  const h = harness({ version: 2 });
  await h.store.load();
  assert.equal(h.store.readOnly, false);
});

test("an editor that closes while its edit is being written keeps that edit", async () => {
  let land: () => void = () => undefined;
  const disk = { data: {} as unknown };
  const store = new SettingsStore({
    storage: {
      load: () => Promise.resolve(structuredClone(disk.data)),
      save: (settings) =>
        new Promise<void>((resolve) => {
          land = () => {
            disk.data = structuredClone(settings);
            resolve();
          };
        }),
    },
    debounce: () => Object.assign(() => undefined, { cancel: () => undefined }),
  });
  await store.load();
  const release = store.hold();
  disk.data = { greetingName: "Other device" };
  await store.reload();
  store.settings.greetingName = "Sam";
  store.touch();
  const flushing = store.flush();
  release();
  await settled();
  assert.equal(store.settings.greetingName, "Sam", "the waiting reload gives way to the edit being written");
  land();
  await flushing;
  assert.deepEqual((disk.data as { greetingName: string }).greetingName, "Sam");
});

// ------------------------------------------------ newer settings during a save

/** Settings a later Home Cards wrote on another device, with a field this build does not know. */
async function newerSettings() {
  const { SETTINGS_VERSION } = await import("../src/settings/schema");
  return { version: SETTINGS_VERSION + 1, greetingName: "Other device", futureKey: { kept: true } };
}

test("an edit pending here never saves over settings from a newer Home Cards that arrive by sync", async () => {
  const h = harness({});
  await h.store.load();
  h.store.settings.greetingName = "Sam";
  h.store.touch();
  // Another device, already updated, syncs its settings while the edit waits.
  const newer = await newerSettings();
  h.disk.data = structuredClone(newer);
  assert.equal(await h.store.reload(), false, "the pending edit holds the reload back");
  h.fire();
  await settled();
  assert.deepEqual(h.disk.data, newer, "the newer settings are still on disk, unknown field included");
  assert.equal(h.saves.length, 0);
  assert.equal(h.store.readOnly, true);
  assert.equal(h.store.settings.greetingName, "Sam", "the edit stays in memory");
});

test("the refused save leaves the newer settings in place after closing and starting again", async () => {
  const h = harness({});
  await h.store.load();
  h.store.settings.greetingName = "Sam";
  h.store.touch();
  const newer = await newerSettings();
  h.disk.data = structuredClone(newer);
  // Closing Obsidian writes the pending edit (onunload calls write).
  assert.equal(await h.store.write(), true);
  assert.deepEqual(h.disk.data, newer);
  // The next start reads the newer settings, read-only.
  const told: string[] = [];
  const restarted = new SettingsStore({
    storage: { load: () => Promise.resolve(structuredClone(h.disk.data)), save: () => Promise.reject(new Error("must not save")) },
    debounce: () => Object.assign(() => undefined, { cancel: () => undefined }),
    onNewer: () => told.push("newer"),
  });
  await restarted.load();
  assert.equal(restarted.readOnly, true);
  assert.equal(restarted.settings.greetingName, "Other device");
  assert.deepEqual(told, ["newer"]);
  assert.deepEqual(h.disk.data, newer);
});

test("every way of saving checks the stored version first", async () => {
  const ways: Record<string, (store: SettingsStore, fire: () => void) => Promise<unknown>> = {
    "the delayed save after a keystroke": (store, fire) => {
      store.touch();
      fire();
      return settled();
    },
    "an immediate save": (store) => store.commit(),
    "a flush when an editor closes": (store) => {
      store.touch();
      return store.flush();
    },
    "the write when the plugin unloads": (store) => {
      store.touch();
      return store.write();
    },
  };
  for (const [way, save] of Object.entries(ways)) {
    const h = harness({});
    await h.store.load();
    const newer = await newerSettings();
    h.disk.data = structuredClone(newer);
    h.store.settings.greetingName = "Sam";
    // The harness has no onNewer; read-only state shows the check ran.
    await save(h.store, h.fire);
    assert.deepEqual(h.disk.data, newer, way);
    assert.equal(h.saves.length, 0, way);
    assert.equal(h.store.readOnly, true, way);
  }
});

test("a save waits for the one before it, so checks and saves never interleave", async () => {
  const events: string[] = [];
  const disk = { data: {} as unknown };
  const landings: (() => void)[] = [];
  const store = new SettingsStore({
    storage: {
      load: () => {
        events.push("check");
        return Promise.resolve(structuredClone(disk.data));
      },
      save: (settings) => {
        // Record what this save writes, as the store passed it.
        const written = structuredClone(settings);
        events.push(`save ${written.greetingName}`);
        return new Promise<void>((resolve) =>
          landings.push(() => {
            disk.data = written;
            events.push(`landed ${written.greetingName}`);
            resolve();
          }),
        );
      },
    },
    debounce: () => Object.assign(() => undefined, { cancel: () => undefined }),
  });
  await store.load();
  events.length = 0;
  store.settings.greetingName = "First";
  const first = store.commit();
  await settled();
  store.settings.greetingName = "Second";
  const second = store.commit();
  await settled();
  assert.deepEqual(events, ["check", "save First"], "the second save has not started");
  landings.shift()?.();
  await settled();
  assert.deepEqual(events, ["check", "save First", "landed First", "check", "save Second"]);
  landings.shift()?.();
  await Promise.all([first, second]);
  assert.equal((disk.data as { greetingName: string }).greetingName, "Second");
});

test("a stored version that cannot be read stops the save and keeps the edit for later", async () => {
  for (const stored of [{ version: "4" }, { version: 2.5 }, { version: -1 }, { version: null }]) {
    const errors: string[] = [];
    const notices: string[] = [];
    const disk = { data: stored as unknown };
    const saves: unknown[] = [];
    const store = new SettingsStore({
      storage: {
        load: () => Promise.resolve(structuredClone(disk.data)),
        save: (settings) => {
          saves.push(settings);
          return Promise.resolve();
        },
      },
      debounce: () => Object.assign(() => undefined, { cancel: () => undefined }),
      onError: (message) => errors.push(message),
      onUnsaved: (notice) => notices.push(notice),
    });
    await store.load();
    store.settings.greetingName = "Sam";
    await store.commit();
    assert.equal(saves.length, 0, JSON.stringify(stored));
    assert.equal(store.pending, true, "the edit waits for a readable file");
    assert.equal(store.settings.greetingName, "Sam", "the edit stays in memory");
    assert.equal(errors.length, 1);
    assert.deepEqual(notices, [UNREAD_SETTINGS_NOTICE], "the reader is told the change is not saved");
    // Once the file is readable again, a plain write, which marks nothing
    // as edited, saves the kept edit.
    disk.data = {};
    assert.equal(await store.write(), true);
    assert.equal(saves.length, 1);
    assert.equal((saves[0] as { greetingName: string }).greetingName, "Sam");
    assert.equal(store.pending, false);
  }
});

test("a failure to read the stored settings before saving stops the save and keeps the edit", async () => {
  let readable = true;
  const saves: { greetingName: string }[] = [];
  const errors: string[] = [];
  const notices: string[] = [];
  const store = new SettingsStore({
    storage: {
      load: () => (readable ? Promise.resolve({}) : Promise.reject(new Error("file busy"))),
      save: (settings) => {
        saves.push(structuredClone(settings));
        return Promise.resolve();
      },
    },
    debounce: () => Object.assign(() => undefined, { cancel: () => undefined }),
    onError: (message) => errors.push(message),
    onUnsaved: (notice) => notices.push(notice),
  });
  await store.load();
  readable = false;
  store.settings.greetingName = "Sam";
  await store.commit();
  assert.equal(saves.length, 0);
  assert.equal(store.pending, true);
  assert.equal(store.settings.greetingName, "Sam", "the edit stays in memory");
  assert.match(errors[0] ?? "", /not saved/);
  assert.deepEqual(notices, [UNREAD_SETTINGS_NOTICE], "the reader is told the change is not saved yet");
  readable = true;
  assert.equal(await store.write(), true);
  assert.deepEqual(saves.map((x) => x.greetingName), ["Sam"]);
});

test("every way of saving waits in the one queue, and checks again when its turn comes", async () => {
  const ways: Record<string, (store: SettingsStore, fire: () => void) => Promise<unknown>> = {
    "the delayed save after a keystroke": (store, fire) => {
      store.touch();
      fire();
      return Promise.resolve();
    },
    "an immediate save": (store) => store.commit(),
    "a flush when an editor closes": (store) => {
      store.touch();
      return store.flush();
    },
    "the write when the plugin unloads": (store) => {
      store.touch();
      return store.write();
    },
  };
  for (const [way, save] of Object.entries(ways)) {
    const newer = await newerSettings();
    const events: string[] = [];
    const disk = { data: {} as unknown };
    const landings: (() => void)[] = [];
    let scheduled: (() => void) | null = null;
    let newerNotices = 0;
    const store = new SettingsStore({
      storage: {
        load: () => {
          events.push("check");
          return Promise.resolve(structuredClone(disk.data));
        },
        save: (settings) => {
          const written = structuredClone(settings);
          events.push(`save ${written.greetingName}`);
          return new Promise<void>((resolve) =>
            landings.push(() => {
              disk.data = written;
              events.push(`landed ${written.greetingName}`);
              resolve();
            }),
          );
        },
      },
      debounce: (run) => Object.assign(() => void (scheduled = run), { cancel: () => void (scheduled = null) }),
      onNewer: () => newerNotices++,
    });
    await store.load();
    events.length = 0;
    // A save is in flight and held open.
    store.settings.greetingName = "First";
    const first = store.commit();
    await settled();
    assert.deepEqual(events, ["check", "save First"], way);
    // This way of saving is asked for meanwhile: it neither checks nor saves yet.
    store.settings.greetingName = "Second";
    const second = save(store, () => scheduled?.());
    await settled();
    assert.deepEqual(events, ["check", "save First"], `${way} started early`);
    // The first save lands, and settings from a newer Home Cards arrive by sync.
    landings.shift()?.();
    disk.data = structuredClone(newer);
    await Promise.all([first, second]);
    await settled();
    assert.deepEqual(events, ["check", "save First", "landed First", "check"], way);
    assert.deepEqual(disk.data, newer, `${way} saved over newer settings`);
    assert.equal(store.settings.greetingName, "Second", `${way} lost the edit`);
    assert.equal(newerNotices, 1, `${way} did not tell the reader`);
  }
});

test("settings without a version still save, as the oldest shape", async () => {
  const h = harness({ greetingName: "Old" });
  await h.store.load();
  h.store.settings.greetingName = "Sam";
  await h.store.commit();
  assert.equal(h.saves.length, 1);
  assert.equal(h.saves[0].greetingName, "Sam");
});

test("invalid settings records are preserved while an edit waits for a readable file", async () => {
  const privateValue = "private greeting";
  for (const invalid of [privateValue, 3, false, [{ version: 4 }], { version: "4", greetingName: privateValue }]) {
    const h = harness({});
    await h.store.load();
    h.disk.data = invalid;
    h.store.settings.greetingName = "Sam";
    await h.store.commit();
    assert.equal(h.saves.length, 0);
    assert.deepEqual(h.disk.data, invalid);
    assert.equal(h.store.pending, true);
    assert.equal(h.store.settings.greetingName, "Sam");
    assert.deepEqual(h.notices, [UNREAD_SETTINGS_NOTICE]);
    assert.equal(h.errors.length, 1);
    assert.equal(h.errors[0].detail, undefined);
    assert.ok(!h.errors[0].message.includes(privateValue));

    h.disk.data = {};
    await h.store.write();
    assert.equal(h.saves.length, 1);
    assert.equal(h.saves[0].greetingName, "Sam");
  }
});
