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
import { basesCardDesign, basesDesignMenu, basesFoldKey, toggleFold, viewOptions } from "../compose/bases-options";
import { BatchLoader } from "../compose/batches";
import { cardPictureSelection, standInPictures } from "../compose/images";
import { buildCard, type CardContext, type CardItem } from "../compose/card";
import type { PictureShapes } from "../compose/picture-shapes";
import type { DekCache } from "../compose/dek-cache";
import { cardImageOf } from "../settings/normalize";
import { usesStaggeredColumns } from "../settings/schema";
import type { SettingsAccess } from "../settings/store";
import { applyAppearance } from "./appearance";
import { cardActions, type MarkActions } from "./actions";
import type { BackgroundStore } from "./backgrounds";
import type { TypifyIcons } from "./legacy-typify";
import { afterShowMore, appendCards, holdsFocus, liveRegion, renderSection, settleDek, showMoreButton, type CardActions } from "./card";
import { handleStaggeredKeys } from "./keyboard";
import { dekObserver } from "./lazy-deks";
import { NearEnd } from "./near-end";
import { PictureLoader } from "./picture-loader";
import { StaggeredColumns } from "./staggered";

export const BASES_VIEW_ID = "home-cards";

/** Where this device remembers folded groups; see compose/bases-options.ts. */
const FOLDS_KEY = "home-cards-bases-folds";

/** What the Bases view uses from the rest of the plugin; main.ts supplies it. */
export interface BasesServices {
  store: SettingsAccess;
  marks: MarkActions;
  backgrounds: BackgroundStore;
  dekCache: DekCache;
  pictureShapes?: PictureShapes;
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
    this.registerDomEvent(this.root, "keydown", (evt) => handleStaggeredKeys(this.root, evt));
    this.actions = cardActions(app, this, this.hover, BASES_VIEW_ID, services.marks, () => services.store.settings.imageProperties);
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
    const design = basesCardDesign(this.config, settings);
    const standIns = settings.standInFromFolder ? standInPictures(app, settings.standInFolder) : undefined;

    // No dek source: deks stay null and fill in on scroll.
    const ctx: CardContext = {
      settings,
      cacheOf: (f) => app.metadataCache.getFileCache(f),
      now: new Date(),
      metaKey: "date",
      fields: [],
      design,
      image: cardImageOf(design),
      pictures: (file, cache) => cardPictureSelection(app, file, cache, pictures, {
        includeEmbeds: design.picture === "automatic", webImages: settings.webImages === true,
      }),
      fallbackPicture: standIns,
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
    const staggered = usesStaggeredColumns(design) ? new StaggeredColumns(this.root) : null;
    const sections = groups.map(({ title, entries }, g) => {
      const key = basesFoldKey(place, this.config.name, title);
      return renderSection(frame, title, [], settings, this.actions, {
        count: entries.length,
        layout: staggered ? "staggered-columns" : "grid",
        fold: {
          collapsed: folded.has(key),
          onToggle: (collapsed) => {
            if (place) this.rememberFold(key, collapsed);
            // Opening a group is the reader asking for its cards.
            if (!collapsed) void showMore(g, "open");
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
    const pictureLoader = new PictureLoader(this.root);
    const cardOptions = {
      ...settings, pictureLoader, pictureShapes: services.pictureShapes,
      canLoadWebPictures: () => services.store.settings.webImages === true,
    };
    // The cards each group drew last, for focus after Show more cards.
    const latest: HTMLElement[][] = groups.map(() => []);
    const loader = new BatchLoader(
      groups,
      async (entry: BasesEntry) => this.withFields(await buildCard(ctx, entry.file), entry, order),
      (group, first, cards) => {
        const els = appendCards(sections[group], cards, cardOptions, this.actions, first);
        for (const el of els) deks.watch(el);
        latest[group].push(...els);
        staggered?.sync(sections[group]);
      },
      (group) => sections[group].hasClass("is-collapsed"),
      undefined,
      // A group whose button has the reader's focus is not drawn away from under it.
      (group) => !!buttons[group] && holdsFocus(buttons[group])
    );
    let live: HTMLElement | null = null;

    // Show more cards, where each group's drawing stops: drawn on its own
    // as the reader nears it, or at once when pressed.
    const buttons = sections.map((section, g) =>
      groups[g].entries.length ? showMoreButton(section, () => void showMore(g, "press"), () => update()) : null
    );
    // Loading on its own: one batch at a time, and none after a failure,
    // which the button can still retry.
    let loading = false;
    let failed = false;
    // The first near button in page order: drawing its batch moves the
    // others, and observing afresh asks again which are near.
    const near = new NearEnd(this.root, (targets) => {
      if (token !== this.generation || loading || failed) return;
      const g = Math.min(
        ...targets
          .filter((el) => !holdsFocus(el))
          .map((el) => buttons.indexOf(el as HTMLElement))
          .filter((g) => g >= 0)
      );
      if (Number.isFinite(g)) void showMore(g, "auto");
    });
    /** Show each group's button while it has cards to draw; ask afresh which are near. */
    const update = () => {
      // A button losing focus as the view is replaced changes nothing.
      if (token !== this.generation) return;
      buttons.forEach((button, g) => {
        if (!button) return;
        if (!loader.undrawn(g)) {
          near.unobserve(button);
          button.remove();
          buttons[g] = null;
          return;
        }
        if (sections[g].hasClass("is-collapsed")) near.unobserve(button);
        else near.observe(button);
      });
    };
    /**
     * Draw a group's next batch. Pressing the button or opening the group
     * is the reader asking for it; "auto" is the view loading on its own,
     * which yields to a group whose button has focus. Pressed, or opened
     * while the reader is on a button its last cards take away, focus moves
     * to the first new card, which is announced.
     */
    const showMore = async (g: number, why: "press" | "open" | "auto") => {
      const pressed = why === "press";
      const section = sections[g];
      section.setAttr("aria-busy", "true");
      if (why === "auto") loading = true;
      latest[g] = [];
      const before = loader.undrawn(g);
      try {
        await loader.drawGroup(g, why !== "auto");
        if (token !== this.generation) return;
        // Loading on its own resumes only once cards draw again.
        if (loader.undrawn(g) < before) failed = false;
      } catch (err) {
        failed = true;
        console.error("Home Cards: could not build more cards", err);
      } finally {
        if (why === "auto") loading = false;
        section.removeAttribute("aria-busy");
      }
      if (token !== this.generation) return;
      // Even when a later group in the batch failed, this group's new
      // cards are in: hand focus to them before their button can go.
      const button = buttons[g];
      if (pressed || (button && holdsFocus(button) && !loader.undrawn(g))) afterShowMore(latest[g], live);
      update();
    };
    this.stopRender = () => {
      loader.cancel();
      near.dispose();
      deks.dispose();
      pictureLoader.dispose();
      staggered?.dispose();
    };

    await loader.next();
    if (token !== this.generation) return;

    const root = this.root;
    root.empty();
    applyAppearance(root, settings, services.backgrounds);
    root.dataset.view = design.design === "row" ? "rows" : "grid";
    // A standalone base already has Bases' New action in its toolbar.
    if (!place.toLowerCase().endsWith(".base")) this.renderBar(root);
    root.append(...Array.from(frame.childNodes));
    if (staggered) sections.forEach((section) => staggered.sync(section));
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
    options: basesDesignMenu,
  });
}
