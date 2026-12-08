/**
 * The settings in memory and on disk: when an edit is written, and when a
 * change that sync brings from another device replaces what is in memory.
 *
 * One rule decides between the two. An edit made on this device and not yet
 * written wins: the next save writes it over whatever arrived. With no edit
 * pending, the stored settings win and replace the ones in memory.
 * Housekeeping, such as dropping ended snoozes, changes memory without
 * counting as an edit, so it can never hold back a reload; the next real
 * save carries it. While an editor holds settings objects open, a reload
 * waits until it closes (see `hold`).
 *
 * Settings written by a newer Home Cards may hold keys this build does
 * not know, and the normalizer drops what it does not know. Saving them
 * back would erase the newer build's work on every synced device, so such
 * settings load read-only: edits apply in memory and are never written.
 * Newer settings can also arrive while an edit waits to be written, when
 * the pending edit holds the reload back. So every save first reads the
 * stored settings again, and saves nothing over a newer version or over
 * a version it cannot read. Saves run one at a time, so no two checks
 * and saves interleave on this device. (Another device can still deliver
 * its file later; Obsidian offers no save that fails when the file has
 * changed. Recovery from that is Home Cards decision D32.)
 *
 * Pure apart from the injected storage and timer, so the tests drive it
 * directly. main.ts builds the one instance.
 */

import { settingsFileIdentity, versionForSave } from "./file-version";
import type { RecoveryResult, RecoveryReview, SettingsRecovery } from "./recovery";
import { normalizeSettings, normalizeSettingsV4 } from "./normalize";
import { defaultSettings, SETTINGS_VERSION, type HomeCardsSettings } from "./schema";

/** Told to the reader when the stored settings could not be read before a save. */
export const UNREAD_SETTINGS_NOTICE =
  "Home Cards could not read its saved settings, so your change is unsaved. If this keeps happening, restore the Home Cards settings file from a backup or sync history.";

/** What the plugin tells the reader when the stored settings come from a newer Home Cards. */
export const NEWER_SETTINGS_NOTICE =
  "Home Cards: your settings come from a newer version of Home Cards. Update Home Cards in Settings → Community plugins. Until then, changes made here are not saved.";

const RECOVERY_UNAVAILABLE_NOTICE =
  "Home Cards could not keep a local settings copy. Free up space and try again.";

/** The `version` that stored settings carry, or 0 when they carry none. */
export function storedVersion(stored: unknown): number {
  if (typeof stored !== "object" || stored === null) return 0;
  const version = (stored as { version?: unknown }).version;
  return typeof version === "number" && Number.isFinite(version) ? version : 0;
}

/** Where the settings live: the plugin's data.json, through Obsidian. */
export interface SettingsStorage {
  load(): Promise<unknown>;
  save(settings: HomeCardsSettings): Promise<void>;
}

/** A call that runs once a burst of calls stops; Obsidian's `debounce` returns one. */
export interface Debounced {
  (): void;
  cancel(): void;
}

export interface SettingsStoreOptions {
  storage: SettingsStorage;
  /** Enables version 4 and requires a private copy before any of its saves. */
  recovery?: SettingsRecovery;
  /** A newly detected review, or null when it clears. */
  onRecovery?: (review: RecoveryReview | null) => void;
  /** Wraps the store's write so it runs once a burst of edits stops. */
  debounce: (run: () => void) => Debounced;
  /** Housekeeping after each load. It may change the settings; it is never saved on its own. */
  tidy?: (settings: HomeCardsSettings) => void;
  /** After every write attempt; `wrote` is false when nothing was pending. */
  afterWrite?: (wrote: boolean) => void;
  /** After settings from disk replaced the ones in memory because another device changed them. */
  afterReload?: () => void;
  /** When a load finds settings from a newer Home Cards, which then load read-only. */
  onNewer?: () => void;
  /** Reports a failure to read or write; the store carries on. */
  onError?: (message: string, err: unknown) => void;
  /** Tells the reader that an edit was kept but not saved, in their words. */
  onUnsaved?: (notice: string) => void;
}

