/**
 * The fields a card shows in a Bases view: the properties chosen in the
 * base's Properties menu, in that order, under the names the base gives
 * them. Obsidian draws each value itself (see render/bases-view.ts); this
 * module decides which values appear and keeps their text for the view's
 * filter box.
 */

import type { BasesPropertyId } from "obsidian";

/** The parts of a Bases value this module reads. */
export interface BaseValue {
  toString(): string;
  isTruthy(): boolean;
}

/** One named value on a card. */
export interface CardField {
  /** The property's display name in the base. */
  name: string;
  /** The value as text, for filtering. */
  text: string;
  /** Draws the value the way Obsidian does. */
  render: (el: HTMLElement) => void;
}

/** File properties the card already shows: its title is the file name. */
const SHOWN_AS_TITLE: ReadonlySet<string> = new Set(["file.name", "file.basename"]);

/**
 * The card's fields, in the order the base lists its properties. A
 * property the note has no value for is left out, so cards show only
 * what each note says; a value that is false or zero still shows.
 */
export function baseFields<V extends BaseValue>(
  order: readonly BasesPropertyId[],
  displayName: (id: BasesPropertyId) => string,
  valueOf: (id: BasesPropertyId) => V | null,
  render: (value: V, el: HTMLElement) => void
): CardField[] {
  const fields: CardField[] = [];
  for (const id of order) {
    if (SHOWN_AS_TITLE.has(id)) continue;
    const value = valueOf(id);
    if (value === null) continue;
    const text = value.toString();
    // An empty value: no property, an empty text or an empty list.
    if (!value.isTruthy() && (text === "" || text === "null")) continue;
    fields.push({ name: displayName(id), text, render: (el) => render(value, el) });
  }
  return fields;
}
