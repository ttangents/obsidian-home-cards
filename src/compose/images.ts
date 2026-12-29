/**
 * Ordered card pictures and the note metadata that controls their framing.
 * Vault sources are resolved first. Web sources are only prepared on opt-in
 * and never load anything until a card actually needs the fallback.
 */

import type { App, CachedMetadata, ReferenceCache, TAbstractFile, TFile } from "obsidian";
import { propertyValue } from "./conditions";
import { asStringList, firstValue, splitList } from "./values";

export const IMAGE_FILE = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

/** Strip a link's alias, size and heading: `a.png|300` → `a.png`. */
const bare = (link: string) => link.split("|")[0].split("#")[0].trim();

/**
 * The vault link in a property value: a wikilink or embed, a Markdown
 * link or image, or a plain path. Null for a web address, another URL
 * scheme, or a file that is not an image.
 */
export function imageLink(raw: unknown): string | null {
  const value: unknown = Array.isArray(raw) ? raw[0] : raw;
  const link = localLink(value);
  return link && IMAGE_FILE.test(link) ? link : null;
}

function localLink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let text = value.trim();
  const wiki = /^!?\[\[([^\]]+)\]\]$/.exec(text);
  const markdown = /^!?\[[^\]]*\]\(<?([^)>]+)>?\)$/.exec(text);
  if (wiki) text = wiki[1];
  else if (markdown) text = markdown[1];
  text = bare(text);
  try {
    text = decodeURI(text);
  } catch {
    return null;
  }
  return text && !/^(?:[a-z][a-z0-9+.-]*:|[\\/]{2})/i.test(text) ? text : null;
}

/** The link to a note's card image, or null when it names none. */
export function imageLinkFor(cache: CachedMetadata | null, properties: string, includeEmbeds = true): string | null {
  for (const key of splitList(properties)) {
    const link = imageLink(propertyValue(cache, key));
    if (link) return link;
  }
  if (!includeEmbeds) return null;
  for (const embed of cache?.embeds ?? []) {
    const link = bare(embed.link);
    if (IMAGE_FILE.test(link) && !/^[a-z][a-z0-9+.-]*:/i.test(link)) return link;
  }
  return null;
}

/** One picture, in the order the card tries it. */
export interface CardPicture {
  url: string;
  web?: true;
  /** Vault path and modification stamp. Only local pictures have a cache key. */
  cacheKey?: string;
  /** SVG or authored small picture: keep all of it in the frame. */
  whole: boolean;
  /** Vertical crop position as a percentage, if the note specifies one. */
  y?: number;
}

/** The note's appearance data for a picture frame with no picture. */
export interface PictureStandIn {
  icon: string;
  color: string;
}

/** The maximum authored width that counts as a small picture. */
export const SMALL_PICTURE_WIDTH = 120;

interface NoteEmbed {
  link: string;
  cover: boolean;
  small: boolean;
}

function embedPicture(embed: ReferenceCache): NoteEmbed | null {
  const link = imageLink(embed.link);
  if (!link) return null;
  const original = embed.original ?? "";
  const wiki = /^!\[\[([^\]]*)\]\]/.exec(original);
  const md = /^!\[([^\]]*)\]\(/.exec(original);
  const hints = wiki ? wiki[1].split("|").slice(1) : md ? md[1].split("|") : (embed.displayText ?? "").split("|");
  return { link, ...embedHints(hints) };
}

function embedHints(hints: readonly string[]): Omit<NoteEmbed, "link"> {
  const labels = hints.map((hint) => hint.trim().toLowerCase());
  const sized = labels.find((hint) => /^\d+(?:x\d+)?$/.test(hint));
  return {
    cover: labels.includes("cover"),
    small: sized !== undefined && Number.parseInt(sized, 10) <= SMALL_PICTURE_WIDTH,
  };
}

function cropY(cache: CachedMetadata | null): number | undefined {
  for (const key of ["banner_y", "banner-y"]) {
    const value = firstValue(propertyValue(cache, key)).trim();
    if (!/^[+-]?\d+(?:\.\d+)?%?$/.test(value)) continue;
    return Math.max(0, Math.min(100, Number.parseFloat(value)));
  }
  return undefined;
}

