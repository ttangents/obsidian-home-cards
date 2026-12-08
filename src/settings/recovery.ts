/**
 * Keeps a device's last version 4 settings in the vault's local storage.
 * The caller owns synced I/O, and may save only after prepareSave is ready.
 */

import type { App } from "obsidian";
import { normalizeSettingsV4 } from "./normalize";
import { CARD_DESIGN_SETTINGS_VERSION, sectionTitle, type HomeCardsSettingsV4 } from "./schema";
import { settingsFileIdentity, versionForSave } from "./file-version";

const RECOVERY_KEY = "home-cards-settings-recovery";

/** Wording shared by the notice, command and review. */
export const RECOVERY_NOTICE = "Older settings arrived from another device.";
export const REVIEW_SETTINGS = "Review settings";
export const RECOVERY_RESTORE_NOTICE = "The synced settings file could not be read.";

interface RecoverySnapshot {
  settings: HomeCardsSettingsV4;
  /** Until the first synced write lands, a restart may still see this exact file. */
  migrationFrom?: string;
  /** Retain the reviewed old file if a save fails after truncating it. */
  reviewedIncoming?: unknown;
}

/** Both copies to show before permitting an overwrite. */
export interface RecoveryReview {
  state: "review";
  settings: HomeCardsSettingsV4;
  incoming: unknown;
  /** Copies can be exported, but the unreadable synced file must be restored first. */
  restoreFirst?: true;
}

/** The settings the reader can show, and whether the synced file may be written. */
export type RecoveryResult =
  | { state: "ready"; settings: HomeCardsSettingsV4 }
  | RecoveryReview
  | { state: "newer" | "unreadable" | "local-unavailable"; settings: HomeCardsSettingsV4 };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasV4Settings(value: unknown): boolean {
  return isObject(value) && value.version === CARD_DESIGN_SETTINGS_VERSION && Array.isArray(value.sections) && value.sections.length > 0 &&
    Array.isArray(value.pages) && isObject(value.marks) && Array.isArray(value.marks.pinned) &&
    Array.isArray(value.marks.quiet) && isObject(value.marks.snoozed) &&
    typeof value.webImages === "boolean" && (value.defaultView === "overview" || value.defaultView === "list");
}

/** A named group of differences for the review screen. */
export interface RecoveryDifference {
  label: string;
  lines: string[];
}

function diffNamed<T>(
  device: Map<string, T>, incoming: Map<string, T>, labelOf: (value: T) => string, incomingLabel: string
): string[] {
  const changes: string[] = [];
  for (const [id, value] of device) {
    const other = incoming.get(id);
    if (other === undefined) changes.push(`Only on this device: ${labelOf(value)}`);
    else if (settingsFileIdentity(value) !== settingsFileIdentity(other)) {
      const label = labelOf(value);
      const otherLabel = labelOf(other);
      changes.push(label === otherLabel ? `Changed: ${label}` : `Changed from ${label} to ${otherLabel}`);
    }
  }
  for (const [id, value] of incoming) {
    if (!device.has(id)) changes.push(`Only in ${incomingLabel}: ${labelOf(value)}`);
  }
  return changes;
}

/** Compare the values that would survive a choice, including pins and pages. */
export function describeRecovery(review: RecoveryReview): RecoveryDifference[] {
  const { sections, pages, marks, version: _deviceVersion, ...device } = review.settings;
  const { sections: otherSections, pages: otherPages, marks: otherMarks, version: _incomingVersion, ...incoming } =
    normalizeSettingsV4(review.incoming);
  const byId = <T extends { id: string }>(items: readonly T[]) => new Map(items.map((item) => [item.id, item]));
  const byPath = (paths: string[]) => new Map(paths.map((path) => [path, path]));
  const other = Object.keys(device).filter((key) => {
    const property = key as keyof typeof device;
    return settingsFileIdentity(device[property]) !== settingsFileIdentity(incoming[property]);
  });
  if (settingsFileIdentity(Object.keys(marks.snoozed)) !== settingsFileIdentity(Object.keys(otherMarks.snoozed)) ||
    Object.entries(marks.snoozed).some(([path, date]) => otherMarks.snoozed[path] !== date)) other.push("snoozedNotes");
  if (settingsFileIdentity(marks.quiet) !== settingsFileIdentity(otherMarks.quiet)) other.push("quietNotes");
  const incomingLabel = review.restoreFirst ? "previous settings" : "incoming settings";
  const groups = [
    { label: "Pinned notes", lines: diffNamed(byPath(marks.pinned), byPath(otherMarks.pinned), (path) => path, incomingLabel) },
    { label: "Pages", lines: diffNamed(byId(pages), byId(otherPages), (page) => page.name, incomingLabel) },
    { label: "Home sections", lines: diffNamed(byId(sections), byId(otherSections), sectionTitle, incomingLabel) },
    { label: "Other changes", lines: other.map((key) => key.replace(/[A-Z]/g, (letter) => " " + letter.toLowerCase())) },
  ];
  if (!groups[0].lines.length && settingsFileIdentity(marks.pinned) !== settingsFileIdentity(otherMarks.pinned)) {
    groups[0].lines.push("The pin order differs.");
  }
  return groups.filter((group) => group.lines.length > 0);
}

