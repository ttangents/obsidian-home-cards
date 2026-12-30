/**
 * Card and section DOM. Pure functions of their inputs: no view instance,
 * no plugin handle, so the home view and the Bases view produce the same
 * markup from the same model.
 */

import { Keymap, setIcon, setTooltip, type PaneType, type TFile } from "obsidian";
import type { CardField } from "../compose/base-fields";
import type { CardItem } from "../compose/card";
import { SMALL_PICTURE_WIDTH, type CardPicture } from "../compose/images";
import { leavesOutMissingPictures, type HomeCardsSettings, type SectionCardDesign, type SectionKind } from "../settings/schema";

import type { PictureUsers } from "../compose/pictures";
import type { PictureShapes } from "../compose/picture-shapes";
import type { PictureLoader } from "./picture-loader";

export type CardOptions = Pick<HomeCardsSettings, "showGlyph" | "showRubric" | "showDeks"> & {
  pictureLoader?: PictureLoader;
  pictureShapes?: PictureShapes;
  staggered?: boolean;
  canLoadWebPictures?: () => boolean;
};

/** What a card does when used; render/actions.ts supplies the real ones. */
export interface CardActions {
  /** Open the note in place, or where Obsidian's modifier rules say. */
  open: (file: TFile, where: PaneType | false) => void;
  /** Show the note's context menu; the context says which section the card is in. */
  menu?: (file: TFile, evt: MouseEvent, context: CardMenuContext) => void;
  /** Hover preview: told when the pointer enters and leaves a card. */
  hover?: HoverTracker;
}

/** Where a card's menu was opened, so it can offer what fits there. */
export interface CardMenuContext {
  sectionKind?: SectionKind;
  /** Other sections on the page that can take the card, with the change each makes. */
  moves?: readonly SectionMove[];
  pictureUsers?: PictureUsers;
}

/** A section a card can move to: its heading, the change in words, and the change itself. */
export interface SectionMove {
  title: string;
  change: string;
  run: (file: TFile) => void;
}

/**
 * The card being dragged, if any. Browsers hide a drag's data until the
 * drop, so the drop targets read the source from here while it moves.
 */
let dragging: { path: string; sectionId: string } | null = null;

/** Our own drag type: a drop target accepts only Home Cards cards. */
const DRAG_TYPE = "application/x-home-cards-note";

/** Follows the card under the pointer; see render/actions.ts. */
export interface HoverTracker {
  enter: (file: TFile, el: HTMLElement, evt: MouseEvent) => void;
  leave: (el: HTMLElement) => void;
  /** Show the preview for a card without the pointer, as from the keyboard. */
  preview: (file: TFile, el: HTMLElement) => void;
}

const NO_DEK = "No opening sentence.";

/** Where Obsidian's modifier rules send an open: in place, a tab, a split or a window. */
export function paneFor(evt: MouseEvent | KeyboardEvent): PaneType | false {
  const where = Keymap.isModEvent(evt);
  return where === true ? "tab" : where;
}

