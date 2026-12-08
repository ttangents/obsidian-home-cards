/**
 * The stored version for a save: 0 for absent settings or a legacy
 * settings object without a version, "unreadable" for a malformed
 * settings record or version.
 */
export function versionForSave(stored: unknown): number | "unreadable" {
  if (stored === null || stored === undefined) return 0;
  if (typeof stored !== "object" || Array.isArray(stored)) return "unreadable";
  if (!("version" in stored)) return 0;
  const version = stored.version;
  return typeof version === "number" && Number.isInteger(version) && version >= 0 ? version : "unreadable";
}

/** Match a fresh read against the exact file the caller previously inspected. */
export function settingsFileIdentity(stored: unknown): string {
  return JSON.stringify(stored ?? null);
}
