/**
 * The Home workspace view.
 *
 * Built as a stable shell around a replaceable body. The header (greeting,
 * dateline, filter box, view toggle, background picker) is created once
 * per open and only
 * updated afterwards, so the filter keeps its focus and caret, the chosen
 * layout survives, and the greeting drawn at open does not re-roll every
 * time a note is saved. `refresh()` recomposes the cards off-screen and
 * swaps them in with one DOM operation, so a metadata event never flashes
 * a loading state over a page that is already showing.
 *
 * The same view draws every page. Which page it shows lives in the view's
 * state (see settings/pages.ts), so each page is a tab of its own, returns
 * after a restart, and a folder page follows its folder when the folder is
 * renamed. The home page is the view with no reference.
 */

import {
  ItemView,
  Menu,
  Notice,
  Scope,
  setIcon,
  setTooltip,
  TFile,
  TFolder,
  type EventRef,
  type HoverParent,
  type HoverPopover,
  type PaneType,
  type ViewStateResult,
  type WorkspaceLeaf,
} from "obsidian";
import type { ActivityFacts } from "../compose/activity";
import { composePage, type ComposedPage } from "../compose/compose";
import { startOfDay } from "../compose/conditions";
import { isVaultNote } from "../vault-note";
import type { PictureShapes } from "../compose/picture-shapes";
import type { DekCache } from "../compose/dek-cache";
import { foldKey, pruneFolds } from "../compose/folds";
import { greetingFor, withName } from "../compose/greeting";
import { compilePageScope, type ScopeTest } from "../compose/scope";
import { pageGone, planPage, type PagePlan } from "../compose/plan";
import { relateView, type RelateConnection } from "../compose/relate";
import { cssClassList } from "../settings/css-classes";
import { reparent } from "../settings/folders";
import {
  refFromState,
  resolvePage,
  sameRef,
  scopeSummary,
  stateFromRef,
  quickSettingsFor,
  withPictures,
  type PageRef,
  type QuickSettings,
  type ResolvedPage,
} from "../settings/pages";
import { sectionCardDesign } from "../settings/normalize";
import { VIEW_MODES, effectiveSectionLayout, type ViewMode } from "../settings/schema";
import type { SettingsAccess } from "../settings/store";
import { applyAppearance } from "./appearance";
import { handoffState, noMatchText, vaultSearchUri } from "./vault-search";
import { applyTemplate, createNote, cardActions, rediscoverNote, showMenu, type MarkActions } from "./actions";
import type { BackgroundStore } from "./backgrounds";
import type { TypifyIcons } from "./legacy-typify";
import type { PageActions } from "./page-actions";
import type { ReleaseNotices } from "./release-notices";
import { afterShowMore, appendCards, holdsFocus, liveRegion, paneFor, renderSection, settleDek, showMoreButton, type CardActions, type CardMenuContext, type SectionMove } from "./card";
import { firstDraw, runs, shownCards, wantedCards } from "../compose/page-draw";
import { BATCH_SIZE } from "../compose/batches";
import type { CardItem } from "../compose/card";
import { pickPage } from "./page-picker";
import { templateForScope, type NoteTemplate } from "../compose/templates";
import { registerCardKeys } from "./keyboard";
import { dekObserver } from "./lazy-deks";
import { NearEnd } from "./near-end";
import { PictureLoader } from "./picture-loader";
import { StaggeredColumns } from "./staggered";
import { shelfControls } from "./shelf";
import { renderBackgroundPicker, type BackgroundPicker } from "./swatches";
import { renderUpdateNotice } from "./whats-new";

export const VIEW_TYPE_HOME = "home-cards-view";

/** What the home view uses from the rest of the plugin; main.ts supplies it. */
export interface HomeServices {
  store: SettingsAccess;
  pages: PageActions;
  marks: MarkActions;
  backgrounds: BackgroundStore;
  dekCache: DekCache;
  pictureShapes?: PictureShapes;
  icons: TypifyIcons;
  /** The plugin's longer memory of opened notes; see compose/open-history.ts. */
  openHistory: { list(): readonly string[] };
  activity: ActivityFacts;
  relate: RelateConnection;
  releases: ReleaseNotices;
  /** Subscribe to redraw requests; the view passes the result to `registerEvent`. */
  onRefresh(callback: () => void): EventRef;
}

/** One turn of the Recompose icon; see .hc-reload.is-spinning. */
const RECOMPOSE_SPIN_MS = 600;

/** Local-storage key for the ids of folded sections. */
const COLLAPSED_KEY = "home-cards-collapsed";

interface Shell {
  root: HTMLElement;
  search: HTMLInputElement;
  greeting: HTMLElement;
  dateline: HTMLElement;
  toggles: Map<ViewMode, HTMLElement>;
  contents: Map<boolean, HTMLElement>;
  pickerToggle: HTMLElement;
  more: HTMLElement;
  pageSettings: HTMLElement;
  handoff: HTMLElement;
  handoffText: HTMLElement;
  noMatch: HTMLElement;
  noMatchText: HTMLElement;
  /** The home page's notice after an update; see whats-new.ts. */
  notice: HTMLElement;
  body: HTMLElement;
  /** Says what Show more cards drew, for screen readers. */
  live: HTMLElement;
}

/** The open background picker: its panel and its swatch grid. */
interface OpenPicker {
  panel: HTMLElement;
  grid: BackgroundPicker;
}

const QUICK_SETTINGS_LABEL: Readonly<Record<QuickSettings, string>> = {
  "home-sections": "Home page sections",
  "page-settings": "Page settings",
  "pictures-look": "Pictures look",
};

