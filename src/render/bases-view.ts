/**
 * "Home cards" as a Bases view type.
 *
 * The query (filters, formulas, sort, groupBy, limit) stays in Bases;
 * this view draws the result as cards, one section per group. A query can
 * return any number of entries, so cards are built and drawn in batches
 * as the reader scrolls (D36), and deks load lazily as cards approach the
 * viewport, through the plugin's shared dek cache.
 *
 * The view's own options (layout and picture) are offered in the view's
 * options menu and only read here: opening a base never writes it. Folded
 * groups are remembered on this device, in Obsidian's local storage.
 */

import {
  BasesView,
  FileView,
  setIcon,
  type App,
  type BasesEntry,
  type BasesPropertyId,
  type EventRef,
  type HoverParent,
  type Plugin,
  type QueryController,
} from "obsidian";
import { baseFields } from "../compose/base-fields";
import { basesFoldKey, basesOptionsMenu, toggleFold, viewOptions } from "../compose/bases-options";
import { BatchLoader } from "../compose/batches";
import { imageUrlFor } from "../compose/vault";
import { buildCard, type CardContext, type CardItem } from "../compose/card";
import type { DekCache } from "../compose/dek-cache";
import type { SettingsAccess } from "../settings/store";
import { applyAppearance } from "./appearance";
import { cardActions, type MarkActions } from "./actions";
import type { BackgroundStore } from "./backgrounds";
import type { TypifyIcons } from "./legacy-typify";
import { appendCards, renderSection, settleDek, type CardActions } from "./card";
import { dekObserver } from "./lazy-deks";

export const BASES_VIEW_ID = "home-cards";

/** Where this device remembers folded groups; see compose/bases-options.ts. */
const FOLDS_KEY = "home-cards-bases-folds";

/** What the Bases view uses from the rest of the plugin; main.ts supplies it. */
export interface BasesServices {
  store: SettingsAccess;
  marks: MarkActions;
  backgrounds: BackgroundStore;
  dekCache: DekCache;
  icons: TypifyIcons;
  /** Subscribe to redraw requests; the view passes the result to `registerEvent`. */
  onRefresh(callback: () => void): EventRef;
}

class HomeCardsBasesView extends BasesView {
  readonly type = BASES_VIEW_ID;
  /** Our own element inside the container Bases hands us. */
  private readonly root: HTMLElement;
  /** Invalidates async renders that land after newer data or an unload. */
  private generation = 0;
  /**
   * Whether the reader has scrolled since the view opened. Until then the
   * view keeps to its first batch (D36), and a batch the sentinel asks
   * for waits in `pendingLoad`.
   */
  private scrolled = false;
  private pendingLoad: (() => void) | null = null;
  /** Stops this render's batches and observers; replaced on every render. */
  private stopRender: (() => void) | null = null;
  /** Holds the hover preview Obsidian opens for a card. */
  private readonly hover: HoverParent = { hoverPopover: null };
  private readonly actions: CardActions;

  constructor(
    controller: QueryController,
    containerEl: HTMLElement,
    private readonly services: BasesServices,
    app: App
  ) {
    super(controller);
    this.root = containerEl.createDiv({ cls: "hc-in-bases" });
    this.actions = cardActions(app, this, this.hover, BASES_VIEW_ID, services.marks);
    // Scroll events do not bubble; Bases scrolls an ancestor, so listen
    // on the document while capturing.
    this.registerDomEvent(
      containerEl.doc,
      "scroll",
      () => {
        this.scrolled = true;
        const load = this.pendingLoad;
        this.pendingLoad = null;
        load?.();
      },
      { capture: true, passive: true }
    );
    // Settings edits redraw the view; the Component releases the handler.
    // Bases fills `data` only once the query first runs, which for a base
    // in a background tab can come after a settings edit.
    this.registerEvent(
      services.onRefresh(() => {
        if (this.hasData()) this.onDataUpdated();
      })
    );
  }

  onunload(): void {
    this.generation++;
    this.stopRendering();
    this.root.remove();
  }