/** Try the known pictures before reading the note for an optional web embed. */
function renderImage(
  anchor: HTMLElement, card: CardItem, opts: CardOptions, mount: () => HTMLImageElement, onExhausted: () => void,
  onShape?: (ratio: number) => void
): void {
  if (!card.pictures.length && !card.readWebEmbeds && !card.fallbackPicture) return;
  const loader = opts.pictureLoader;
  let pictures = card.pictures.values();
  let read = card.readWebEmbeds;
  // The stand-in folder's picture comes last, once the note's own are spent.
  let fallback = card.fallbackPicture;
  let image: HTMLImageElement | undefined;
  const canLoadWeb = () => opts.canLoadWebPictures?.() === true;
  const defer = (target: HTMLElement, request: () => void) => {
    if (loader) loader.defer(target, request);
    else request();
  };
  const fallBack = (): boolean => {
    const candidate = fallback;
    if (!candidate) return false;
    fallback = undefined;
    start(candidate);
    return true;
  };
  const exhausted = () => {
    if (fallBack()) return;
    if (!image) return;
    image.remove();
    onExhausted();
  };
  const start = (candidate: CardPicture) => {
    if (candidate.web && !canLoadWeb()) {
      if (fallBack()) return;
      if (image) exhausted();
      else onExhausted();
      return;
    }
    const target = image ??= mount();
    target.toggleClass("is-whole-picture", candidate.whole);
    target.addClass("hc-picture-pending");
    if (candidate.y === undefined) target.style.removeProperty("--_hc-picture-position");
    else target.style.setProperty("--_hc-picture-position", "center " + candidate.y + "%");
    target.onload = () => {
      target.removeClass("hc-picture-pending");
      target.toggleClass("is-whole-picture", candidate.whole || (target.naturalWidth > 0 && target.naturalWidth <= SMALL_PICTURE_WIDTH));
      if (!target.isConnected) return;
      opts.pictureShapes?.remember(candidate.cacheKey, target.naturalWidth, target.naturalHeight);
      const ratio = target.naturalWidth / target.naturalHeight;
      if (Number.isFinite(ratio) && ratio > 0) onShape?.(ratio);
    };
    target.onerror = next;
    defer(target, () => {
      if (candidate.web) {
        if (!target.isConnected || !canLoadWeb()) {
          exhausted();
          return;
        }
        target.referrerPolicy = "no-referrer";
      }
      target.src = candidate.url;
    });
  };
  const next = () => {
    const candidate = pictures.next().value;
    if (candidate) {
      start(candidate);
      return;
    }
    const readEmbeds = read;
    read = undefined;
    if (!readEmbeds || !canLoadWeb()) {
      exhausted();
      return;
    }
    defer(anchor, () => {
      if (!anchor.isConnected || !canLoadWeb()) {
        exhausted();
        return;
      }
      void readEmbeds().then((embeds) => {
        if (!anchor.isConnected || !canLoadWeb()) {
          exhausted();
          return;
        }
        pictures = embeds.values();
        next();
      }, exhausted);
    });
  };
  next();
}

function pictureImage(parent: HTMLElement, cls: string, opts: CardOptions): HTMLImageElement {
  return parent.createEl("img", {
    cls, attr: { alt: "", loading: opts.pictureLoader ? "eager" : "lazy", decoding: "async", draggable: "false" },
  });
}

/** The note's icon or initial, with its optional tint. */
function standIn(parent: HTMLElement, card: CardItem, cls: string): HTMLElement {
  const tile = parent.createSpan({ cls, attr: { "aria-hidden": "true" } });
  const icon = card.standIn?.icon || card.icon;
  if (icon) setIcon(tile, icon);
  if (!tile.firstElementChild) {
    tile.setText(/\p{Extended_Pictographic}/u.test(icon) && Array.from(icon).length <= 8
      ? icon : Array.from(card.title)[0]?.toUpperCase() ?? "");
  }
  const color = card.standIn?.color;
  if (color && CSS.supports("color", color)) tile.style.setProperty("--_hc-picture-tint", color);
  return tile;
}

function renderMedia(head: HTMLElement, card: CardItem, opts: CardOptions): void {
  const showTile = () => standIn(head, card, "hc-thumb is-tile");
  const tile = card.pictures.length || card.fallbackPicture ? undefined : showTile();
  renderImage(head, card, opts, () => {
    tile?.remove();
    return pictureImage(head, "hc-thumb", opts);
  }, showTile);
}

function renderRowThumb(el: HTMLElement, card: CardItem, opts: CardOptions): void {
  if (!card.pictures.length) return;
  el.addClass("is-picture");
  renderImage(el, card, opts, () => {
    const image = pictureImage(el, "hc-row-thumb", opts);
    el.prepend(image);
    return image;
  }, () => el.removeClass("is-picture"));
}

