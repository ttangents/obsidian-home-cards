import type { App, TFile } from "obsidian";
import { isVaultNote } from "../vault-note";
import { blankSection, defaultPicturesCard, type HomeCardsSettings, type PictureKind, type SectionConfig } from "../settings/schema";
import { notePictureFiles, propertyPictureFiles } from "./images";
import type { Ranked } from "./rank";
import { cleanTitle } from "./text";
import type { VaultSnapshot } from "./vault";

const EVERY = Number.MAX_SAFE_INTEGER;
export const MENU_NOTES = 5;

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

export function pictureLead(file: TFile, uses = 1): string {
  return uses > 1 ? `${file.name} · ${uses} notes` : file.name;
}

type Names = (note: TFile, picture: TFile) => boolean;

function propertyNames(vault: VaultSnapshot, settings: HomeCardsSettings): Names {
  return (note, picture) =>
    propertyPictureFiles(vault.app, note, vault.cacheOf(note), settings.imageProperties).some((file) => file.path === picture.path);
}

function titled(file: TFile, notes: readonly TFile[], settings: HomeCardsSettings, names: Names, otherwise: string, alsoNamed: readonly TFile[] = []): Ranked {
  const words = [file.name, ...[...notes, ...alsoNamed].map((note) => cleanTitle(note.basename, settings))].join(" ");
  if (!notes.length) return { file, lead: otherwise, words };
  if (notes.length === 1) return { file, title: cleanTitle(notes[0].basename, settings), lead: pictureLead(file), words };
  const first = [...notes]
    .map((note) => ({ note, named: names(note, file) }))
    .sort((a, b) => Number(b.named) - Number(a.named) || b.note.stat.mtime - a.note.stat.mtime || collator.compare(a.note.path, b.note.path))[0].note;
  return { file, title: cleanTitle(first.basename, settings), lead: pictureLead(file, notes.length), words };
}

function newestFirst(entries: Iterable<Ranked>): Ranked[] {
  return [...entries].sort((a, b) => b.file.stat.ctime - a.file.stat.ctime || collator.compare(a.file.path, b.file.path));
}

function linkersOf(app: App, paths: ReadonlySet<string>): Map<string, TFile[]> {
  const found = new Map<string, TFile[]>();
  if (!paths.size) return found;
  for (const [source, targets] of Object.entries(app.metadataCache.resolvedLinks ?? {})) {
    const hits = Object.keys(targets ?? {}).filter((target) => paths.has(target));
    if (!hits.length) continue;
    const note = app.vault.getFileByPath(source);
    if (!isVaultNote(app, note)) continue;
    for (const target of hits) {
      const list = found.get(target);
      if (list) list.push(note);
      else found.set(target, [note]);
    }
  }
  return found;
}

interface Users {
  using: TFile[];
  linking: TFile[];
}

function usersOf(app: App, paths: ReadonlySet<string>, properties: string): Map<string, Users> {
  const found = new Map<string, Users>();
  if (!paths.size) return found;
  const entry = (path: string): Users => {
    let users = found.get(path);
    if (!users) found.set(path, (users = { using: [], linking: [] }));
    return users;
  };
  const pictures = new Map<string, Set<string>>();
  const picturesOf = (note: TFile): Set<string> => {
    let own = pictures.get(note.path);
    if (!own) {
      own = new Set(notePictureFiles(app, note, app.metadataCache.getFileCache(note), properties).map((file) => file.path));
      pictures.set(note.path, own);
    }
    return own;
  };
  for (const [path, notes] of linkersOf(app, paths)) {
    for (const note of notes) entry(path)[picturesOf(note).has(path) ? "using" : "linking"].push(note);
  }
  for (const note of app.vault.getMarkdownFiles()) {
    if (!isVaultNote(app, note)) continue;
    for (const image of propertyPictureFiles(app, note, app.metadataCache.getFileCache(note), properties)) {
      if (!paths.has(image.path)) continue;
      const users = entry(image.path);
      if (!users.using.includes(note)) users.using.push(note);
    }
  }
  return found;
}

export function rankPictures(vault: VaultSnapshot, cfg: SectionConfig & { kind: PictureKind }, settings: HomeCardsSettings): Ranked[] {
  const names = propertyNames(vault, settings);
  if (cfg.kind === "pictures") {
    const uses = usesIn(vault, vault.files, settings, new Set());
    const unused = new Set(vault.storedPictures().map((file) => file.path).filter((path) => !uses.has(path)));
    const users = usersOf(vault.app, unused, settings.imageProperties);
    const ranked: Ranked[] = [...uses.values()].map(({ file, notes }) => titled(file, notes, settings, names, ""));
    for (const file of vault.storedPictures()) {
      if (!unused.has(file.path)) continue;
      const { using, linking } = users.get(file.path) ?? { using: [], linking: [] };
      ranked.push(titled(file, using, settings, names, linking.length ? named(linking, settings, "Linked from") : "Not used in any note", linking));
    }
    return newestFirst(ranked);
  }
  const note = vault.fileAt(cfg.note);
  if (!isVaultNote(vault.app, note)) return [];
  const own = notePictureFiles(vault.app, note, vault.cacheOf(note), settings.imageProperties);
  if (cfg.kind === "pictures-in-note") {
    const users = usersOf(vault.app, new Set(own.map((file) => file.path)), settings.imageProperties);
    return own.map((file) => {
      const others = (users.get(file.path)?.using ?? []).filter((other) => other.path !== note.path);
      const card = titled(file, others, settings, names, "In this note", [note]);
      if (!card.title) return card;
      const more = others.length > 1 ? ` and ${others.length - 1} more` : "";
      return { ...card, lead: `Also in ${card.title}${more} · ${file.name}` };
    });
  }
  const linked = [...(vault.links().out.get(note.path) ?? [])]
    .map((path) => vault.fileAt(path))
    .filter((file): file is TFile => isVaultNote(vault.app, file) && file.path !== note.path);
  const uses = usesIn(vault, linked, settings, new Set(own.map((file) => file.path)));
  return newestFirst([...uses.values()].map(({ file, notes }) => titled(file, notes, settings, names, "")));
}

export function pictureUsers(app: App, picture: TFile, properties: string): TFile[] {
  const users = usersOf(app, new Set([picture.path]), properties).get(picture.path);
  const newest = (notes: TFile[]) => [...notes].sort((a, b) => b.stat.mtime - a.stat.mtime || collator.compare(a.path, b.path));
  return users ? [...newest(users.using), ...newest(users.linking)] : [];
}
