/**
 * "Home cards" as a Bases view type.
 *
 * The query (filters, formulas, sort, groupBy, limit) stays in Bases;
 * this view draws the result as cards, one section per group. A query can
 * return any number of entries, so cards are built and drawn in batches
 * (D36): one on opening, then more as the reader nears a group's Show
 * more cards button or presses it. Deks load lazily as cards approach
 * the viewport, through the plugin's shared dek cache.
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
import { afterShowMore, appendCards, holdsFocus, liveRegion, renderSection, settleDek, showMoreButton, type CardActions } from "./card";
import { dekObserver, scrollParent } from "./lazy-deks";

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
            if (!collapsed) void showMore(g, false);
            else update();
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
    // The cards each group drew last, for focus after Show more cards.
    const latest: HTMLElement[][] = groups.map(() => []);
    const loader = new BatchLoader(
      groups,
      async (entry: BasesEntry) => this.withFields(await buildCard(ctx, entry.file), entry, order),
      (group, first, cards) => {
        const els = appendCards(sections[group], cards, settings, this.actions, first);
        for (const el of els) deks.watch(el);
        latest[group].push(...els);
      },
      (group) => sections[group].hasClass("is-collapsed")
    );
    let live: HTMLElement | null = null;

    // Show more cards, where each group's drawing stops: drawn on its own
    // as the reader nears it, or at once when pressed.
    const buttons = sections.map((section, g) =>
      groups[g].entries.length ? showMoreButton(section, () => void showMore(g, true), () => update()) : null
    );
    // Loading on its own: one batch at a time, and none after a failure,
    // which the button can still retry.
    let loading = false;
    let failed = false;
    const near = new IntersectionObserver(
      (entries, observer) => {
        if (observer !== near || token !== this.generation || loading || failed) return;
        // The first near button in page order: drawing its batch moves the
        // others, and observing afresh asks again which are near.
        const g = Math.min(
          ...entries
            .filter((entry) => entry.isIntersecting && !holdsFocus(entry.target))
            .map((entry) => buttons.indexOf(entry.target as HTMLElement))
            .filter((g) => g >= 0)
        );
        if (Number.isFinite(g)) void showMore(g, false);
      },
      // A screen ahead of Bases' scrolling pane, as deks load.
      { root: scrollParent(this.root), rootMargin: "100% 0px" }
    );
    /** Show each group's button while it has cards to draw; ask afresh which are near. */
    const update = () => {
      buttons.forEach((button, g) => {
        if (!button) return;
        near.unobserve(button);
        if (!loader.undrawn(g)) {
          button.remove();
          buttons[g] = null;
          return;
        }
        if (!sections[g].hasClass("is-collapsed")) near.observe(button);
      });
    };
    /** Draw a group's next batch; pressed, focus its first new card and say so. */
    const showMore = async (g: number, pressed: boolean) => {
      const section = sections[g];
      section.setAttr("aria-busy", "true");
      if (!pressed) loading = true;
      latest[g] = [];
      try {
        await loader.drawGroup(g);
        if (token !== this.generation) return;
        failed = false;
        if (pressed) afterShowMore(latest[g], live);
      } catch (err) {
        failed = true;
        console.error("Home Cards: could not build more cards", err);
      } finally {
        if (!pressed) loading = false;
        section.removeAttribute("aria-busy");
      }
      if (token === this.generation) update();
    };
    this.stopRender = () => {
      loader.cancel();
      near.disconnect();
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
    live = liveRegion(root);
    update();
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