function renderGlyph(head: HTMLElement, card: CardItem): HTMLElement {
  const glyph = head.createSpan({ cls: "hc-glyph", attr: { "aria-hidden": "true" } });
  if (card.icon) {
    setIcon(glyph, card.icon);
    // setIcon is silent on an unknown name; confirm it drew something.
    if (glyph.firstElementChild) {
      glyph.addClass("has-icon");
      return glyph;
    }
  }
  glyph.setText(card.title.charAt(0).toUpperCase());
  return glyph;
}

/**
 * Type badge first, then tags: one wrapping row of one element, so the
 * two share a baseline. Omitted entirely when there is nothing to show.
 */
function renderPills(parent: HTMLElement, card: CardItem, opts: CardOptions): void {
  const type = opts.showRubric ? card.rubric : "";
  if (!type && !card.tags.length) return;
  const pills = parent.createDiv({ cls: "hc-pills" });
  if (type) pills.createSpan({ cls: "hc-pill is-type", text: type });
  for (const t of card.tags) pills.createSpan({ cls: "hc-pill is-tag", text: t });
}

function renderDek(el: HTMLElement, card: CardItem): void {
  if (card.dek === null) {
    // Not fetched yet: tag the element for the lazy filler.
    const dek = el.createEl("p", { cls: "hc-dek" });
    dek.dataset.hcDekPath = card.file.path;
    dek.dataset.hcPending = "";
    return;
  }
  el.createEl("p", {
    cls: card.dek ? "hc-dek" : "hc-dek is-empty",
    text: card.dek || NO_DEK,
  });
}

/** Controls inside a drawn value that act on their own, not as part of the card. */
const OWN_CONTROLS = "a, input, button, select, textarea";

/**
 * A Bases card's chosen properties, one to a line: the name, then the
 * value as Obsidian draws it. A link or checkbox in a value does what it
 * does in Bases, without also opening the card's note.
 */
function renderFields(el: HTMLElement, fields: readonly CardField[]): void {
  const list = el.createEl("dl", { cls: "hc-fields" });
  for (const field of fields) {
    const row = list.createDiv({ cls: "hc-field" });
    row.createEl("dt", { text: field.name });
    field.render(row.createEl("dd"));
  }
  const own = (evt: Event) => {
    if (evt.target instanceof Element && evt.target.closest(OWN_CONTROLS)) evt.stopPropagation();
  };
  list.addEventListener("click", own);
  list.addEventListener("auxclick", own);
  list.addEventListener("keydown", own);
}

/** Fill a lazily rendered dek, in the same voice the eager path uses. */
export function settleDek(el: HTMLElement, dek: string): void {
  delete el.dataset.hcPending;
  el.toggleClass("is-empty", !dek);
  el.closest(".hc-card")?.toggleClass("no-dek", !dek);
  el.setText(dek || NO_DEK);
}