/** The parts of the store that views and editors use. */
export interface SettingsAccess {
  /** The current settings. A reload replaces the object, so read it again after any await. */
  readonly settings: HomeCardsSettings;
  /** Record an edit; write once the edits stop. For keystrokes and sliders. */
  touch(): void;
  /** Record an edit and write it now. For structural changes. */
  commit(): Promise<void>;
  /** Write a pending edit, if any. */
  flush(): Promise<void>;
  /**
   * Keep the settings objects as they are while an editor changes them;
   * see SettingsStore.hold. Call the returned function when it closes.
   */
  hold(): () => void;
}

export class SettingsStore implements SettingsAccess {
  settings: HomeCardsSettings = defaultSettings();
  /** True while an edit sits in memory that data.json does not have. */
  private dirty = false;
  /** Writes under way; an edit being written counts as pending until it lands. */
  private saving = 0;
  private readonly writeSoon: Debounced;
  /** Editors open now that hold settings objects. */
  private holds = 0;
  /** A reload arrived while an editor was open. */
  private reloadWaiting = false;
  private newer = false;
  private review: RecoveryReview | null = null;
  /** The save in progress, if any; the next one waits for it. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: SettingsStoreOptions) {
    this.writeSoon = options.debounce(() => void this.flush());
  }

  /** Whether an edit is waiting to be written. */
  get pending(): boolean {
    return this.dirty;
  }

  /** True while a newer settings format or a pending review blocks ordinary writes. */
  get readOnly(): boolean {
    return this.newer || this.review !== null;
  }

  /** Both settings copies awaiting the reader's choice. */
  get recoveryReview(): RecoveryReview | null {
    return this.review;
  }

  /** Read data.json. Resolves false when there was none: a new install. */
  async load(): Promise<boolean> {
    let stored: unknown = null;
    try {
      stored = await this.options.storage.load();
    } catch (err) {
      this.options.onError?.("Home Cards: settings unreadable", err);
      if (this.options.recovery) stored = false;
    }
    if (this.options.recovery) {
      if (this.dirty && this.review &&
          !this.keepReviewEdits(this.options.recovery, this.review, normalizeSettingsV4(this.settings))) return true;
      const recovered = this.options.recovery.read(stored);
      this.applyRecovery(recovered, true);
      this.options.tidy?.(this.settings);
      if (recovered.state === "ready" && recovered.pending) this.touch();
      return this.review !== null || (stored !== null && stored !== undefined);
    }
    const newer = storedVersion(stored) > SETTINGS_VERSION;
    if (newer && !this.newer) this.options.onNewer?.();
    this.newer = newer;
    this.settings = normalizeSettings(stored);
    this.options.tidy?.(this.settings);
    return stored !== null && stored !== undefined;
  }

  touch(): void {
    this.dirty = true;
    this.writeSoon();
  }

  async commit(): Promise<void> {
    this.dirty = true;
    await this.flush();
  }

  async flush(): Promise<void> {
    const wrote = await this.write();
    this.options.afterWrite?.(wrote);
  }

