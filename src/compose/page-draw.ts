/**
 * Which of a page's cards are drawn (D36). A page prepares every card
 * its sections can reveal, so the filter can search them, but draws
 * only those the reader can see: before the reader scrolls, at most one
 * batch across the page, in page order. Each section's cards are drawn
 * from its first, so a section always holds a prefix of its cards.
 *
 * Pure: the caller keeps the cards and draws them.
 */

import { BATCH_SIZE } from "./batches";

/**
 * Which cards a section shows now. Unfiltered: its first `limit` cards,
 * the section's count plus what See more revealed. Filtered: the cards
 * whose search text holds the query, held back or not.
 */
export function shownCards(search: readonly string[], limit: number, query: string): boolean[] {
  return search.map((text, i) => (query ? text.includes(query) : i < limit));
}

/**
 * How many of a section's cards must be drawn for what it shows now: up
 * to its last shown card. A folded section shows none, unless a filter
 * is open, which opens every fold.
 */
export function wantedCards(search: readonly string[], limit: number, collapsed: boolean, query: string): number {
  if (!query) return collapsed ? 0 : Math.min(limit, search.length);
  const shown = shownCards(search, limit, query);
  return shown.lastIndexOf(true) + 1;
}

/** How many cards each section draws before the reader scrolls: the budget, spent in page order. */
export function firstDraw(wants: readonly number[], budget = BATCH_SIZE): number[] {
  let left = budget;
  return wants.map((want) => {
    const take = Math.min(want, left);
    left -= take;
    return take;
  });
}