/** Draw the same card content in a view or a section editor preview. */
export function renderCardPreview(parent: HTMLElement, card: CardItem, opts: CardOptions): HTMLElement {
  const design = card.design?.design ?? "summary";
  const el = parent.createEl("article", { cls: "hc-card hc-designed" });
  el.dataset.design = design;
  if (card.design) {
    el.dataset.pictureFit = card.design.pictureFit;
    el.dataset.pictureShape = card.design.pictureShape;
    if (design === "poster") el.dataset.posterCaption = card.design.posterCaption;
    el.style.setProperty("--_hc-dek-lines", String(card.design.summaryLines));
  }
  const copy = el.createDiv({ cls: "hc-design-copy" });
  const head = copy.createDiv({ cls: "hc-card-head" });
  head.createEl("h3", { cls: "hc-title", text: card.title });
  if (card.reason) copy.createEl("p", { cls: "hc-design-reason", text: card.reason });
  else if (card.caption) copy.createEl("p", { cls: "hc-design-reason hc-row-caption", text: card.caption });

  const picture = card.imageSlot !== "none";
  if (design === "summary" && picture) {
    el.addClass("has-thumb");
    renderMedia(copy, card, opts);
  } else if (design === "summary" && !card.design && opts.showGlyph) {
    el.addClass("has-glyph");
    renderGlyph(head, card);
  }
  if (picture && (design === "cover" || design === "poster")) renderCover(el, card, design, opts);
  if (card.isPicture) renderRowThumb(el, card, opts);

  const showsSummary = card.design ? card.design.summaryLines > 0 : opts.showDeks;
  if (design === "row") {
    drawCardFields(el, copy, card.fields);
    return el;
  }
  if (design === "poster") {
    if (!card.reason) {
      const extra = card.underTitle || card.fields[0]?.text || card.caption;
      if (extra) copy.createEl("p", { cls: "hc-design-reason hc-poster-detail", text: extra });
      else if (showsSummary && card.dek !== "") renderDek(copy, card);
    }
    return el;
  }

  if (card.underTitle) copy.createEl("p", { cls: "hc-under-title", text: card.underTitle });
  if (!drawCardFields(el, copy, card.fields) && card.caption) {
    copy.createEl("footer", { cls: "hc-foot", text: card.caption });
  }
  renderPills(copy, card, opts);
  if (showsSummary) renderDek(copy, card);
  return el;
}

function drawCardFields(card: HTMLElement, copy: HTMLElement, fields: readonly CardField[]): boolean {
  if (!fields.length) return false;
  card.addClass("has-fields");
  renderFields(copy, fields);
  return true;
}

/** A deferred embed gets a frame when its address is known, before it loads. */
function renderCover(el: HTMLElement, card: CardItem, design: "cover" | "poster", opts: CardOptions): void {
  let cover: HTMLElement | undefined;
  let tile: HTMLElement | undefined;
  let started = false;
  const frame = () => {
    el.addClass("has-cover");
    return cover ??= el.createDiv({ cls: "hc-cover" });
  };
  // A remembered shape sizes the frame before loading; a first load corrects it in place.
  const shaped = opts.staggered || card.design?.pictureFit === "whole";
  const applyShape = (ratio: number) => {
    if (!shaped) return;
    const property = opts.staggered ? "--_hc-staggered-picture-ratio" : "--_hc-cover-ratio";
    if (el.style.getPropertyValue(property) !== String(ratio)) el.style.setProperty(property, String(ratio));
  };
  // A section can be set to leave a card without a picture of its own unpictured.
  const leaveOut = card.design ? leavesOutMissingPictures(card.design) : false;
  const missing = () => {
    if ((design === "poster" && !opts.staggered) || leaveOut) {
      cover?.remove();
      el.removeClass("has-cover");
      return;
    }
    const target = frame();
    if (!opts.staggered || !started) {
      target.addClass("is-placeholder");
      el.addClass("has-cover-placeholder");
    }
    tile = standIn(target, card, "hc-cover-stand-in");
  };

  if (!card.pictures.length && !card.fallbackPicture && design === "cover") missing();
  renderImage(el, card, opts, () => {
    const target = frame();
    tile?.remove();
    target.removeClass("is-placeholder");
    el.removeClass("has-cover-placeholder");
    started = true;
    const ratio = opts.pictureShapes?.get((card.pictures[0] ?? card.fallbackPicture)?.cacheKey);
    if (ratio !== undefined) applyShape(ratio);
    return pictureImage(target, "", opts);
  }, missing, applyShape);
}

