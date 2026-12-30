/**
 * The Home cards Bases view's own options, as the reader set them in the
 * view's options menu, and the groups the reader folded.
 *
 * Bases stores the options in the `.base` file; this view only reads
 * them, and never writes the base. Folds are this device's state, so
 * they live in Obsidian's local storage, not in the base.
 *
 * Pure: the caller reads the config and the storage.
 */

import type { BasesAllOptions, BasesViewConfig } from "obsidian";
import { cardDefaultsOf, migrateSectionCardDesign } from "../settings/normalize";
import {
  CARD_DESIGNS,
  CARD_PICTURE_FITS,
  CARD_PICTURE_SHAPES,
  WITHOUT_PICTURE_CHOICES,
  POSTER_CAPTIONS,
  isChoice,
  offersStaggeredColumns,
  GRID_LAYOUTS,
  PICTURE_SOURCES,
  type CardImage,
  type HomeCardsSettings,
  type SectionCardDesign,
} from "../settings/schema";

export const BASES_LAYOUTS = [
  { id: "grid", label: "Grid" },
  { id: "rows", label: "Rows" },
] as const;
export type BasesLayout = (typeof BASES_LAYOUTS)[number]["id"];

/** The picture choices, worded for the options menu. */
export const BASES_IMAGES = [
  { id: "none", label: "None" },
  { id: "thumbnail", label: "Small" },
  { id: "cover", label: "Across the top" },
] as const satisfies readonly { id: CardImage; label: string }[];

export interface BasesViewOptions {
  layout: BasesLayout;
  image: CardImage;
  /** The note property that names the picture; null for the plugin's own picture properties. */
  imageProperty: string | null;
}

const pick = <Id extends string>(choices: readonly { id: Id }[], value: unknown, fallback: Id): Id =>
  choices.find((c) => c.id === value)?.id ?? fallback;

/**
 * The view's options from the stored values. A value this version does
 * not know, perhaps written by a later one, falls back to the default
 * and is left as it is in the base.
 */
export function readBasesOptions(get: (key: string) => unknown, imagePropertyId: string | null): BasesViewOptions {
  const name = imagePropertyId?.startsWith("note.") ? imagePropertyId.slice("note.".length) : "";
  return {
    layout: pick(BASES_LAYOUTS, get("layout"), "grid"),
    image: pick(BASES_IMAGES, get("image"), "none"),
    imageProperty: name || null,
  };
}

/** The part of a view's config the options are read from. */
export type OptionsSource = Pick<BasesViewConfig, "get" | "getAsPropertyId">;

/** The view's options as the reader set them in the base. */
export function viewOptions(config: OptionsSource): BasesViewOptions {
  return readBasesOptions((key) => config.get(key), config.getAsPropertyId("imageProperty"));
}

const labels = (choices: readonly { id: string; label: string }[]) =>
  Object.fromEntries(choices.map((c) => [c.id, c.label]));

/**
 * The options Bases shows in this view's options menu. The picture
 * property is hidden while the view shows no pictures.
 */
export function basesOptionsMenu(config: OptionsSource): BasesAllOptions[] {
  return [
    { type: "dropdown", key: "layout", displayName: "Layout", default: "grid", options: labels(BASES_LAYOUTS) },
    { type: "dropdown", key: "image", displayName: "Picture", default: "none", options: labels(BASES_IMAGES) },
    {
      type: "property",
      key: "imageProperty",
      displayName: "Picture property",
      placeholder: "Automatic",
      filter: (id) => id.startsWith("note."),
      shouldHide: () => viewOptions(config).image === "none",
    },
  ];
}

