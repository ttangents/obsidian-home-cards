/**
 * Which of a page's cards are drawn (D36). A page prepares every card
 * its sections can reveal, so the filter can search them, but draws
 * only cards the reader is shown: on opening, at most one batch across
 * the page, in page order; then more as the reader nears them. A filter
 * draws only the cards that match, so one match far down a section does
 * not draw the cards above it.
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
 * The positions of the cards a section shows now, in order. A folded
 * section shows none, unless a filter is open, which opens every fold.
 */
export function wantedCards(search: readonly string[], limit: number, collapsed: boolean, query: string): number[] {
  if (!query && collapsed) return [];
  return shownCards(search, limit, query).flatMap((on, i) => (on ? [i] : []));
}

/**
 * Which of each section's wanted cards to draw now: the budget, spent
 * in page order. `wants` holds each section's undrawn wanted cards.
 */
export function firstDraw(wants: readonly (readonly number[])[], budget = BATCH_SIZE): number[][] {
  let left = budget;
  return wants.map((want) => {
    const take = want.slice(0, Math.max(0, left));
    left -= take.length;
    return take;
  });
}

/** Split sorted positions into runs of consecutive ones, as [first, length]. */
export function runs(positions: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const p of positions) {
    const last = out[out.length - 1];
    if (last && last[0] + last[1] === p) last[1]++;
    else out.push([p, 1]);
  }
  return out;
}