/** Only a color can affect a stand-in's fill. Icon names are passed to Obsidian's icon lookup. */
export function pictureStandIn(cache: CachedMetadata | null): PictureStandIn {
  const icon = firstValue(propertyValue(cache, "icon")).trim() || firstValue(propertyValue(cache, "banner_icon")).trim();
  const value = firstValue(propertyValue(cache, "color")).trim();
  const color = /^(?:#[0-9a-f]{3,8}|[a-z]+|(?:rgb|hsl)a?\([0-9.+,% /-]+\))$/i.test(value) ? value : "";
  return { icon, color };
}

interface FoundPicture {
  image: TFile;
  y: number | undefined;
  small: boolean;
}

function findPictures(
  app: App, file: TFile, cache: CachedMetadata | null, properties: string, includeEmbeds: boolean, followNotes: boolean
): FoundPicture[] {
  if (app.vault.getAbstractFileByPath(file.path) !== file) return [];
  const keys = splitList(properties);
  const found: FoundPicture[] = [];
  const seenPictures = new Set<string>();
  const seenNotes = new Set([file.path]);
  const position = cropY(cache);
  const add = (image: TFile, y: number | undefined, small = false) => {
    if (seenPictures.has(image.path)) return;
    seenPictures.add(image.path);
    found.push({ image, y, small });
  };
  const resolve = (link: string, from: TFile): TFile | null => {
    const target = app.metadataCache.getFirstLinkpathDest(link, from.path);
    return target && app.vault.getAbstractFileByPath(target.path) === target ? target : null;
  };
  const collect = (note: TFile, meta: CachedMetadata | null, follow: boolean): void => {
    const y = position ?? cropY(meta);
    for (const key of keys) {
      for (const raw of asStringList(propertyValue(meta, key))) {
        const link = follow ? localLink(raw) : imageLink(raw);
        if (!link) continue;
        const target = resolve(link, note);
        if (!target) continue;
        if (IMAGE_FILE.test(target.path)) add(target, y);
        else if (follow && target.extension === "md" && !seenNotes.has(target.path)) {
          seenNotes.add(target.path);
          collect(target, app.metadataCache.getFileCache(target), false);
        }
      }
    }
    if (!includeEmbeds) return;
    const covers: NoteEmbed[] = [];
    const ordinary: NoteEmbed[] = [];
    for (const cached of meta?.embeds ?? []) {
      const embed = embedPicture(cached);
      if (embed?.cover) covers.push(embed);
      else if (embed && !embed.small) ordinary.push(embed);
    }
    for (const embed of [...covers, ...ordinary]) {
      const target = resolve(embed.link, note);
      if (target && IMAGE_FILE.test(target.path)) add(target, y, embed.small);
    }
  };

  if (IMAGE_FILE.test(file.path)) add(file, position);
  else if (file.extension === "md") collect(file, cache, followNotes);
  return found;
}

/** Find local candidates in priority order, following at most one linked note per property. */
export function pictureCandidates(
  app: App, file: TFile, cache: CachedMetadata | null, properties: string, includeEmbeds = true
): CardPicture[] {
  return findPictures(app, file, cache, properties, includeEmbeds, true).map(({ image, y, small }) => ({
    url: app.vault.getResourcePath(image),
    cacheKey: `${image.stat.mtime}:${image.path}`,
    whole: small || /\.svg$/i.test(image.path),
    y,
  }));
}

export function propertyPictureFiles(app: App, note: TFile, cache: CachedMetadata | null, properties: string): TFile[] {
  if (note.extension !== "md") return [];
  return findPictures(app, note, cache, properties, false, false).map(({ image }) => image);
}

export function notePictureFiles(app: App, note: TFile, cache: CachedMetadata | null, properties: string): TFile[] {
  if (note.extension !== "md") return [];
  return findPictures(app, note, cache, properties, true, false).map(({ image }) => image);
}

export interface CardPictureSelection {
  pictures: readonly CardPicture[];
  /** Read the note only if no earlier candidate loads. */
  readWebEmbeds?: () => Promise<readonly CardPicture[]>;
}

interface PictureOptions {
  includeEmbeds: boolean;
  webImages: boolean;
}

/** The common picker for a Home section, a Bases view and the section preview. */
export function cardPictureSelection(
  app: App, file: TFile, cache: CachedMetadata | null, properties: string, options: PictureOptions
): CardPictureSelection {
  const pictures = pictureCandidates(app, file, cache, properties, options.includeEmbeds);
  if (!options.webImages || file.extension !== "md" || app.vault.getAbstractFileByPath(file.path) !== file) return { pictures };
  const y = cropY(cache);
  const seen = new Set<string>();
  for (const key of splitList(properties)) {
    for (const raw of asStringList(propertyValue(cache, key))) {
      const text = raw.trim();
      const picture = webPicture(MARKDOWN_PROPERTY.exec(text)?.[1] ?? text, y);
      if (!picture || seen.has(picture.url)) continue;
      seen.add(picture.url);
      pictures.push(picture);
    }
  }

  const sections = options.includeEmbeds && cache?.sections?.filter(({ type }) => BODY_SECTIONS.has(type));
  if (!sections || !sections.length) return { pictures };
  return { pictures, readWebEmbeds: () => webEmbedCandidates(app, file, sections, seen, y) };
}

/** Media sites are not picture sources. No video links are turned into thumbnails. */
const YOUTUBE_HOST = /(?:^|\.)(?:youtube\.com|youtu\.be|youtube-nocookie\.com|ytimg\.com)\.?$/i;

function webPicture(link: string, y: number | undefined, small = false): CardPicture | null {
  if (!/^https:\/\//i.test(link) || /[\s\\]/.test(link)) return null;
  try {
    const url = new URL(link);
    if (url.protocol !== "https:" || url.username || url.password || YOUTUBE_HOST.test(url.hostname)) return null;
    return { url: url.href, web: true, whole: small || /\.svg$/i.test(url.pathname), y };
  } catch {
    return null;
  }
}

const MARKDOWN_IMAGE = /!\[([^\]\r\n]*)\]\((?:<([^\r\n<>]+)>|((?:[^\s()<>]|\([^\s()<>]*\))+))(?:[ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*'))?[ \t]*\)/g;
const MARKDOWN_PROPERTY = /^!?\[[^\]\r\n]*\]\(<?([^\s<>]+?)>?\)$/;
const BODY_SECTIONS = new Set(["paragraph", "list", "blockquote", "callout", "table"]);
const MARKDOWN_LITERALS = /<!--[\s\S]*?(?:-->|$)|%%[\s\S]*?(?:%%|$)|(`+)[^`\r\n]*\1|\\!/g;

async function webEmbedCandidates(
  app: App, file: TFile, sections: NonNullable<CachedMetadata["sections"]>,
  properties: ReadonlySet<string>, y: number | undefined
): Promise<CardPicture[]> {
  if (app.vault.getAbstractFileByPath(file.path) !== file) return [];
  // Obsidian does not always index external embeds as links. Read eligible
  // Markdown sections only if the local and property pictures ran out.
  let content: string;
  try {
    content = await app.vault.cachedRead(file);
  } catch {
    return [];
  }
  if (app.vault.getAbstractFileByPath(file.path) !== file) return [];
  const covers: CardPicture[] = [];
  const ordinary: CardPicture[] = [];
  for (const { position } of sections) {
    const body = content.slice(position.start.offset, position.end.offset).replace(MARKDOWN_LITERALS, " ");
    for (const [, alt, angled, bare] of body.matchAll(MARKDOWN_IMAGE)) {
      const { cover, small } = embedHints(alt.split("|"));
      if (!cover && small) continue;
      const picture = webPicture(angled ?? bare, y, small);
      if (picture) (cover ? covers : ordinary).push(picture);
    }
  }
  const seen = new Set(properties);
  return [...covers, ...ordinary].filter(({ url }) => {
    if (seen.has(url)) return false;
    seen.add(url);
    return true;
  });
}

/**
 * Which of `count` stand-in pictures a note gets: the same one every time
 * for the same path, spread evenly over the folder (FNV-1a hash).
 */
export function standInIndex(path: string, count: number): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < path.length; i++) {
    hash ^= path.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % count;
}

/**
 * The stand-in pictures in `folder` and its subfolders, in path order,
 * for cards whose notes have no picture. Empty for a blank or missing folder.
 */
export function standInPictures(app: App, folder: string): (file: TFile) => CardPicture | undefined {
  const root = folder ? app.vault.getFolderByPath(folder) : null;
  const files: TFile[] = [];
  const walk = (node: TAbstractFile) => {
    if ("children" in node && Array.isArray(node.children)) {
      for (const child of node.children as TAbstractFile[]) walk(child);
    } else if (IMAGE_FILE.test(node.path)) {
      const image = app.vault.getFileByPath(node.path);
      if (image) files.push(image);
    }
  };
  if (root) walk(root);
  files.sort((a, b) => a.path.localeCompare(b.path));
  if (!files.length) return () => undefined;
  return (file) => {
    const image = files[standInIndex(file.path, files.length)];
    return {
      url: app.vault.getResourcePath(image),
      cacheKey: `${image.stat.mtime}:${image.path}`,
      whole: /\.svg$/i.test(image.path),
    };
  };
}
