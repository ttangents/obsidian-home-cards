import type { App, TFile } from "obsidian";
import { isVaultNote } from "../vault-note";
import { blankSection, defaultPicturesCard, type HomeCardsSettings, type PictureKind, type SectionConfig } from "../settings/schema";
import { notePictureFiles } from "./images";
import type { Ranked } from "./rank";
import { cleanTitle } from "./text";
import type { VaultSnapshot } from "./vault";

const EVERY = Number.MAX_SAFE_INTEGER;
const MENU_NOTES = 5;

const collator = new Intl.Collator(undefined, { numeric: true });

export function pictureSections(note: string | undefined, settings: HomeCardsSettings): SectionConfig[] {
  const card = settings.picturesCard ?? defaultPicturesCard();
  const section = (id: string, kind: PictureKind) =>
    blankSection({ id, kind, note: note ?? "", count: EVERY, card: { ...card, propertiesShown: [...card.propertiesShown] } });
  if (!note) return [section("pictures", "pictures")];
  return [section("pictures-note", "pictures-in-note"), section("pictures-linked", "pictures-linked")];
}

interface Uses {
  file: TFile;
  notes: TFile[];
}

function usesIn(vault: VaultSnapshot, notes: readonly TFile[], settings: HomeCardsSettings, skip: ReadonlySet<string>): Map<string, Uses> {
  const uses = new Map<string, Uses>();
  for (const note of notes) {
    for (const file of notePictureFiles(vault.app, note, vault.cacheOf(note), settings.imageProperties)) {
      if (skip.has(file.path)) continue;
      const entry = uses.get(file.path);
      if (entry) entry.notes.push(note);
      else uses.set(file.path, { file, notes: [note] });
    }
  }
  return uses;
}

function named(notes: readonly TFile[], settings: HomeCardsSettings, prefix: string): string {
  const latest = [...notes].sort((a, b) => b.stat.mtime - a.stat.mtime || collator.compare(a.path, b.path));
  const first = `${prefix} ${cleanTitle(latest[0].basename, settings)}`;
  return latest.length === 1 ? first : `${first} and ${latest.length - 1} more`;
}

function newestFirst(entries: Iterable<Ranked>): Ranked[] {
  return [...entries].sort((a, b) => b.file.stat.ctime - a.file.stat.ctime || collator.compare(a.file.path, b.file.path));
}

function linkersOf(app: App, paths: ReadonlySet<string>): Map<string, TFile[]> {
  const found = new Map<string, TFile[]>();
  if (!paths.size) return found;
  for (const [source, targets] of Object.entries(app.metadataCache.resolvedLinks ?? {})) {
    const note = app.vault.getFileByPath(source);
    if (!isVaultNote(app, note)) continue;
    for (const target of Object.keys(targets ?? {})) {
      if (!paths.has(target)) continue;
      const list = found.get(target);
      if (list) list.push(note);
      else found.set(target, [note]);
    }
  }
  return found;
}

export function rankPictures(vault: VaultSnapshot, cfg: SectionConfig & { kind: PictureKind }, settings: HomeCardsSettings): Ranked[] {
  if (cfg.kind === "pictures") {
    const uses = usesIn(vault, vault.files, settings, new Set());
    const unused = new Set(vault.storedPictures().map((file) => file.path).filter((path) => !uses.has(path)));
    const linkers = linkersOf(vault.app, unused);
    const ranked: Ranked[] = [...uses.values()].map(({ file, notes }) => ({ file, lead: named(notes, settings, "In") }));
    for (const file of vault.storedPictures()) {
      if (!unused.has(file.path)) continue;
      const notes = linkers.get(file.path);
      ranked.push({ file, lead: notes?.length ? named(notes, settings, "Linked from") : "Not used in any note" });
    }
    return newestFirst(ranked);
  }
  const note = vault.fileAt(cfg.note);
  if (!isVaultNote(vault.app, note)) return [];
  const own = notePictureFiles(vault.app, note, vault.cacheOf(note), settings.imageProperties);
  if (cfg.kind === "pictures-in-note") {
    const linkers = linkersOf(vault.app, new Set(own.map((file) => file.path)));
    return own.map((file) => {
      const others = (linkers.get(file.path) ?? []).filter((other) => other.path !== note.path);
      return { file, lead: others.length ? named(others, settings, "Also in") : "In this note" };
    });
  }
  const linked = [...(vault.links().out.get(note.path) ?? [])]
    .map((path) => vault.fileAt(path))
    .filter((file): file is TFile => isVaultNote(vault.app, file) && file.path !== note.path);
  const uses = usesIn(vault, linked, settings, new Set(own.map((file) => file.path)));
  return newestFirst([...uses.values()].map(({ file, notes }) => ({ file, lead: named(notes, settings, "In") })));
}

export function pictureUsers(app: App, picture: TFile): TFile[] {
  const notes = linkersOf(app, new Set([picture.path])).get(picture.path) ?? [];
  return notes.sort((a, b) => collator.compare(a.basename, b.basename) || collator.compare(a.path, b.path)).slice(0, MENU_NOTES);
}
