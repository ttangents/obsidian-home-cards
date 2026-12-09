/**
 * Keys on a Home Cards page, through the view's own key scope, which
 * Obsidian makes active only while the page has focus:
 *
 *   / focuses the filter box
 *   j or ↓, k or ↑  next or previous card (↓ and ↑ follow the grid's columns)
 *   ← →             previous or next card
 *
 * Moving passes over a "Show more cards" button where a section's
 * drawing stops (D36), in page order: Enter or Space presses it.
 *   Enter           open the card (with Cmd or Ctrl: a new tab; see paneFor)
 *   Space           preview the card, through Page Preview
 *   p               pin or unpin the card
 *
 * Typing in the filter box is left alone: a key there types.
 */

import type { Scope } from "obsidian";

export interface CardKeyActions {
  focusSearch(): void;
  preview(card: HTMLElement): void;
  togglePin(path: string): void;
}

type Direction = "next" | "prev" | "down" | "up";

/** What the keys move between: cards and Show more cards buttons. */
const STOPS = ".hc-card, .hc-show-more";

/** Stops a reader can see now: not filtered out, not inside a folded section. */
function visibleCards(root: HTMLElement): HTMLElement[] {
  return root.findAll(STOPS).filter((el) => !el.hasClass("is-hidden") && el.offsetParent !== null);
}

function isLayoutStop(el: HTMLElement | null, selector: string): boolean {
  const parent = el?.parentElement;
  const grid = parent?.matches(".hc-show-more-row") ? parent.closest(".hc-shelf") ?? parent.previousElementSibling : parent;
  return grid?.matches(selector) === true &&
    grid.closest(".home-cards")?.getAttribute("data-view") === "grid";
}

/** The card to move to: in page order, or the nearest in the row below or above. */
export function nextCard(cards: readonly HTMLElement[], from: HTMLElement | null, dir: Direction): HTMLElement | null {
  if (!cards.length) return null;
  const at = from ? cards.indexOf(from) : -1;
  if (at < 0) return cards[0];
  const readingOrder = isLayoutStop(from, ".hc-staggered, .hc-shelf");
  if (dir === "next" || (readingOrder && dir === "down")) return cards[Math.min(at + 1, cards.length - 1)];
  if (dir === "prev" || (readingOrder && dir === "up")) return cards[Math.max(at - 1, 0)];
  const box = from?.getBoundingClientRect();
  if (!box) return null;
  const centre = (r: DOMRect) => r.left + r.width / 2;
  const rows = cards
    .filter((c) => c !== from)
    .map((c) => ({ c, r: c.getBoundingClientRect() }))
    .filter(({ r }) => (dir === "down" ? r.top >= box.bottom - 2 : r.bottom <= box.top + 2));
  if (!rows.length) return from;
  // The nearest row first, then the card closest to the same column.
  const edge = dir === "down" ? Math.min(...rows.map(({ r }) => r.top)) : Math.max(...rows.map(({ r }) => r.bottom));
  const row = rows.filter(({ r }) => Math.abs((dir === "down" ? r.top : r.bottom) - edge) < 2);
  row.sort((a, b) => Math.abs(centre(a.r) - centre(box)) - Math.abs(centre(b.r) - centre(box)));
  return row[0]?.c ?? from;
}

const MOVEMENT: Readonly<Partial<Record<string, Direction>>> = {
  j: "next", k: "prev", ArrowRight: "next", ArrowLeft: "prev", ArrowDown: "down", ArrowUp: "up",
};

function moveFocus(root: HTMLElement, from: HTMLElement | null, dir: Direction): void {
  const target = nextCard(visibleCards(root), from, dir);
  target?.focus();
  target?.scrollIntoView({ block: "nearest" });
}

/** Bases has no Home Cards key scope. Handle navigation from its staggered cards and batch buttons. */
export function handleStaggeredKeys(root: HTMLElement, evt: KeyboardEvent): void {
  if (evt.defaultPrevented || evt.isComposing || evt.metaKey || evt.ctrlKey || evt.altKey || evt.shiftKey) return;
  const dir = MOVEMENT[evt.key];
  const from = evt.target;
  if (!dir || !(from instanceof HTMLElement) || !from.matches(STOPS) || !isLayoutStop(from, ".hc-staggered")) return;
  evt.preventDefault();
  evt.stopPropagation();
  moveFocus(root, from, dir);
}

/** Register the page's keys in its scope. */
export function registerCardKeys(scope: Scope, root: () => HTMLElement | null, actions: CardKeyActions): void {
  const typing = (evt: KeyboardEvent) =>
    evt.target instanceof HTMLInputElement || evt.target instanceof HTMLTextAreaElement;
  const focused = (): HTMLElement | null => {
    const el = root()?.ownerDocument.activeElement;
    return el instanceof HTMLElement && el.hasClass("hc-card") ? el : null;
  };
  const at = (): HTMLElement | null => {
    const el = root()?.ownerDocument.activeElement;
    return el instanceof HTMLElement && el.matches(STOPS) ? el : null;
  };
  const move = (dir: Direction) => (evt: KeyboardEvent) => {
    const body = root();
    if (typing(evt) || !body) return true;
    moveFocus(body, at(), dir);
    return false;
  };
  scope.register([], "/", (evt) => {
    if (typing(evt)) return true;
    actions.focusSearch();
    return false;
  });
  for (const [key, dir] of Object.entries(MOVEMENT)) if (dir) scope.register([], key, move(dir));
  scope.register([], " ", (evt) => {
    const card = focused();
    if (typing(evt) || !card) return true;
    actions.preview(card);
    return false;
  });
  scope.register([], "p", (evt) => {
    const path = focused()?.dataset.hcPath;
    if (typing(evt) || !path) return true;
    actions.togglePin(path);
    return false;
  });
}