  /**
   * Write a pending edit without telling anyone. Resolves true when there
   * was one. Every save goes through here, one at a time.
   */
  write(): Promise<boolean> {
    this.writeSoon.cancel();
    if (!this.dirty) return Promise.resolve(false);
    const run = this.queue.then(() => this.writeNow());
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async writeNow(): Promise<boolean> {
    // An earlier save in the queue may have carried this edit already.
    if (!this.dirty) return false;
    this.dirty = false;
    if (this.newer) return true;
    if (this.review && this.options.recovery) {
      this.keepReviewEdits(this.options.recovery, this.review, normalizeSettingsV4(this.settings));
      return true;
    }
    this.saving++;
    try {
      if (this.options.recovery) {
        await this.writeWithRecovery(this.options.recovery);
      } else if (await this.mayOverwrite()) {
        await this.options.storage.save(this.settings);
      }
    } catch (err) {
      // Keep the edit pending, so the next touch, commit or close retries.
      this.dirty = true;
      this.options.onError?.("Home Cards: could not save settings", err);
    } finally {
      this.saving--;
      if (this.options.recovery && this.reloadWaiting && this.holds === 0) {
        this.reloadWaiting = false;
        void this.reload();
      }
    }
    return true;
  }

  private async writeWithRecovery(recovery: SettingsRecovery): Promise<void> {
    const stored = await this.readSynced();
    const settings = normalizeSettingsV4(this.settings);
    const result = recovery.prepareSave(stored, settings);
    if (result.state !== "ready") {
      if (result.state === "review") this.keepReviewEdits(recovery, result, settings);
      else this.applyRecovery(result, false);
      this.dirty = result.state === "unreadable" || result.state === "local-unavailable" || this.dirty;
      return;
    }
    if (!(await this.stillCurrent(stored, recovery))) return;
    await this.options.storage.save(result.settings);
    recovery.confirmSave(result.settings);
  }

  /** Keep the inspected copy explicitly, serialized with normal writes. */
  resolveRecovery(review: RecoveryReview, choice: "device" | "incoming"): Promise<boolean> {
    const run = this.queue.then(() => this.resolveRecoveryNow(review, choice));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async resolveRecoveryNow(review: RecoveryReview, choice: "device" | "incoming"): Promise<boolean> {
    const recovery = this.options.recovery;
    if (!recovery || review !== this.review || review.restoreFirst || this.holds > 0) return false;
    this.saving++;
    try {
      if (!(await this.stillCurrent(review.incoming, recovery))) return false;
      const tidiedCopy = (settings: HomeCardsSettings) => {
        const copy = normalizeSettingsV4(settings);
        this.options.tidy?.(copy);
        return copy;
      };
      const reviewed = tidiedCopy(review.settings);
      const sameDeviceCopy = () => settingsFileIdentity(tidiedCopy(this.settings)) === settingsFileIdentity(tidiedCopy(review.settings));
      const settings = choice === "device" ? reviewed : normalizeSettingsV4(review.incoming);
      if (!sameDeviceCopy()) {
        this.keepReviewEdits(recovery, review, normalizeSettingsV4(this.settings));
        return false;
      }
      if (!recovery.stageResolution(review, settings)) {
        this.options.onUnsaved?.(RECOVERY_UNAVAILABLE_NOTICE);
        return false;
      }
      if (!(await this.stillCurrent(review.incoming, recovery))) return false;
      if (!sameDeviceCopy()) {
        this.keepReviewEdits(recovery, review, normalizeSettingsV4(this.settings));
        return false;
      }
      this.dirty = false;
      await this.options.storage.save(settings);
      const changed = !sameDeviceCopy();
      if (changed && choice === "incoming") {
        this.keepReviewEdits(recovery, { state: "review", settings: reviewed, incoming: settings }, normalizeSettingsV4(this.settings));
        return false;
      }
      if (changed) {
        this.dirty = true;
        const pending = recovery.prepareSave(settings, normalizeSettingsV4(this.settings));
        if (pending.state !== "ready") this.options.onUnsaved?.(RECOVERY_UNAVAILABLE_NOTICE);
      } else {
        recovery.confirmSave(settings);
      }
      this.applyRecovery({ state: "ready", settings }, !changed);
      this.options.tidy?.(this.settings);
      this.options.afterReload?.();
      return true;
    } catch (err) {
      this.options.onError?.("Home Cards: could not save the settings choice", err);
      return false;
    } finally {
      this.saving--;
      if (this.reloadWaiting && this.holds === 0) {
        this.reloadWaiting = false;
        void this.reload();
      }
    }
  }

  private keepReviewEdits(recovery: SettingsRecovery, review: RecoveryReview, settings: RecoveryReview["settings"]): boolean {
    if (settingsFileIdentity(review.settings) === settingsFileIdentity(settings)) {
      this.applyRecovery(review, false);
      return true;
    }
    const result = recovery.keepEditedCopy(review, settings);
    if (result === review) this.options.onUnsaved?.(RECOVERY_UNAVAILABLE_NOTICE);
    this.applyRecovery(result, false);
    return result !== review;
  }

  private async readSynced(): Promise<unknown> {
    try {
      return await this.options.storage.load();
    } catch {
      return false;
    }
  }

  private async stillCurrent(expected: unknown, recovery: SettingsRecovery): Promise<boolean> {
    const actual = await this.readSynced();
    if (settingsFileIdentity(expected) === settingsFileIdentity(actual)) return true;
    const result = recovery.read(actual);
    this.applyRecovery(result, !this.dirty && this.holds === 0);
    if (this.holds > 0) this.reloadWaiting = true;
    else this.options.afterReload?.();
    return false;
  }

  private applyRecovery(result: RecoveryResult, replaceSettings: boolean): void {
    const newer = result.state === "newer";
    if (newer && !this.newer) this.options.onNewer?.();
    this.newer = newer;
    if (replaceSettings) this.settings = result.state === "review" ? structuredClone(result.settings) : result.settings;
    const review = result.state === "review" ? result : null;
    if (settingsFileIdentity(review) !== settingsFileIdentity(this.review)) {
      this.review = review;
      this.options.onRecovery?.(review);
    }
    if (result.state === "unreadable") this.options.onUnsaved?.(UNREAD_SETTINGS_NOTICE);
    if (result.state === "local-unavailable") {
      this.options.onUnsaved?.(RECOVERY_UNAVAILABLE_NOTICE);
    }
  }

  /**
   * Read the stored settings again just before saving. False when they
   * come from a newer Home Cards, which makes these settings read-only
   * and tells the reader, or when their version cannot be read, which
   * keeps the edit pending so a later save tries again.
   */
  private async mayOverwrite(): Promise<boolean> {
    let version: ReturnType<typeof versionForSave>;
    try {
      version = versionForSave(await this.options.storage.load());
    } catch {
      version = "unreadable";
    }
    if (version === "unreadable") {
      this.dirty = true;
      this.options.onError?.("Home Cards: could not read the stored settings, so the change is not saved yet", undefined);
      this.options.onUnsaved?.(UNREAD_SETTINGS_NOTICE);
      return false;
    }
    if (version > SETTINGS_VERSION) {
      this.newer = true;
      this.options.onNewer?.();
      return false;
    }
    return true;
  }

  /**
   * data.json changed on disk, from a sync service or another device.
   * Resolves true when the stored settings replaced the ones in memory.
   */
  async reload(): Promise<boolean> {
    if (this.options.recovery && this.saving > 0) {
      this.reloadWaiting = true;
      return false;
    }
    // An edit here, pending or being written, wins. Read-only settings
    // are never saved, so there an edit cannot win.
    if ((this.dirty || this.saving > 0) && !this.readOnly) return false;
    if (this.holds > 0) {
      this.reloadWaiting = true;
      return false;
    }
    await this.load();
    this.options.afterReload?.();
    return true;
  }

  /**
   * An editor that holds settings objects is opening. A reload replaces
   * every object, which would leave the editor changing one the settings
   * no longer contain, so a reload that arrives meanwhile waits until the
   * last editor closes. Then the usual rule applies: an edit the editor
   * left pending wins, and otherwise the stored settings replace these.
   * Call the returned function once, when the editor closes, after its
   * last edit.
   */
  hold(): () => void {
    this.holds++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.holds--;
      if (this.holds > 0 || !this.reloadWaiting) return;
      this.reloadWaiting = false;
      void this.reload();
    };
  }
}