  /**
   * Bases calls this on every query re-run and replaces `this.data`
   * wholesale, so the view keeps nothing from a previous run.
   */
  onDataUpdated(): void {
    const token = ++this.generation;
    this.stopRendering();

    // onDataUpdated is synchronous by contract. The async tail checks
    // the token after every await and catches its own failures, so an
    // error never surfaces as an unhandled rejection inside Bases.
    this.render(token).catch((err) => {
      console.error("Home Cards: Bases render failed", err);
      if (token !== this.generation) return;
      this.root.empty();
      this.root.createDiv({
        cls: "hc-empty",
        text: "Could not render this view. See the console for details.",
      });
    });
  }

  /** Whether Bases has delivered a query result yet. */
  private hasData(): boolean {
    return (this.data as typeof this.data | undefined) !== undefined;
  }

  private async render(token: number): Promise<void> {
    if (!this.hasData()) return;
    const { app, services } = this;
    const settings = services.store.settings;
    const order = this.config.getOrder();
    const options = viewOptions(this.config);
    const pictures = options.imageProperty ?? settings.imageProperties;

    // No dek source: deks stay null and fill in on scroll.
    const ctx: CardContext = {
      settings,
      cacheOf: (f) => app.metadataCache.getFileCache(f),
      now: new Date(),
      metaKey: "date",
      fields: [],
      image: options.image,
      imageUrl: (file, cache) => imageUrlFor(app, file, cache, pictures),
      icons: await services.icons.for(settings),
    };
    // A newer render may have started while the icons loaded.
    if (token !== this.generation) return;
    const groups = this.data.groupedData.map((group) => ({
      title: group.hasKey() ? (group.key?.toString() ?? "") : "",
      entries: group.entries,
    }));

    // Sections are drawn off-page with the first batch, then swapped in
    // at once, so an earlier result stays on screen until then.
    const frame = createDiv();
    // Folds are remembered per base file. With no file found, as in a
    // hover preview, they are not: unrelated views would share them.
    const place = this.place();
    const folded = new Set(place ? this.folds() : []);
    const sections = groups.map(({ title, entries }, g) => {
      const key = basesFoldKey(place, this.config.name, title);
      return renderSection(frame, title, [], settings, this.actions, {
        count: entries.length,
        fold: {
          collapsed: folded.has(key),
          onToggle: (collapsed) => {
            if (place) this.rememberFold(key, collapsed);
            // Opening a group is the reader asking for its cards.
            if (!collapsed) void this.openGroup(g, sections[g], loader, token, sentinel, more);
          },
        },
      });
    });
    const deks = dekObserver((path, el) => {
      const file = app.vault.getFileByPath(path);
      if (!file) return;
      void services.dekCache.get(app, file, services.store.settings).then((dek) => {
        if (token === this.generation) settleDek(el, dek);
      });
    });
    const loader = new BatchLoader(
      groups,
      async (entry: BasesEntry) => this.withFields(await buildCard(ctx, entry.file), entry, order),
      (group, first, cards) => {
        for (const el of appendCards(sections[group], cards, settings, this.actions, first)) deks.watch(el);
      },
      (group) => sections[group].hasClass("is-collapsed")
    );
    const sentinel = frame.createDiv({ cls: "hc-batch-sentinel" });
    const more = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        const load = () => void this.loadMore(loader, token, sentinel, more);
        if (this.scrolled) load();
        else this.pendingLoad = load;
      },
      // Build one screen ahead, as deks load.
      { root: null, rootMargin: "100% 0px" }
    );
    this.stopRender = () => {
      this.pendingLoad = null;
      loader.cancel();
      more.disconnect();
      deks.dispose();
    };

    await loader.next();
    if (token !== this.generation) return;

    const root = this.root;
    root.empty();
    applyAppearance(root, settings, services.backgrounds);
    root.dataset.view = options.layout;
    this.renderBar(root);
    root.append(...Array.from(frame.childNodes));
    if (loader.more) more.observe(sentinel);
    // A view drawn whole in its first batch needs no sentinel; one with
    // folded groups keeps it for when they open.
    else if (loader.done) sentinel.remove();
  }

  /**
   * The next batch, when the sentinel below the cards comes within a
   * screen. Observing afresh after each batch asks again whether the
   * sentinel, now lower, is still that close.
   */
  private async loadMore(loader: BatchLoader<BasesEntry, CardItem>, token: number, sentinel: HTMLElement, more: IntersectionObserver): Promise<void> {
    try {
      more.unobserve(sentinel);
      const remaining = await loader.next();
      if (token !== this.generation) return;
      if (remaining) more.observe(sentinel);
      // Cards left only in folded groups wait for the reader to open one.
      else if (loader.done) sentinel.remove();
    } catch (err) {
      console.error("Home Cards: could not build more cards", err);
    }
  }


  /**
   * Draw a group the reader just opened, before the rest. The section
   * says it is busy meanwhile; focus stays on its fold button, as
   * drawing cards does not move it.
   */
  private async openGroup(
    group: number,
    section: HTMLElement,
    loader: BatchLoader<BasesEntry, CardItem>,
    token: number,
    sentinel: HTMLElement,
    more: IntersectionObserver
  ): Promise<void> {
    section.setAttr("aria-busy", "true");
    try {
      more.unobserve(sentinel);
      const remaining = await loader.open(group);
      if (token !== this.generation) return;
      if (remaining) more.observe(sentinel);
      else if (loader.done) sentinel.remove();
    } catch (err) {
      console.error("Home Cards: could not build more cards", err);
    } finally {
      section.removeAttribute("aria-busy");
    }
  }

  /**
   * The properties chosen in the base's Properties menu, drawn by
   * Obsidian, in place of the footer; with none chosen, the footer stays.
   */
  private withFields(card: CardItem, entry: BasesEntry, order: readonly BasesPropertyId[]): CardItem {
    const fields = baseFields(
      order,
      (id) => this.config.getDisplayName(id),
      (id) => entry.getValue(id),
      (value, el) => value.renderTo(el, this.app.renderContext)
    );
    if (!fields.length) return card;
    return { ...card, fields, search: [card.search, ...fields.map((f) => f.text.toLowerCase())].join(" ") };
  }

  /** The New note button, which opens Bases' own new-note menu for this view. */
  private renderBar(root: HTMLElement): void {
    const bar = root.createDiv({ cls: "hc-bases-bar" });
    const add = bar.createEl("button", { cls: "hc-create hc-new-note" });
    setIcon(add.createSpan({ cls: "hc-new-note-icon" }), "plus");
    add.createSpan({ text: "New note" });
    add.addEventListener("click", () => {
      this.createFileForView().catch((err) => console.error("Home Cards: could not create a note", err));
    });
  }

  /**
   * The file this view is shown in: the `.base` file, or the note that
   * embeds it. Empty when no open tab holds the view, as in a hover preview.
   */
  private place(): string {
    let place = "";
    this.app.workspace.iterateAllLeaves((leaf) => {
      const view = leaf.view;
      if (!place && view instanceof FileView && view.file && view.containerEl.contains(this.root)) place = view.file.path;
    });
    return place;
  }

  private folds(): string[] {
    const stored: unknown = this.app.loadLocalStorage(FOLDS_KEY);
    return Array.isArray(stored) ? stored.filter((k): k is string => typeof k === "string") : [];
  }

  private rememberFold(key: string, collapsed: boolean): void {
    this.app.saveLocalStorage(FOLDS_KEY, toggleFold(this.folds(), key, collapsed));
  }

  private stopRendering(): void {
    this.stopRender?.();
    this.stopRender = null;
  }
}

/** Register the view type. Returns false if Obsidian declines the registration. */
export function registerBasesView(plugin: Plugin, services: BasesServices): boolean {
  return plugin.registerBasesView(BASES_VIEW_ID, {
    name: "Home cards",
    icon: "layout-grid",
    factory: (controller, containerEl) => new HomeCardsBasesView(controller, containerEl, services, plugin.app),
    options: basesOptionsMenu,
  });
}
