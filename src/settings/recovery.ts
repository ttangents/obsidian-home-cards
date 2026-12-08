/**
 * Keeps a device's last version 4 settings in the vault's local storage.
 * The caller owns synced I/O, and may save only after prepareSave is ready.
 */

import type { App } from "obsidian";
import { normalizeSettingsV4 } from "./normalize";
import type { HomeCardsSettingsV4 } from "./schema";
import { versionForSave } from "./store";

const RECOVERY_KEY = "home-cards-settings-recovery";

interface RecoverySnapshot {
  settings: HomeCardsSettingsV4;
  /** Until the first synced write lands, a restart may still see this exact file. */
  migrationFrom?: string;
}

/** The settings the reader can show, and whether the synced file may be written. */
export type RecoveryResult =
  | { state: "ready"; settings: HomeCardsSettingsV4 }
  | { state: "review"; settings: HomeCardsSettingsV4; incoming: unknown }
  | { state: "newer" | "unreadable" | "local-unavailable"; settings: HomeCardsSettingsV4 };

/** Match the file staged at migration time. A re-ordered file errs toward review. */
function fileIdentity(stored: unknown): string {
  return JSON.stringify(stored ?? null);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasV4Settings(value: unknown): boolean {
  return isObject(value) && value.version === 4 && Array.isArray(value.sections) && value.sections.length > 0 &&
    Array.isArray(value.pages) && isObject(value.marks) && Array.isArray(value.marks.pinned) &&
    Array.isArray(value.marks.quiet) && isObject(value.marks.snoozed) &&
    typeof value.webImages === "boolean" && (value.defaultView === "overview" || value.defaultView === "list");
}

/** Local recovery for one vault, separate from the synced settings file. */
export class SettingsRecovery {
  constructor(private readonly local: Pick<App, "loadLocalStorage" | "saveLocalStorage">) {}

  /** Adopt readable version 4 data, or keep showing the private copy when older data returns. */
  read(stored: unknown): RecoveryResult {
    const result = this.assess(stored);
    if (result.state !== "ready" || versionForSave(stored) !== 4) return result;
    return this.saveSnapshot(result.settings);
  }

  /** Stage the candidate in private storage before any synced write may begin. */
  prepareSave(stored: unknown, settings: HomeCardsSettingsV4): RecoveryResult {
    const result = this.assess(stored);
    if (result.state !== "ready") return result;
    return this.saveSnapshot(settings, versionForSave(stored) === 4 ? undefined : fileIdentity(stored));
  }

  private assess(stored: unknown): RecoveryResult {
    const version = versionForSave(stored);
    if (version === 4 && hasV4Settings(stored)) {
      return { state: "ready", settings: normalizeSettingsV4(stored) };
    }

    const fallback = normalizeSettingsV4(stored);
    let local: RecoverySnapshot | null;
    try {
      local = this.loadSnapshot();
    } catch {
      return { state: "local-unavailable", settings: fallback };
    }

    if (version === "unreadable" || version === 4) {
      return { state: "unreadable", settings: local?.settings ?? fallback };
    }
    if (version > 4) return { state: "newer", settings: local?.settings ?? fallback };
    if (!local) return { state: "ready", settings: fallback };
    if (local.migrationFrom === fileIdentity(stored)) return { state: "ready", settings: local.settings };
    return { state: "review", settings: local.settings, incoming: stored };
  }

  private loadSnapshot(): RecoverySnapshot | null {
    const value: unknown = this.local.loadLocalStorage(RECOVERY_KEY);
    if (value === null) return null;
    if (!isObject(value) || !hasV4Settings(value.settings) ||
      (value.migrationFrom !== undefined && typeof value.migrationFrom !== "string")) {
      throw new Error("Invalid Home Cards recovery record");
    }
    return { settings: normalizeSettingsV4(value.settings), migrationFrom: value.migrationFrom };
  }

  private saveSnapshot(settings: HomeCardsSettingsV4, migrationFrom?: string): RecoveryResult {
    try {
      const snapshot: RecoverySnapshot = { settings, migrationFrom };
      this.local.saveLocalStorage(RECOVERY_KEY, snapshot);
      return { state: "ready", settings };
    } catch {
      return { state: "local-unavailable", settings };
    }
  }
}