function renderCard(
  parent: HTMLElement,
  card: CardItem,
  opts: CardOptions,
  actions: CardActions,
  context: CardMenuContext,
  dragFrom: string | null
): HTMLElement {
  const el = renderCardPreview(parent, card, opts);
  el.dataset.search = card.search;
  el.dataset.hcPath = card.file.path;
  el.tabIndex = 0;
  el.setAttr("aria-label", [card.title, card.reason || card.caption].filter(Boolean).join(". "));

  const go = (evt: MouseEvent | KeyboardEvent) => actions.open(card.file, paneFor(evt));
  el.addEventListener("click", go);
  // A middle click opens a new tab, as it does on a link.
  el.addEventListener("auxclick", (evt) => {
    if (evt.button === 1) actions.open(card.file, "tab");
  });
  // Enter opens. Space belongs to the page's keys (preview); see keyboard.ts.
  el.addEventListener("keydown", (evt) => {
    if (evt.key !== "Enter") return;
    evt.preventDefault();
    go(evt);
  });
  const { menu, hover } = actions;
  if (menu) {
    el.addEventListener("contextmenu", (evt) => {
      evt.preventDefault();
      menu(card.file, evt, card.users ? { ...context, pictureUsers: card.users } : context);
    });
  }
  if (dragFrom !== null) {
    el.draggable = true;
    el.addEventListener("dragstart", (evt) => {
      dragging = { path: card.file.path, sectionId: dragFrom };
      // A wikilink as plain text, so a card dropped into a note links it.
      evt.dataTransfer?.setData("text/plain", `[[${card.file.basename}]]`);
      evt.dataTransfer?.setData(DRAG_TYPE, card.file.path);
      el.addClass("is-dragging");
    });
    el.addEventListener("dragend", () => {
      dragging = null;
      el.removeClass("is-dragging");
    });
  }
  if (hover) {
    // mouseenter, not mouseover: one event per visit to the card, not one
    // per child element the pointer crosses.
    el.addEventListener("mouseenter", (evt) => hover.enter(card.file, el, evt));
    el.addEventListener("mouseleave", () => hover.leave(el));
  }
  return el;
}

export interface SectionOptions {
  layout?: SectionCardDesign["layout"];
  /** Shown in place of the grid when the section has no cards. */
  emptyText?: string;
  /**
   * The heading's count when cards are drawn later in batches (see
   * appendCards); by default the number of cards given.
   */
  count?: number;
  /** Held-back cards, rendered hidden after the visible ones. */
  more?: readonly CardItem[];
  /**
   * Cards are held back for See more but drawn later (see appendCards),
   * so the section needs its See more row from the start.
   */
  heldBack?: boolean;
  /** Makes the heading fold the section; called with the new state. */
  fold?: { collapsed: boolean; onToggle: (collapsed: boolean) => void };
  /**
   * Adds "See more" and "Show fewer" under the cards. The caller decides
   * which cards and buttons show (see the home view's applyFilter).
   */
  paging?: { more: () => void; fewer: () => void };
  /** Handed to the card menu: the kind of section the cards are in. */
  menuContext?: CardMenuContext;
  /** Adds a + to the heading that creates a note belonging here. */
  create?: { tooltip: string; run: (evt: MouseEvent) => void };
  /** Lets cards be dragged out; the id tells a drop where they came from. */
  dragId?: string;
  /** Accepts dropped cards, making the stated change to each. */
  drop?: { hint: string; run: (path: string, fromSection: string) => void };
  /**
   * Styling hooks: the source's kind as `data-kind`, and the section's
   * custom classes. Both are part of the documented styling contract;
   * see docs/STYLING.md.
   */
  style?: { kind: string; classes: readonly string[] };
}

/**
 * One titled section of cards. A blank title draws no heading row (an
 * ungrouped Bases result).
 *
 * Every card, held back or not, carries `data-hc-index`; the caller
 * decides which show (see the home view's paint), so filtering can reach
 * held-back cards too.
 */