/** Local recovery for one vault, separate from the synced settings file. */
export class SettingsRecovery {
  constructor(private readonly local: Pick<App, "loadLocalStorage" | "saveLocalStorage">) {}

  /** Adopt readable version 4 data, or keep showing the private copy when older data returns. */
  read(stored: unknown): RecoveryResult {
    const result = this.assess(stored);
    if (result.state !== "ready" || versionForSave(stored) !== CARD_DESIGN_SETTINGS_VERSION) return result;
    return this.saveSnapshot(result.settings);
  }

  /** Stage the candidate in private storage before any synced write may begin. */
  prepareSave(stored: unknown, settings: HomeCardsSettingsV4): RecoveryResult {
    const result = this.assess(stored);
    if (result.state !== "ready") return result;
    const previous = versionForSave(stored) === CARD_DESIGN_SETTINGS_VERSION ? undefined : settingsFileIdentity(stored);
    return this.saveSnapshot(settings, previous);
  }

  /** Keep a pending local edit private while the incoming version is being reviewed. */
  keepEditedCopy(review: RecoveryReview, settings: HomeCardsSettingsV4): RecoveryReview {
    const saved = this.saveSnapshot(settings, undefined, review.incoming);
    return saved.state === "ready" ? { ...review, settings } : review;
  }

  /** Keep both inspected copies until the sync write succeeds. */
  stageResolution(review: RecoveryReview): boolean {
    return this.saveSnapshot(review.settings, undefined, review.incoming).state === "ready";
  }

  /** Mark a successful first write as complete, so the prior version cannot retry on restart. */
  confirmSave(settings: HomeCardsSettingsV4): void {
    this.saveSnapshot(settings);
  }

  private assess(stored: unknown): RecoveryResult {
    const version = versionForSave(stored);
    if (version === CARD_DESIGN_SETTINGS_VERSION && hasV4Settings(stored)) {
      return { state: "ready", settings: normalizeSettingsV4(stored) };
    }

    const fallback = normalizeSettingsV4(stored);
    let local: RecoverySnapshot | null;
    try {
      local = this.loadSnapshot();
    } catch {
      return { state: "local-unavailable", settings: fallback };
    }

    if (version === "unreadable" || version === CARD_DESIGN_SETTINGS_VERSION) {
      const previous = local?.reviewedIncoming !== undefined
        ? local.reviewedIncoming : this.previousMigrationFile(local?.migrationFrom);
      if (local && previous !== undefined) {
        return { state: "review", settings: local.settings, incoming: previous, restoreFirst: true };
      }
      return { state: "unreadable", settings: local?.settings ?? fallback };
    }
    if (version > CARD_DESIGN_SETTINGS_VERSION) return { state: "newer", settings: local?.settings ?? fallback };
    if (!local) return { state: "ready", settings: fallback };
    if (local.migrationFrom === settingsFileIdentity(stored)) return { state: "ready", settings: local.settings };
    return { state: "review", settings: local.settings, incoming: stored };
  }

  private previousMigrationFile(identity: string | undefined): unknown {
    if (identity === undefined) return undefined;
    try {
      return JSON.parse(identity) as unknown;
    } catch {
      return undefined;
    }
  }

  private loadSnapshot(): RecoverySnapshot | null {
    const value: unknown = this.local.loadLocalStorage(RECOVERY_KEY);
    if (value === null) return null;
    if (!isObject(value) || !hasV4Settings(value.settings) ||
      (value.migrationFrom !== undefined && typeof value.migrationFrom !== "string")) {
      throw new Error("Invalid Home Cards recovery record");
    }
    return {
      settings: normalizeSettingsV4(value.settings),
      migrationFrom: value.migrationFrom,
      reviewedIncoming: value.reviewedIncoming,
    };
  }

  private saveSnapshot(settings: HomeCardsSettingsV4, migrationFrom?: string, reviewedIncoming?: unknown): RecoveryResult {
    try {
      const snapshot: RecoverySnapshot = { settings, migrationFrom, reviewedIncoming };
      this.local.saveLocalStorage(RECOVERY_KEY, snapshot);
      return { state: "ready", settings };
    } catch {
      return { state: "local-unavailable", settings };
    }
  }
}
