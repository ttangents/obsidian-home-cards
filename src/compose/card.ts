/**
 * The card model: everything a renderer needs about one note, assembled
 * from metadata plus (optionally) one byte-range read for its dek.
 */

import type { CachedMetadata, TFile } from "obsidian";
import { leavesOutMissingPictures, type CardImage, type HomeCardsSettings, type SectionCardDesign } from "../settings/schema";
import type { CardField } from "./base-fields";
import { fieldLabel, fieldValue } from "./conditions";
import { pictureStandIn, type CardPicture, type CardPictureSelection, type PictureStandIn, IMAGE_FILE } from "./images";
import type { PictureUsers } from "./pictures";
import { formatField, projectFields } from "./projection";
import { tagsOf } from "./scope";
import { cleanTitle } from "./text";
import { firstValue, formatDate, frontmatterValue, parseDateLike } from "./values";

export interface CardItem extends CardPictureSelection {
  file: TFile;
  title: string;
  isPicture?: boolean;
  users?: PictureUsers;
  /** The named design and the information it can prioritize independently. */
  design?: SectionCardDesign;
  reason: string;
  underTitle: string;
  caption: string;
  /** The note's type property, verbatim; "" when it declares none. */
  rubric: string;
  /** Typify icon name for the type; "" when none applies. */
  icon: string;
  tags: string[];
  /**
   * Opening sentence. `null` means "not fetched": the renderer fills it
   * lazily as the card scrolls into view. "" means fetched and absent.
   */
  dek: string | null;
  /** Footer line: why the card is here, then its fields or the sort value, then the file size. */
  meta: string;
  /**
   * Named values drawn by Obsidian, shown in place of the footer line:
   * a Bases view's chosen properties (see base-fields.ts). Empty elsewhere.
   */
  fields: readonly CardField[];
  /** First picture known when the card is composed, before any deferred embeds. */
  image: string | null;
  standIn?: PictureStandIn;
  /** A picture from the stand-in folder, tried after every picture of the note's own. */
  fallbackPicture?: CardPicture;
  imageMode: CardImage;
  /**
   * What the section shows for images, whether or not this note has one.
   * A card without its own image keeps the place with a lettered tile, so
   * every card in a section lines up.
   */
  imageSlot: CardImage;
  /** Lowercased haystack for the view's filter box. */
  search: string;
}

/** Resolves a note's opening sentence. */
export type DekSource = (file: TFile) => Promise<string>;

/** Per-section inputs to card assembly, built once per compose. */
export interface CardContext {
  settings: HomeCardsSettings;
  /** The note's cached metadata; see VaultSnapshot.cacheOf. */
  cacheOf: (file: TFile) => CachedMetadata | null;
  /** The moment of the compose; dates on cards read from it. */
  now: Date;
  /** Frontmatter key whose value the default footer reports. */
  metaKey: string;
  /** The section's footer fields; empty keeps the default footer. */
  fields: readonly string[];
  image: CardImage;
  design?: SectionCardDesign;
  /** Finds a card's image; omitted where images are not offered. */
  imageUrl?: (file: TFile, cache: CachedMetadata | null) => string | null;
  /** Ordered vault pictures and the optional web fallback. */
  pictures?: (file: TFile, cache: CachedMetadata | null) => CardPictureSelection;
  /** A stand-in picture for a note with none of its own; see standInPictures. */
  fallbackPicture?: (file: TFile) => CardPicture | undefined;
  /** Typify icons by lowercase type; empty when the feature is off. */
  icons: ReadonlyMap<string, string>;
  /** Omit to leave deks `null` for the renderer to fill lazily. */
  deks?: DekSource;
}

function footer(ctx: CardContext, file: TFile, cache: CachedMetadata | null, rubric: string): string {
  const bits: string[] = [];
  if (ctx.fields.length) {
    bits.push(...projectFields(file, cache, ctx.fields, ctx.now));
  } else {
    const raw =
      firstValue(frontmatterValue(cache, ctx.metaKey)) || firstValue(frontmatterValue(cache, "date"));
    if (raw) {
      const date = parseDateLike(raw);
      // A non-date value that merely repeats the type label adds nothing.
      if (date) bits.push(formatDate(date));
      else if (raw !== rubric) bits.push(raw);
    }
  }
  if (ctx.settings.showFileSize) {
    bits.push(`${Math.max(1, Math.round(file.stat.size / 1024))} KB`);
  }
  return bits.join(" · ");
}

export async function buildCard(ctx: CardContext, file: TFile, lead?: string, title?: string, words?: string): Promise<CardItem> {
  const { settings } = ctx;
  const cache = ctx.cacheOf(file);
  const rubric = firstValue(frontmatterValue(cache, settings.typeProperty));
  const tags = settings.showTags
    ? [...new Set(tagsOf(cache).map((t) => t.trim()).filter(Boolean))].slice(0, settings.maxTags)
    : [];
  const reason = lead ?? "";
  const design = ctx.design;
  const showsSummary = file.extension === "md" && (!design || (design.design !== "row" && design.summaryLines > 0));
  const dek = !showsSummary ? "" : ctx.deks ? await ctx.deks(file) : null;
  const caption = footer(ctx, file, cache, rubric);
  const meta = [reason, caption].filter(Boolean).join(" · ");
  const underTitle = design?.underTitle
    ? formatField(design.underTitle, fieldValue(file, cache, design.underTitle), ctx.now, false)
    : "";
  const fields: CardField[] = [];
  for (const key of design?.propertiesShown ?? []) {
    const text = formatField(key, fieldValue(file, cache, key), ctx.now, false);
    if (text) {
      const label = fieldLabel(key);
      fields.push({ name: label.charAt(0).toUpperCase() + label.slice(1), text, render: (el) => { el.textContent = text; } });
    }
  }
  const isPicture = IMAGE_FILE.test(file.path);
  const slot = isPicture && ctx.design?.design === "row" ? "thumbnail" : ctx.image;
  const pictureSlot = slot !== "none" && Boolean(ctx.pictures || ctx.imageUrl);
  const legacyUrl = pictureSlot && !ctx.pictures ? ctx.imageUrl?.(file, cache) : null;
  const selection = pictureSlot ? ctx.pictures?.(file, cache) : undefined;
  const pictures = selection?.pictures ?? (legacyUrl ? [{ url: legacyUrl, whole: false }] : []);
  const standInAllowed = !design || !leavesOutMissingPictures(design);
  const fallbackPicture = pictureSlot && !pictures.length && standInAllowed ? ctx.fallbackPicture?.(file) : undefined;
  const image = pictures[0]?.url ?? fallbackPicture?.url ?? null;

  return {
    file,
    title: title ?? cleanTitle(file.basename, settings),
    isPicture,
    design,
    reason,
    underTitle,
    caption,
    rubric,
    icon: ctx.icons.get(rubric.toLowerCase()) ?? "",
    tags,
    dek,
    meta,
    fields,
    image,
    pictures,
    readWebEmbeds: selection?.readWebEmbeds,
    fallbackPicture,
    standIn: pictureSlot ? pictureStandIn(cache) : undefined,
    imageMode: image ? slot : "none",
    imageSlot: pictureSlot ? slot : "none",
    search: [title ?? "", file.basename, words ?? "", rubric, dek ?? "", meta, underTitle, ...fields.map((field) => field.text), ...tags].join(" ").toLowerCase(),
  };
}