export function renderSection(
  parent: HTMLElement,
  title: string,
  cards: readonly CardItem[],
  opts: CardOptions,
  actions: CardActions,
  options: SectionOptions = {}
): HTMLElement {
  const { emptyText = "", more = [], heldBack = false, count = cards.length, fold, paging, menuContext = {}, create, dragId, drop, style, layout = "grid" } = options;
  const staggered = layout === "staggered-columns";
  const section = parent.createDiv({ cls: "hc-section" });
  if (style) {
    section.dataset.kind = style.kind;
    section.addClasses([...style.classes]);
  }
  section.dataset.hcVisible = String(cards.length);

  if (title) renderHead(section, title, count, fold, create);
  if (drop && dragId) acceptDrops(section, dragId, drop);

  if (!cards.length && !more.length && emptyText) {
    section.createDiv({ cls: "hc-empty", text: emptyText });
    return section;
  }
  const grid = section.createDiv({ cls: "hc-grid" });
  if (staggered) grid.addClass("hc-staggered");
  if (layout === "shelf") grid.addClass("hc-shelf");
  const cardOptions = { ...opts, staggered };
  [...cards, ...more].forEach((card, i) => {
    renderCard(grid, card, cardOptions, actions, menuContext, dragId ?? null).dataset.hcIndex = String(i);
  });
  markRowGrid(grid);
  if ((more.length || heldBack) && paging) {
    const row = section.createDiv({ cls: "hc-more-row" });
    pagingButton(row, "hc-more", "See more", "chevron-down", paging.more);
    pagingButton(row, "hc-less", "Show fewer", "chevron-up", paging.fewer);
  }
  return section;
}

/**
 * Draw cards at the end of a section rendered earlier, numbering them on
 * from `first`. Returns the new cards.
 */
export function appendCards(
  section: HTMLElement,
  cards: readonly CardItem[],
  opts: CardOptions,
  actions: CardActions,
  first: number,
  menuContext: CardMenuContext = {},
  dragFrom: string | null = null
): HTMLElement[] {
  const grid = section.querySelector<HTMLElement>(":scope > .hc-grid") ?? section.createDiv({ cls: "hc-grid" });
  // Drawn off the page first: if a card fails to draw, none of these
  // reach the page, so drawing them again later doubles nothing.
  const staging = createDiv({ cls: "hc-grid" });
  const cardOptions = { ...opts, staggered: grid.hasClass("hc-staggered") };
  const els = cards.map((card, i) => {
    const el = renderCard(staging, card, cardOptions, actions, menuContext, dragFrom);
    el.dataset.hcIndex = String(first + i);
    return el;
  });
  const end = grid.querySelector(":scope > .hc-show-more-row");
  if (end) end.before(...els);
  else grid.append(...els);
  markRowGrid(grid);
  return els;
}

/** A grid of Row cards lays out as a list (75-card-designs.css); a class, not :has. */
function markRowGrid(grid: HTMLElement): void {
  if (!grid.hasClass("hc-row-grid") && grid.querySelector(':scope > .hc-designed[data-design="row"]')) grid.addClass("hc-row-grid");
}

/**
 * "Show more cards", where drawing stops while a section has cards still
 * to draw (D36). They are drawn on their own as the reader nears the
 * button; the button draws them at once, for keyboard, screen reader and
 * touch. Placed right after the section's cards.
 */
export function showMoreButton(section: HTMLElement, run: () => void, rearm: () => void): HTMLElement {
  const row = createDiv({ cls: "hc-show-more-row" });
  const btn = row.createEl("button", { cls: "hc-show-more" });
  setIcon(btn.createSpan({ cls: "hc-more-icon" }), "chevrons-down");
  btn.createSpan({ text: "Show more cards" });
  btn.addEventListener("click", run);
  // While the button has focus, loading waits for it (see holdsFocus), so
  // it is not drawn away from under the reader; on leaving, loading resumes.
  btn.addEventListener("blur", rearm);
  const grid = section.querySelector(":scope > .hc-grid");
  if (grid?.hasClass("hc-shelf")) grid.append(row);
  else if (grid) grid.after(row);
  else section.append(row);
  return row;
}

/** Whether a Show more cards row holds keyboard focus, when loading waits for the reader. */
export function holdsFocus(row: Element): boolean {
  return row.contains(row.ownerDocument.activeElement);
}