/** The named design chosen in Bases, or the design implied by its older options. */
export function basesCardDesign(config: OptionsSource, settings: HomeCardsSettings): SectionCardDesign {
  const { layout, image } = viewOptions(config);
  const old = migrateSectionCardDesign({ image, fields: [] }, settings);
  const design = config.get("design");
  if (!isChoice(CARD_DESIGNS, design)) return layout === "rows" ? { ...old, design: "row" } : old;
  return {
    ...old,
    design,
    // Keep the original layout key for older views, including legacy Rows.
    layout: offersStaggeredColumns(design) ? pick(GRID_LAYOUTS, config.get("cardLayout"), "grid") : old.layout,
    summaryLines: cardDefaultsOf(settings).summaryLines,
    picture: pick(PICTURE_SOURCES, config.get("pictureSource"), "automatic"),
    pictureFit: pick(CARD_PICTURE_FITS, config.get("pictureFit"), old.pictureFit),
    pictureShape: pick(CARD_PICTURE_SHAPES, config.get("pictureShape"), old.pictureShape),
    withoutPicture: pick(WITHOUT_PICTURE_CHOICES, config.get("withoutPicture"), old.withoutPicture),
    posterCaption: pick(POSTER_CAPTIONS, config.get("posterCaption"), old.posterCaption),
  };
}

/** The current menu keeps the earlier controls available for an existing view's design. */
export function basesDesignMenu(config: OptionsSource): BasesAllOptions[] {
  const [layout, picture, property] = basesOptionsMenu(config);
  const design = () => {
    const key = config.get("design");
    return isChoice(CARD_DESIGNS, key) ? key : null;
  };
  const hasLayoutChoice = () => {
    const choice = design();
    return choice !== null && offersStaggeredColumns(choice);
  };
  const showsPicture = () => design() !== "row" && config.get("pictureSource") !== "none";
  return [
    { type: "dropdown", key: "design", displayName: "Card design", default: "",
      options: { "": "From earlier options", ...labels(CARD_DESIGNS) } },
    { ...layout, shouldHide: () => design() !== null },
    { type: "dropdown", key: "cardLayout", displayName: "Layout", default: "grid",
      options: labels(GRID_LAYOUTS), shouldHide: () => !hasLayoutChoice() },
    { type: "dropdown", key: "posterCaption", displayName: "Caption style", default: "frosted",
      options: labels(POSTER_CAPTIONS), shouldHide: () => design() !== "poster" || !showsPicture() },
    { ...picture, shouldHide: () => design() !== null },
    { type: "dropdown", key: "pictureSource", displayName: "Picture", default: "automatic",
      options: labels(PICTURE_SOURCES), shouldHide: () => design() === null || design() === "row" },
    { ...property, shouldHide: () => design() === null ? viewOptions(config).image === "none" : !showsPicture() },
    { type: "dropdown", key: "pictureFit", displayName: "Picture fit", default: "crop",
      options: labels(CARD_PICTURE_FITS), shouldHide: () => design() === null || !showsPicture() },
    { type: "dropdown", key: "pictureShape", displayName: "Frame shape", default: "wide",
      options: labels(CARD_PICTURE_SHAPES), shouldHide: () => !showsPicture() || !hasLayoutChoice() || config.get("pictureFit") === "whole" || config.get("cardLayout") === "staggered-columns" },
    { type: "dropdown", key: "withoutPicture", displayName: "Cards without a picture", default: "stand-in",
      options: labels(WITHOUT_PICTURE_CHOICES), shouldHide: () => !showsPicture() || !hasLayoutChoice() },
  ];
}

/** Folded groups kept at most; the oldest go first. */
export const BASES_FOLDS_MAX = 500;

/**
 * The key a group's fold is stored under: where the base is shown (the
 * `.base` file, or the note that embeds it), the view's name and the group.
 */
export function basesFoldKey(place: string, view: string, group: string): string {
  return JSON.stringify([place, view, group]);
}

/** The fold keys after folding or unfolding one; the newest last, at most `max`. */
export function toggleFold(keys: readonly string[], key: string, folded: boolean, max = BASES_FOLDS_MAX): string[] {
  const rest = keys.filter((k) => k !== key);
  if (folded) rest.push(key);
  return rest.slice(Math.max(0, rest.length - max));
}
