import type { TFile } from "obsidian";
import { TODAY_DUE_PROPERTY, type HomeCardsSettings, type SectionConfig } from "../settings/schema";
import { asDate, dayStart, propertyValue, startOfDay } from "./conditions";
import { continueWorking } from "./continue";
import type { Ranked } from "./rank";
import { dailyShuffle, forgottenNotes } from "./rediscover";
import type { VaultSnapshot } from "./vault";

/** The first matching reason owns a note. The caller already applied section filters and snoozes. */
export function rankToday(
  vault: VaultSnapshot, pool: readonly TFile[], cfg: SectionConfig, settings: HomeCardsSettings
): Ranked[] {
  const now = vault.now;
  const today = startOfDay(now);
  const yesterday = dayStart(now, -1);
  const tomorrow = dayStart(now, 1);
  const dueKey = cfg.todayDateProperty?.trim() || TODAY_DUE_PROPERTY;
  const ranked: Ranked[] = [];
  const seen = new Set<string>();
  const add = (file: TFile, lead: string) => {
    if (seen.has(file.path)) return;
    seen.add(file.path);
    ranked.push({ file, lead });
  };

  const due = pool.flatMap((file) => {
    const date = asDate(propertyValue(vault.cacheOf(file), dueKey));
    const at = date?.getTime();
    return at !== undefined && at < tomorrow ? [{ file, at }] : [];
  }).sort((a, b) => a.at - b.at);
  for (const { file, at } of due) add(file, at < today ? "Overdue" : "Due today");

  for (const { file } of continueWorking(vault, pool)) add(file, "Continue working");

  const created = pool.filter(({ stat }) => stat.ctime >= yesterday && stat.ctime <= now.getTime())
    .sort((a, b) => b.stat.ctime - a.stat.ctime);
  for (const file of created) add(file, file.stat.ctime < today ? "Created yesterday" : "Created today");

  const quiet = new Set(settings.marks.quiet);
  const forgotten = forgottenNotes(pool, now, settings.rediscoverMonths)
    .filter(({ path }) => !seen.has(path) && !quiet.has(path));
  const [pick] = dailyShuffle(forgotten, now, cfg.id);
  if (pick) add(pick, "Rediscover");

  return ranked;
}