/** A region a screen reader reads out politely, for what the view just did. */
export function liveRegion(parent: HTMLElement): HTMLElement {
  return parent.createDiv({ cls: "hc-live", attr: { "aria-live": "polite", role: "status" } });
}

/** After "Show more cards": focus the first new card and say how many came. */
export function afterShowMore(drawn: readonly HTMLElement[], live: HTMLElement | null): void {
  if (!drawn.length) return;
  drawn[0].focus();
  drawn[0].scrollIntoView({ block: "nearest" });
  live?.setText(drawn.length === 1 ? "1 more card shown." : `${drawn.length} more cards shown.`);
}

function pagingButton(row: HTMLElement, cls: string, text: string, icon: string, run: () => void): void {
  const btn = row.createEl("button", { cls });
  setIcon(btn.createSpan({ cls: "hc-more-icon" }), icon);
  btn.createSpan({ text });
  btn.addEventListener("click", run);
}

/**
 * The heading row: title, card count and, for a foldable section, the
 * fold chevron. The whole row toggles the fold; the chevron is the
 * keyboard-reachable control and carries the state for screen readers.
 */
function renderHead(
  section: HTMLElement,
  title: string,
  count: number,
  fold: SectionOptions["fold"],
  create: SectionOptions["create"]
): void {
  const head = section.createDiv({ cls: "hc-section-head" });
  head.createEl("h2", { text: title });
  head.createSpan({ cls: "hc-count", text: String(count) });
  if (create) {
    const add = head.createEl("button", { cls: "hc-create clickable-icon" });
    setIcon(add, "plus");
    setTooltip(add, create.tooltip, { placement: "top" });
    add.addEventListener("click", (evt) => {
      // The heading folds the section; the + only creates.
      evt.stopPropagation();
      create.run(evt);
    });
  }
  if (!fold) return;

  head.addClass("is-foldable");
  const toggle = head.createEl("button", { cls: "hc-fold clickable-icon" });
  setIcon(toggle, "chevron-down");
  const paint = (collapsed: boolean) => {
    section.toggleClass("is-collapsed", collapsed);
    toggle.setAttr("aria-expanded", String(!collapsed));
    toggle.setAttr("aria-label", `${collapsed ? "Expand" : "Collapse"} ${title}`);
    setTooltip(toggle, collapsed ? "Expand section" : "Collapse section", { placement: "left" });
  };
  paint(fold.collapsed);
  head.addEventListener("click", () => {
    const collapsed = !section.hasClass("is-collapsed");
    paint(collapsed);
    fold.onToggle(collapsed);
  });
}

/**
 * Make a section a drop target for cards from other sections. While a
 * card is over it, the section shows the change a drop would make; a
 * card from this same section, or anything that is not a card, is not
 * accepted.
 */
function acceptDrops(section: HTMLElement, sectionId: string, drop: NonNullable<SectionOptions["drop"]>): void {
  const accepts = (evt: DragEvent) =>
    dragging !== null && dragging.sectionId !== sectionId && (evt.dataTransfer?.types.includes(DRAG_TYPE) ?? false);
  let hint: HTMLElement | null = null;
  const clear = () => {
    section.removeClass("is-drop-target");
    hint?.remove();
    hint = null;
  };
  section.addEventListener("dragover", (evt) => {
    if (!accepts(evt)) return;
    evt.preventDefault();
    if (evt.dataTransfer) evt.dataTransfer.dropEffect = "move";
    if (!hint) {
      section.addClass("is-drop-target");
      hint = section.createDiv({ cls: "hc-drop-hint", text: drop.hint });
      section.find(".hc-section-head")?.after(hint);
    }
  });
  section.addEventListener("dragleave", (evt) => {
    if (!section.contains(evt.relatedTarget as Node | null)) clear();
  });
  section.addEventListener("drop", (evt) => {
    const from = dragging;
    clear();
    if (!from || !accepts(evt)) return;
    evt.preventDefault();
    drop.run(from.path, from.sectionId);
  });
  section.addEventListener("dragend", clear);
}
