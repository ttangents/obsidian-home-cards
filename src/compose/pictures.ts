import type { App, TFile } from "obsidian";
import { isVaultNote } from "../vault-note";
import { blankSection, defaultPicturesCard, type HomeCardsSettings, type PictureKind, type SectionConfig } from "../settings/schema";
import { notePictureFiles, propertyPictureFiles } from "./images";
import type { Ranked } from "./rank";
import { cleanTitle } from "./text";
import { propertyPictureUsers, type VaultSnapshot } from "./vault";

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
  const named = new Map<string, ReadonlySet<string>>();
  return (note, picture) => {
    let paths = named.get(note.path);
    if (!paths) {
      paths = new Set(propertyPictureFiles(vault.app, note, vault.cacheOf(note), settings.imageProperties).map((file) => file.path));
      named.set(note.path, paths);
    }
    return paths.has(picture.path);
  };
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

export interface PictureUsers {
  using: readonly TFile[];
  linking: readonly TFile[];
}

const NO_USERS: PictureUsers = { using: [], linking: [] };

function usersOf(
  app: App, paths: ReadonlySet<string>, properties: string, named: ReadonlyMap<string, readonly TFile[]>, uses: ReadonlyMap<string, Uses> = new Map()
): Map<string, PictureUsers> {
  const found = new Map<string, { using: Set<TFile>; linking: TFile[] }>();
  const entry = (path: string) => {
    let users = found.get(path);
    if (!users) found.set(path, (users = { using: new Set(), linking: [] }));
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
    const users = entry(path);
    for (const note of notes) {
      if (picturesOf(note).has(path)) users.using.add(note);
      else users.linking.push(note);
    }
  }
  for (const path of paths) {
    for (const note of [...(uses.get(path)?.notes ?? []), ...(named.get(path) ?? [])]) entry(path).using.add(note);
  }
  return new Map([...found].map(([path, { using, linking }]) => [path, { using: [...using], linking }]));
}

function usersFrom(app: App, paths: ReadonlySet<string>, uses: ReadonlyMap<string, Uses>): Map<string, PictureUsers> {
  const linkers = linkersOf(app, paths);
  return new Map([...paths].map((path) => {
    const using = uses.get(path)?.notes ?? [];
    const known = new Set(using);
    return [path, { using, linking: (linkers.get(path) ?? []).filter((note) => !known.has(note)) }];
  }));
}

export function rankPictures(vault: VaultSnapshot, cfg: SectionConfig & { kind: PictureKind }, settings: HomeCardsSettings): Ranked[] {
  const { app } = vault;
  const properties = settings.imageProperties;
  const names = propertyNames(vault, settings);
  const usersAcrossVault = (paths: ReadonlySet<string>, uses: ReadonlyMap<string, Uses>): Map<string, PictureUsers> =>
    paths.size ? usersOf(app, paths, properties, vault.propertyPictureUsers(properties), uses) : new Map<string, PictureUsers>();
  if (cfg.kind === "pictures") {
    const uses = usesIn(vault, vault.files, settings, new Set());
    const unused = vault.storedPictures().filter((file) => !uses.has(file.path));
    const paths = new Set([...uses.keys(), ...unused.map((file) => file.path)]);
    const users = vault.whole ? usersFrom(app, paths, uses) : usersAcrossVault(paths, uses);
    const ranked: Ranked[] = [...uses.values()].map(({ file, notes }) =>
      ({ ...titled(file, notes, settings, names, ""), users: users.get(file.path) ?? NO_USERS }));
    for (const file of unused) {
      const own = users.get(file.path) ?? NO_USERS;
      const { using, linking } = own;
      ranked.push({ ...titled(file, using, settings, names, linking.length ? named(linking, settings, "Linked from") : "Not used in any note", linking), users: own });
    }
    return newestFirst(ranked);
  }
  const note = vault.fileAt(cfg.note);
  if (!isVaultNote(app, note)) return [];
  const own = notePictureFiles(app, note, vault.cacheOf(note), properties);
  if (cfg.kind === "pictures-in-note") {
    const users = usersAcrossVault(new Set(own.map((file) => file.path)), new Map(own.map((file) => [file.path, { file, notes: [note] }])));
    return own.map((file) => {
      const all = users.get(file.path) ?? NO_USERS;
      const others = all.using.filter((other) => other.path !== note.path);
      const card = { ...titled(file, others, settings, names, "In this note", [note]), users: all };
      if (!card.title) return card;
      const more = others.length > 1 ? ` and ${others.length - 1} more` : "";
      return { ...card, lead: `Also in ${card.title}${more} · ${file.name}` };
    });
  }
  const linked = [...(vault.links().out.get(note.path) ?? [])]
    .map((path) => vault.fileAt(path))
    .filter((file): file is TFile => isVaultNote(app, file) && file.path !== note.path);
  const uses = usesIn(vault, linked, settings, new Set(own.map((file) => file.path)));
  const users = usersAcrossVault(new Set(uses.keys()), uses);
  return newestFirst([...uses.values()].map(({ file, notes }) =>
    ({ ...titled(file, notes, settings, names, ""), users: users.get(file.path) ?? NO_USERS })));
}

export function pictureUsers(app: App, picture: TFile, properties: string, known?: PictureUsers): TFile[] {
  const users = known ?? usersOf(app, new Set([picture.path]), properties, propertyPictureUsers(app, properties)).get(picture.path) ?? NO_USERS;
  const newest = (notes: readonly TFile[]) => notes
    .filter((note) => isVaultNote(app, note))
    .sort((a, b) => b.stat.mtime - a.stat.mtime || collator.compare(a.path, b.path));
  return [...newest(users.using), ...newest(users.linking)];
}
