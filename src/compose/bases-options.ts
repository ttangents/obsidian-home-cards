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

import type { CardImage } from "../settings/schema";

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