export class HomeView extends ItemView implements HoverParent {
  /** The open hover preview, if any; Obsidian manages it. */
  hoverPopover: HoverPopover | null = null;
  private shell: Shell | null = null;
  private mode: ViewMode;
  private focusedCard: HTMLElement | null = null;
  private greeting = "";
  private query = "";
  private picker: OpenPicker | null = null;
  /** Cards revealed by "See more", by section id; survives recomposes. */
  private readonly revealed = new Map<string, number>();
  /** Watches drawn cards for their deks; replaced with each compose. */
  private deks: { watch: (el: HTMLElement) => void; dispose: () => void } | null = null;
  /** Each drawn section's cards, by section id; replaced with each compose. */
  private drawing = new Map<string, SectionCards>();
  /** Draws the next batch of a section whose Show more cards button nears the screen. */
  private nearing: NearEnd | null = null;
  private pictureLoader: PictureLoader | null = null;
  private staggered: StaggeredColumns | null = null;
  private readonly actions: CardActions;
  /** Invalidates composes that finish after a newer one or a close. */
  private generation = 0;
  private todayDay: number | null = null;
  /** Which page this view shows; empty for the home page. */
  private ref: PageRef = {};
  /** The tab title and icon last handed to Obsidian; see syncTab. */
  private tabLook = "";
  /** The page's custom classes now on the root; see paintStyleHooks. */
  private pageClasses: string[] = [];
  /** True while Obsidian is setting this view's state, which updates the tab itself. */
  private settingState = false;
  /** False until Obsidian first hands the view its state; see getDisplayText. */
  private stateApplied = false;
  /** The releases the notice shows now, by version; redrawn only when they change. */
  private noticeFor = "";
  /** The note count the last compose of a page found, for the header. */
  private counted: { key: string; notes: number } | null = null;
  /** True when a redraw was asked for while the view was hidden; it runs once the view shows. */
  private stale = false;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly services: HomeServices
  ) {
    super(leaf);
    const view = services.store.settings.defaultView;
    this.mode = view === "rows" || view === "list" ? "rows" : "grid";
    this.actions = cardActions(this.app, this, this, VIEW_TYPE_HOME, services.marks, () => services.store.settings.imageProperties);
  }

  getViewType(): string {
    return VIEW_TYPE_HOME;
  }

  /** True on the home page, a named page or a folder page; false on a single note's page. */
  isListingPage(): boolean {
    return !this.ref.note;
  }

  /** The page this view shows now, or null when its named page was deleted. */
  private page(): ResolvedPage | null {
    return resolvePage(this.services.store.settings, this.ref);
  }

  /**
   * Obsidian writes the title in the view's own header once, when it opens
   * the view and before it sets the view's state, and offers no public way
   * to change it later. Until the state arrives the view names itself, so
   * that header reads "Home Cards" on every page; the tab, which Obsidian
   * reads again after the state is set, shows the page.
   */
  getDisplayText(): string {
    if (!this.stateApplied) return "Home Cards";
    return this.page()?.title ?? "Missing page";
  }

  getIcon(): string {
    return this.page()?.icon ?? "layout-grid";
  }

  /** The page goes into the saved layout, so the tab returns after a restart. */
  getState(): Record<string, unknown> {
    return stateFromRef(this.ref);
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    const next = refFromState(state);
    // The first state is the first draw; see onOpen.
    const first = !this.stateApplied;
    this.stateApplied = true;
    await super.setState(state, result);
    if (!first && sameRef(next, this.ref)) return;
    this.ref = next;
    // Another page starts fresh: its own "See more" reach.
    this.revealed.clear();
    this.settingState = true;
    try {
      await this.refresh();
    } finally {
      this.settingState = false;
    }
  }

  async onOpen(): Promise<void> {
    this.greeting = this.pickGreeting();
    this.shell = this.buildShell(this.contentEl);
    // A tab in the background waits: it redraws once, when it shows again.
    this.registerEvent(this.services.onRefresh(() => this.refreshWhenShown()));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.catchUp()));
    this.registerEvent(this.app.workspace.on("layout-change", () => this.catchUp()));
    this.registerEvent(this.app.workspace.on("file-open", (file) => {
      if (this.todayDay !== null && isVaultNote(this.app, file)) this.refreshWhenShown();
    }));
    // A folder page follows its folder, and a note's page its note.
    // Setting the state renames the tab.
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (this.ref.note && file instanceof TFile && this.ref.note === oldPath) {
          void this.leaf.setViewState({ type: VIEW_TYPE_HOME, state: stateFromRef(withPictures({ note: file.path }, this.ref.pictures === true)) });
          return;
        }
        const folder = this.ref.folder;
        if (!folder || !(file instanceof TFolder)) return;
        const next = reparent(folder, oldPath, file.path);
        if (next === folder) return;
        void this.leaf.setViewState({ type: VIEW_TYPE_HOME, state: stateFromRef(withPictures({ folder: next }, this.ref.pictures === true)) });
      })
    );

    // The picker closes on a press outside it or on Escape. Registered
    // once for the view's life; each handler is a no-op while it is shut.
    const doc = this.contentEl.ownerDocument;
    if (doc.defaultView) this.registerDomEvent(doc.defaultView, "focus", () => this.catchUp());
    this.registerDomEvent(doc, "pointerdown", (evt) => {
      const target = evt.target as Node | null;
      if (!this.picker || !target) return;
      if (this.picker.panel.contains(target) || this.shell?.pickerToggle.contains(target)) return;
      this.closePicker();
    });
    this.registerDomEvent(doc, "keydown", (evt) => {
      if (evt.key !== "Escape" || !this.picker) return;
      evt.preventDefault();
      this.closePicker();
      const shell = this.shell;
      if (shell) (shell.pickerToggle.isShown() ? shell.pickerToggle : shell.more).focus();
    });

    // Keys work while this page has focus, through its own scope.
    this.scope = new Scope(this.app.scope);
    registerCardKeys(this.scope, () => this.shell?.body ?? null, {
      focusSearch: () => this.shell?.search.focus(),
      preview: (card) => {
        const file = this.app.vault.getFileByPath(card.dataset.hcPath ?? "");
        if (file) this.actions.hover?.preview(file, card);
      },
      togglePin: (path) => {
        if (isVaultNote(this.app, this.app.vault.getFileByPath(path))) this.services.marks.togglePin(path);
      },
    });

    // Nothing is drawn yet: Obsidian hands the view its page only after
    // onOpen, and every route here opens a page through setViewState, which
    // calls setState. Drawing now would show the home page's sections for a
    // moment before a named, folder or note page.
  }

  async onClose(): Promise<void> {
    this.closePicker();
    this.stopDrawing();
    this.generation++;
    this.todayDay = null;
    this.noticeFor = "";
    this.counted = null;
    this.pageClasses = [];
    this.shell = null;
    // Opened again, the view waits for its state once more.
    this.stateApplied = false;
    this.contentEl.empty();
  }

  /** Obsidian calls this when the view's size changes, which includes coming into view. */
  onResize(): void {
    this.catchUp();
  }

  /** Redraw now if the view shows, else once it does. */
  private refreshWhenShown(): void {
    if (this.containerEl.isShown()) void this.refresh();
    else this.stale = true;
  }

  /** Catch up on changes while hidden or a new day in a Today section. */
  private catchUp(): void {
    const newDay = this.todayDay !== null && this.todayDay !== startOfDay(new Date());
    if ((this.stale || newDay) && this.containerEl.isShown()) void this.refresh();
  }

  /**
   * Re-read settings and recompose. Safe to call at any time. Before the
   * view has its state it draws nothing; the first setState draws.
   */
  async refresh(): Promise<void> {
    const shell = this.shell;
    if (!shell || !this.stateApplied) return;
    this.stale = false;
    applyAppearance(shell.root, this.services.store.settings, this.services.backgrounds);
    // Resolved once, so the header and the body agree.
    const page = this.page();
    this.paintStyleHooks(shell.root, page);
    const test = page && !page.note ? compilePageScope(page.scope) : null;
    this.syncTab(page);
    // The compose counts the page's notes in its one walk of the vault;
    // until it does, the header keeps the count it showed for this page.
    this.paintHeader(shell, page, page && this.counted?.key === page.key ? this.counted.notes : null);
    this.paintNotice(shell, page);
    this.picker?.grid.paint();
    await this.recompose(shell, page, test);
  }

  /**
   * The page's styling hooks on the root: `data-page` says which kind of
   * page it is, and a named page adds its custom classes. Both are part of
   * the documented styling contract; see docs/STYLING.md.
   */
  private paintStyleHooks(root: HTMLElement, page: ResolvedPage | null): void {
    root.dataset.page = !page ? "missing" : page.isHome ? "home" : page.note ? "note" : "page";
    const classes = cssClassList(page?.record?.cssClass ?? "");
    if (classes.join(" ") === this.pageClasses.join(" ")) return;
    root.removeClasses(this.pageClasses);
    root.addClasses(classes);
    this.pageClasses = classes;
  }

  /**
   * Keep the tab in step with the page. Obsidian reads a tab's title and
   * icon when a view's state is set, so after a rename or a change of scope
   * the same state is set again.
   */
  private syncTab(page: ResolvedPage | null): void {
    const title = page?.title ?? "Missing page";
    const look = `${title}\n${page?.icon ?? ""}`;
    if (look === this.tabLook) return;
    const first = this.tabLook === "";
    this.tabLook = look;
    if (!first && !this.settingState) {
      void this.leaf.setViewState({ type: VIEW_TYPE_HOME, state: this.getState() });
    }
  }

  // ------------------------------------------------------------- header

  private buildShell(container: HTMLElement): Shell {
    const root = container.createDiv({ cls: "home-cards" });
    const wrap = root.createDiv({ cls: "hc-wrap" });
    const top = wrap.createDiv({ cls: "hc-top" });

    const masthead = top.createDiv({ cls: "hc-masthead" });
    const greeting = masthead.createEl("h1", { cls: "hc-greeting" });
    // On a note's page the title opens the note.
    const openNote = (evt: MouseEvent | KeyboardEvent) => {
      const note = this.page()?.note;
      const file = note ? this.app.vault.getFileByPath(note) : null;
      if (file) void this.app.workspace.getLeaf(paneFor(evt)).openFile(file);
    };
    greeting.addEventListener("click", openNote);
    greeting.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter") openNote(evt);
    });
    const dateline = masthead.createDiv({ cls: "hc-dateline" });

    const controls = top.createDiv({ cls: "hc-controls" });
    const find = controls.createDiv({ cls: "hc-find" });
    const search = find.createEl("input", {
      cls: "hc-search",
      attr: { type: "search", placeholder: "Filter this page…", "aria-label": "Filter this page", spellcheck: "false" },
    });
    const handoff = find.createEl("button", { cls: "hc-handoff" });
    setIcon(handoff.createSpan({ cls: "hc-handoff-icon" }), "search");
    const handoffText = handoff.createSpan({ cls: "hc-handoff-text" });
    const handoffKey = handoff.createSpan({ cls: "hc-handoff-key", text: "Enter" });
    handoffKey.setAttr("aria-hidden", "true");
    handoff.hide();
    handoff.addEventListener("click", () => this.searchVault());
    search.setAttr("aria-keyshortcuts", "/");
    search.addEventListener("input", () => {
      this.query = search.value;
      this.applyFilter();
    });
    // Escape clears the filter, then gives the keys back to the cards.
    search.addEventListener("keydown", (evt) => {
      if (evt.isComposing) return;
      if (evt.key === "Enter" && this.shell?.handoff.hasClass("is-hot")) {
        evt.preventDefault();
        this.searchVault();
        return;
      }
      if (evt.key !== "Escape") return;
      if (search.value) {
        search.value = "";
        this.query = "";
        this.applyFilter();
      } else {
        search.blur();
        this.shell?.body.findAll(".hc-card:not(.is-hidden)").find((card) => card.isShown())?.focus();
      }
      evt.preventDefault();
    });

    // Three weights, left to right: the filter, which earns its width;
    // the layout switch, one compact segmented control; then the page
    // actions as plain icons in Obsidian's own clickable-icon style,
    // quieter than both. Each button names itself in an Obsidian
    // tooltip, which also sets its aria-label.
    const kinds = controls.createDiv({ cls: "hc-seg hc-contents" });
    const seg = controls.createDiv({ cls: "hc-seg" });
    const tools = controls.createDiv({ cls: "hc-tools" });
    const button = (parent: HTMLElement, label: string, icon: string, cls?: string) => {
      const btn = parent.createEl("button", cls ? { cls } : {});
      setIcon(btn, icon);
      setTooltip(btn, label, { placement: "bottom" });
      return btn;
    };
    const contents = new Map<boolean, HTMLElement>();
    for (const [pictures, label, icon] of [[false, "Notes", "file-text"], [true, "Pictures", "image"]] as const) {
      const btn = button(kinds, label, icon);
      btn.setAttr("aria-label", label);
      btn.addEventListener("click", () => this.showPictures(pictures));
      contents.set(pictures, btn);
    }
    const toggles = new Map<ViewMode, HTMLElement>();
    for (const mode of VIEW_MODES) {
      const label = `${mode.label} view`;
      const btn = button(seg, label, mode.icon);
      btn.setAttr("aria-label", label);
      btn.addEventListener("click", () => this.setMode(mode.id));
      toggles.set(mode.id, btn);
    }
    const action = (cls: string, label: string, icon: string, run: (where: PaneType | false) => void) => {
      const btn = button(tools, label, icon, `${cls} clickable-icon`);
      btn.addEventListener("click", (evt) => run(paneFor(evt)));
      return btn;
    };
    const pages = action("hc-pages hc-foldable", "Pages", "files", () => {
      pickPage(this.app, this.services.store, this.services.pages);
    });
    const newNote = action("hc-new-note hc-foldable", "New note", "square-pen", (where) => {
      const page = this.page();
      void createNote(this.app, where, page ? templateForScope(page.scope) : undefined);
    });
    const rediscover = action("hc-rediscover hc-foldable", "Rediscover a note", "shuffle", (where) => {
      const page = this.page();
      rediscoverNote(this.app, this.services.store.settings, where, page ? compilePageScope(page.scope) : null);
    });
    const pageSettings = action("hc-page-settings", "Page settings", "sliders-horizontal", () =>
      this.services.pages.edit(this.ref)
    );
    const pickerToggle = button(tools, "Background", "swatch-book", "hc-picker-toggle hc-foldable clickable-icon");
    pickerToggle.setAttrs({ "aria-haspopup": "dialog", "aria-expanded": "false" });
    // Older Obsidian builds ship a Lucide set without swatch-book.
    if (!pickerToggle.firstElementChild) setIcon(pickerToggle, "palette");
    pickerToggle.addEventListener("click", () => {
      if (this.picker) this.closePicker();
      else this.openPicker(controls, pickerToggle);
    });
    const recompose = button(tools, "Recompose", "refresh-cw", "hc-reload hc-foldable clickable-icon");
    recompose.addEventListener("click", () => void this.recomposeNow(recompose));
    const more = button(tools, "More", "more-horizontal", "hc-more clickable-icon");
    more.setAttr("aria-haspopup", "menu");
    more.addEventListener("click", (evt) => {
      const menu = new Menu();
      for (const [title, icon, btn] of [
        ["Pages", "files", pages],
        ["New note", "square-pen", newNote],
        ["Rediscover a note", "shuffle", rediscover],
        ["Background", "swatch-book", pickerToggle],
        ["Recompose", "refresh-cw", recompose],
      ] as const) {
        menu.addItem((item) => item.setTitle(title).setIcon(icon).onClick(() => btn.click()));
      }
      showMenu(menu, evt);
    });

    const notice = wrap.createDiv({ cls: "hc-update" });
    notice.hide();

    const noMatch = wrap.createDiv({ cls: "hc-nomatch" });
    const noMatchText = noMatch.createDiv();
    noMatch.createDiv({ text: "Press Enter, or use the line under the box, to search the whole vault." });
    noMatch.hide();

    const body = wrap.createDiv({ cls: "hc-body" });
    body.addEventListener("focusin", (event) => {
      const target = event.target;
      const card = target instanceof HTMLElement ? target.closest<HTMLElement>(".hc-card") : null;
      if (card) this.focusedCard = card;
    });
    body.createDiv({ cls: "hc-loading", text: "Composing…" });

    const live = liveRegion(wrap);
    const shell = { root, search, greeting, dateline, toggles, contents, pickerToggle, more, pageSettings, handoff, handoffText, noMatch, noMatchText, notice, body, live };
    this.paintMode(shell);
    return shell;
  }

  private paintHeader(shell: Shell, page: ResolvedPage | null, count: number | null): void {
    const s = this.services.store.settings;
    const home = page?.isHome ?? false;
    const pictures = page?.pictures === true;
    const quick = page ? quickSettingsFor(page) : null;
    shell.pageSettings.toggle(quick !== null);
    if (quick) setTooltip(shell.pageSettings, QUICK_SETTINGS_LABEL[quick], { placement: "bottom" });
    for (const [shows, btn] of shell.contents) {
      btn.toggleClass("is-active", shows === pictures);
      btn.setAttr("aria-pressed", String(shows === pictures));
    }

    // Any other page is titled by its name, whatever the greeting setting
    // says: the title is what tells its tab from the home page.
    const greets = home && !pictures;
    shell.greeting.toggle(!greets || s.greetingEnabled);
    shell.greeting.setText(greets ? withName(this.greeting, s.greetingName) : (page?.title ?? "Missing page"));
    const linked = !!page?.note;
    shell.greeting.toggleClass("is-note-link", linked);
    const noteName = page?.note ? this.app.vault.getFileByPath(page.note)?.basename : undefined;
    if (linked) shell.greeting.setAttrs({ role: "link", tabindex: "0", "aria-label": `Open ${noteName ?? page?.title ?? "the note"}` });
    else for (const a of ["role", "tabindex", "aria-label"]) shell.greeting.removeAttribute(a);

    const bits: string[] = [];
    if (home) {
      bits.push(
        new Date().toLocaleDateString(undefined, {
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        })
      );
    } else if (page) {
      const where = datelineScope(page);
      if (where) bits.push(where);
    }
    const noun = pictures ? (count === 1 ? "picture" : "pictures") : count === 1 ? "note" : "notes";
    if (page && count !== null && (s.showNoteCount || !home || pictures)) bits.push(`${count} ${noun}`);
    shell.dateline.setText(bits.join("  ·  "));
  }

  /**
   * The notice after an update, on the home page only: other pages are
   * about their notes, and the home page is where a reader starts.
   */
  private paintNotice(shell: Shell, page: ResolvedPage | null): void {
    const { store, releases } = this.services;
    const notes = page?.isHome && !page.pictures && store.settings.showReleaseNotes ? releases.notes : [];
    const key = notes.map((n) => n.version).join(" ");
    if (key === this.noticeFor) return;
    this.noticeFor = key;
    shell.notice.toggle(notes.length > 0);
    renderUpdateNotice(shell.notice, notes, {
      open: () => releases.show(),
      dismiss: () => releases.dismiss(),
    });
  }

  /**
   * Open the background picker under the header controls. A pick applies
   * to this page at once and stays open, so patterns can be compared;
   * the store then saves it and the plugin redraws every other open view.
   */
  private openPicker(controls: HTMLElement, toggle: HTMLElement): void {
    const root = this.shell?.root;
    if (!root) return;
    const panel = controls.createDiv({
      cls: "hc-picker",
      attr: { role: "dialog", "aria-label": "Background" },
    });
    const { store, backgrounds } = this.services;
    const grid = renderBackgroundPicker(panel, store, backgrounds, () => applyAppearance(root, store.settings, backgrounds));
    this.picker = { panel, grid };
    toggle.addClass("is-active");
    toggle.setAttr("aria-expanded", "true");
    panel.querySelector<HTMLElement>(".hc-swatch-item.is-selected")?.focus();
  }

  private closePicker(): void {
    if (!this.picker) return;
    this.picker.panel.remove();
    this.picker = null;
    const toggle = this.shell?.pickerToggle;
    toggle?.removeClass("is-active");
    toggle?.setAttr("aria-expanded", "false");
  }

  /**
   * The Recompose button: a fresh greeting and fresh cards. The icon
   * spins for at least one turn, so a click always shows it registered,
   * even when the cards come back unchanged.
   */
  private async recomposeNow(button: HTMLElement): Promise<void> {
    if (button.hasClass("is-spinning")) return;
    button.addClass("is-spinning");
    const minimum = new Promise((resolve) => window.setTimeout(resolve, RECOMPOSE_SPIN_MS));
    this.greeting = this.pickGreeting();
    this.services.icons.clear();
    try {
      await Promise.all([this.refresh(), minimum]);
    } finally {
      button.removeClass("is-spinning");
    }
  }

  /** A greeting for this moment, drawn from the built-in list. */
  private pickGreeting(): string {
    return greetingFor(new Date(), { occasions: this.services.store.settings.greetingOccasions });
  }

  private showPictures(pictures: boolean): void {
    if ((this.ref.pictures === true) === pictures) return;
    void this.leaf.setViewState({ type: VIEW_TYPE_HOME, state: stateFromRef(withPictures(this.ref, pictures)) });
  }

  /** Switch layouts without recomposing cards or replacing the focused element. */
  private setMode(mode: ViewMode): void {
    if (mode === this.mode) return;
    this.mode = mode;
    const shell = this.shell;
    if (!shell) return;
    this.paintMode(shell);
    for (const section of this.drawing.values()) {
      this.staggered?.sync(section.el);
      section.shelf?.sync();
    }
    const card = this.focusedCard;
    if (card && shell.body.contains(card) && card.offsetParent !== null) {
      card.focus({ preventScroll: true });
      card.scrollIntoView({ block: "nearest" });
    }
  }

  private paintMode(shell: Shell): void {
    shell.root.dataset.view = this.mode;
    for (const [mode, btn] of shell.toggles) {
      const on = mode === this.mode;
      btn.toggleClass("is-active", on);
      btn.setAttr("aria-pressed", String(on));
    }
  }

  // --------------------------------------------------------------- body

  private async recompose(shell: Shell, page: ResolvedPage | null, test: ScopeTest | null): Promise<void> {
    const token = ++this.generation;
    const { app, services } = this;
    const settings = services.store.settings;

    // A deleted page, or a folder that was deleted or moved away, leaves
    // its tab behind with a line saying so.
    const gone = pageGone(page, {
      noteExists: (path) => !!app.vault.getFileByPath(path),
      folderExists: (path) => !!app.vault.getFolderByPath(path),
    });
    if (!page || gone) {
      this.todayDay = null;
      this.counted = null;
      this.paintHeader(shell, page, null);
      this.showLine(shell, gone ?? "This page no longer exists.");
      return;
    }

    const now = new Date();
    this.todayDay = !page.note && page.sections.some((cfg) => cfg.enabled && cfg.kind === "today")
      ? startOfDay(now) : null;
    const relate = services.relate.api;
    let composed: ComposedPage;
    try {
      composed = await composePage(app, settings, {
        now,
        deks: (file) => services.dekCache.get(app, file, settings),
        opened: services.openHistory.list(),
        activity: services.activity,
        sections: page.sections,
        scope: test,
        relate,
        searches: services.relate.searches,
        note: page.note,
        pictures: page.pictures === true,
        icons: await services.icons.for(settings),
      });
    } catch (err) {
      console.error("Home Cards: compose failed", err);
      if (token === this.generation) this.showLine(shell, "Could not compose the page. See the console for details.");
      return;
    }
    // A newer compose, or a close, happened while files were being read.
    if (token !== this.generation) return;
    if (this.counted?.key !== page.key || this.counted.notes !== composed.notes) {
      this.counted = { key: page.key, notes: composed.notes };
      this.paintHeader(shell, page, composed.notes);
    }

    const plan = planPage(page, composed, {
      noteExists: (path) => !!app.vault.getFileByPath(path),
      folderExists: (path) => !!app.vault.getFolderByPath(path),
      relate: relate ? relateView(relate, new Map()) : null,
      relateStatus: services.relate.status,
      now: new Date(),
    });
    // Built detached, then swapped in whole: no intermediate empty state.
    const next = createDiv();
    this.stopDrawing();
    this.focusedCard = null;
    this.pictureLoader = new PictureLoader(shell.body, shell.root);
    // Cards fetch their deks only once drawn and on screen.
    this.deks = dekObserver((path, el) => {
      const file = app.vault.getFileByPath(path);
      if (!file) return;
      void services.dekCache.get(app, file, services.store.settings).then((dek) => settleDek(el, dek));
    });
    // Show more cards buttons near the end draw one batch across them, in
    // page order; drawing moves the buttons below, and observing afresh
    // asks again which are near. A focused button's section waits.
    this.nearing = new NearEnd(
      shell.body,
      (targets) => {
        const ids = targets
          .filter((el) => !holdsFocus(el))
          .map((el) => (el as HTMLElement).dataset.hcFor ?? "")
          .filter((id) => this.drawing.get(id)?.showMore != null);
        // Only focused buttons near: wait. Observing them afresh would be
        // noticed at once, again and again; leaving a button rearms it.
        if (!ids.length) return;
        const order = [...this.drawing.keys()];
        ids.sort((x, y) => order.indexOf(x) - order.indexOf(y));
        let budget = BATCH_SIZE;
        for (const id of ids) {
          if (budget <= 0) break;
          budget -= this.drawNext(id, budget, false).length;
        }
        this.applyFilter();
      },
      // The page scrolls its own root.
      shell.root
    );
    if (plan.kind === "empty") next.createDiv({ cls: "hc-empty", text: plan.text });
    else this.drawSections(next, page, plan);
    shell.body.replaceChildren(...Array.from(next.childNodes));
    this.applyFilter();
  }

  /** Release the previous compose's cards, observers and waiting draws. */
  private stopDrawing(): void {
    this.deks?.dispose();
    this.deks = null;
    this.nearing?.dispose();
    this.nearing = null;
    this.pictureLoader?.dispose();
    this.pictureLoader = null;
    this.staggered?.dispose();
    this.staggered = null;
    for (const section of this.drawing.values()) section.shelf?.dispose();
    this.drawing = new Map();
  }

  /** The cards a section shows now, by position. */
  private wanted(id: string, section: SectionCards): number[] {
    const q = this.query.trim().toLowerCase();
    const limit = this.revealed.get(id) ?? section.base;
    return wantedCards(section.search, limit, section.el.hasClass("is-collapsed"), q);
  }

  /**
   * Draw the next batch of the cards a section shows now (D36). Asking
   * again while its button stays near draws the next, until the screen
   * is full. Returns the cards drawn.
   */
  private drawNext(id: string, budget = BATCH_SIZE, settle = true): HTMLElement[] {
    const section = this.drawing.get(id);
    if (!section) return [];
    const todo = this.wanted(id, section).filter((i) => !section.drawn[i]);
    const drawn = this.drawCards(section, todo.slice(0, budget));
    if (settle) this.applyFilter();
    return drawn;
  }

  /**
   * Draw a section's cards at these positions, skipping drawn ones. Each
   * goes in its place among the drawn cards, so the grid keeps the
   * section's order whichever cards a filter drew first.
   */
  private drawCards(section: SectionCards, positions: readonly number[]): HTMLElement[] {
    const todo = positions.filter((i) => !section.drawn[i]);
    if (!todo.length) return [];
    const settings = this.services.store.settings;
    const drawn: HTMLElement[] = [];
    for (const [first, length] of runs(todo)) {
      const els = appendCards(
        section.el,
        section.cards.slice(first, first + length),
        {
          ...settings, pictureLoader: this.pictureLoader ?? undefined, pictureShapes: this.services.pictureShapes,
          canLoadWebPictures: () => this.services.store.settings.webImages === true,
        },
        this.actions,
        first,
        section.menuContext,
        section.dragId
      );
      // appendCards adds to the end; a later card already drawn comes after.
      const next = section.drawn.find((el, i) => i >= first + length && el !== null);
      els.forEach((el, k) => {
        if (next) next.before(el);
        section.drawn[first + k] = el;
        this.deks?.watch(el);
        drawn.push(el);
      });
    }
    if (section.drawn.every((el) => el !== null) && section.showMore) {
      this.nearing?.unobserve(section.showMore);
      section.showMore.remove();
      section.showMore = null;
    }
    return drawn;
  }

  /** Replace the body with one line, such as why the page cannot show. */
  private showLine(shell: Shell, text: string): void {
    this.stopDrawing();
    shell.body.replaceChildren();
    shell.body.createDiv({ cls: "hc-empty", text });
    shell.noMatch.hide();
  }

  /** Draw the plan's sections into `parent`. */
  private drawSections(parent: HTMLElement, page: ResolvedPage, plan: Extract<PagePlan, { kind: "sections" }>): void {
    const { app } = this;
    const settings = this.services.store.settings;
    const collapsed = new Set(this.collapsedIds());
    const sections: SectionCards[] = [];
    for (const planned of plan.sections) {
      const { config, cards, more } = planned.section;
      const from = plan.templateOf(config.id);
      const moves: SectionMove[] = planned.moves.map((move) => ({
        title: move.title,
        change: move.change,
        run: (file) => void this.applyChange(file, move.template, from),
      }));
      const { create, drop } = planned;
      const all = [...cards, ...more];
      const menuContext: CardMenuContext = { sectionKind: config.kind, moves };
      const dragId = planned.draggable ? config.id : undefined;
      const layout = effectiveSectionLayout(sectionCardDesign(config, settings));
      if (layout === "staggered-columns") this.staggered ??= new StaggeredColumns(this.containerEl);
      // Cards are drawn after, in batches; the section starts with none.
      const el = renderSection(parent, planned.title, [], settings, this.actions, {
        style: { kind: config.kind, classes: cssClassList(config.cssClass) },
        layout,
        menuContext,
        count: cards.length,
        heldBack: more.length > 0,
        create: create ? { tooltip: create.tooltip, run: (evt) => void createNote(app, paneFor(evt), create.template) } : undefined,
        dragId,
        drop: drop
          ? {
              hint: drop.hint,
              run: (path, fromSection) => {
                const file = app.vault.getFileByPath(path);
                if (file) void this.applyChange(file, drop.template, plan.templateOf(fromSection));
              },
            }
          : undefined,
        emptyText: all.length ? "" : planned.emptyText,
        fold: {
          collapsed: collapsed.has(foldKey(config.id, page)),
          onToggle: (now) => {
            this.rememberCollapsed(foldKey(config.id, page), now);
            // Opening a section is the reader asking for its cards.
            if (!now) this.drawNext(config.id);
          },
        },
        paging: {
          more: () => {
            const shown = this.revealed.get(config.id) ?? cards.length;
            this.revealed.set(config.id, shown + config.count);
            this.drawNext(config.id);
          },
          fewer: () => {
            this.revealed.delete(config.id);
            this.applyFilter();
            // The page just got shorter: keep the buttons in view rather
            // than leaving the reader somewhere further down the page.
            el.find(".hc-more-row")?.scrollIntoView({ block: "nearest" });
          },
        },
      });
      el.dataset.hcSection = config.id;
      el.dataset.hcBase = String(cards.length);
      const section: SectionCards = {
        el,
        cards: all,
        search: all.map((card) => card.search),
        base: cards.length,
        drawn: all.map(() => null),
        menuContext,
        dragId: dragId ?? null,
        showMore: null,
        shelf: layout === "shelf" ? shelfControls(el, () => {
          const pending = this.drawing.get(config.id)?.showMore;
          if (pending && el.contains(pending) && !pending.hasClass("is-hidden") && !holdsFocus(pending)) {
            this.drawNext(config.id);
          }
        }) : undefined,
      };
      this.drawing.set(config.id, section);
      sections.push(section);
    }

    // applyFilter draws the first batch. Where a section's drawing
    // stops, Show more cards draws the rest: on its own as the reader
    // nears it, or at once when pressed.
    sections.forEach((section) => {
      if (!section.cards.length) return;
      const id = section.el.dataset.hcSection ?? "";
      section.showMore = showMoreButton(
        section.el,
        () => afterShowMore(this.drawNext(id), this.shell?.live ?? null),
        () => {
          this.applyFilter();
          section.shelf?.rearm();
        }
      );
      section.showMore.dataset.hcFor = id;
    });
  }

  /** Make a section's stated change to a note, through Obsidian, and say what changed. */
  private async applyChange(file: TFile, template: NoteTemplate, from?: NoteTemplate): Promise<void> {
    try {
      const done = await applyTemplate(this.app, file, template, from);
      new Notice(done ? `${done} on ${file.basename}.` : `${file.basename} already has these values.`);
    } catch (err) {
      console.error("Home Cards: could not change the note", err);
      new Notice(`Could not change ${file.basename}. See the console for details.`);
    }
  }

  // ------------------------------------------------------- section state

  /** Folded sections, by key. Kept per device, in Obsidian's local storage. */
  private collapsedIds(): string[] {
    const stored: unknown = this.app.loadLocalStorage(COLLAPSED_KEY);
    return Array.isArray(stored) ? stored.filter((v): v is string => typeof v === "string") : [];
  }

  /** Store a section's folded state, dropping the keys of pages and notes that are gone. */
  private rememberCollapsed(id: string, collapsed: boolean): void {
    const ids = new Set(this.collapsedIds());
    ids.delete(id);
    if (collapsed) ids.add(id);
    const { vault } = this.app;
    const pages = this.services.store.settings.pages;
    const exists = (pageKey: string) => {
      const [kind, ...rest] = pageKey.split(":");
      const ref = rest.join(":");
      if (kind === "page") return pages.some((p) => p.id === ref);
      if (kind === "note") return !!vault.getFileByPath(ref);
      if (kind === "folder") return !!vault.getFolderByPath(ref);
      return true;
    };
    this.app.saveLocalStorage(COLLAPSED_KEY, pruneFolds([...ids], exists));
  }

  /**
   * Decide which cards show. Unfiltered, a section shows its first cards
   * plus any "See more" has revealed. Filtering searches every card,
   * held back or not, and opens folded sections while the query lasts.
   */
  private applyFilter(): void {
    const body = this.shell?.body;
    if (!body) return;
    const q = this.query.trim().toLowerCase();
    body.toggleClass("is-filtering", q !== "");
    // The first batch of what the page shows, in page order (D36): on
    // opening, its first cards; with a filter, its first matches. The
    // same cards each time, so calling this again draws nothing new.
    const sections = [...this.drawing.entries()];
    let matches = 0;
    const cards = sections.reduce((sum, [, section]) => sum + section.cards.length, 0);
    const wants = sections.map(([id, section]) => this.wanted(id, section));
    firstDraw(wants).forEach((positions, i) => this.drawCards(sections[i][1], positions));
    for (const el of body.findAll(".hc-section")) {
      const id = el.dataset.hcSection ?? "";
      const section = this.drawing.get(id);
      if (!section) {
        // A section with no cards keeps its "no notes" line, unless a
        // filter is open, which hides it as noise.
        el.toggleClass("is-hidden", q !== "");
        continue;
      }
      const limit = this.revealed.get(id) ?? section.base;
      // Beyond the first batch, a section draws in batches as its Show
      // more cards button nears the screen (see drawNext).
      const wanted = this.wanted(id, section);
      const more = wanted.some((i) => !section.drawn[i]);
      if (section.showMore) {
        section.showMore.toggleClass("is-hidden", !more);
        // Observing afresh asks again whether the button is near.
        if (more) this.nearing?.observe(section.showMore);
        else this.nearing?.unobserve(section.showMore);
      }
      const shown = shownCards(section.search, limit, q);
      for (const card of el.findAll(".hc-card")) {
        card.toggleClass("is-hidden", !shown[Number(card.dataset.hcIndex ?? "0")]);
      }
      const count = shown.filter(Boolean).length;
      matches += count;
      el.find(".hc-count")?.setText(String(count));
      const canMore = limit < section.cards.length;
      const canFewer = limit > section.base;
      el.find(".hc-more")?.toggleClass("is-hidden", !canMore);
      el.find(".hc-less")?.toggleClass("is-hidden", !canFewer);
      el.find(".hc-more-row")?.toggleClass("is-hidden", q !== "" || !(canMore || canFewer));
      // A section the filter emptied is noise.
      el.toggleClass("is-hidden", q !== "" && count === 0);
      this.staggered?.sync(el);
      section.shelf?.sync();
    }
    this.paintHandoff(matches, cards);
  }

  private paintHandoff(matches: number, cards: number): void {
    const shell = this.shell;
    if (!shell) return;
    const { shown, hot, message } = handoffState(this.query, matches, cards);
    shell.handoff.toggle(shown);
    shell.handoff.toggleClass("is-hot", hot);
    shell.handoffText.setText(`Search the vault for “${this.query.trim()}”`);
    shell.noMatch.toggle(message);
    if (message) shell.noMatchText.setText(noMatchText(this.query, !!this.ref.pictures));
  }

  private searchVault(): void {
    if (!this.query.trim()) return;
    activeWindow.open(vaultSearchUri(this.app.vault.getName(), this.query));
  }

}

/** What a page's dateline says about its scope; empty when it has none to say. */
function datelineScope(page: ResolvedPage): string {
  const { scope } = page;
  if (page.note) return page.note.split("/").slice(0, -1).join(" / ");
  switch (scope.kind) {
    case "folder":
      // The folders above this one place it; its own name is the title.
      return scope.folder.split("/").slice(0, -1).join(" / ");
    case "all":
      return "";
    default:
      return scopeSummary(scope).replace(/^[^:]+: /, "");
  }
}

/** A section's cards: all it can reveal, and the element of each one drawn. */
interface SectionCards {
  el: HTMLElement;
  cards: readonly CardItem[];
  search: readonly string[];
  /** The section's own count, before See more. */
  base: number;
  /** Each card's element once drawn, by position; null until then. */
  drawn: (HTMLElement | null)[];
  menuContext: CardMenuContext;
  dragId: string | null;
  /** Show more cards, after the drawn cards while some are undrawn. */
  showMore: HTMLElement | null;
  shelf?: ReturnType<typeof shelfControls>;
}
