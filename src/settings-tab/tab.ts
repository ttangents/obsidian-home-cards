/**
 * The settings tab, declared through Obsidian's settings definitions
 * (1.13+), so Obsidian draws every row in its own style and lists each
 * setting in its settings search.
 *
 * Controls bind to settings keys. `getControlValue` and `setControlValue`
 * route every read and write through this tab: writes go through the
 * store's `touch()`, which saves once a burst of edits stops and redraws
 * open views. Virtual keys bind to the card defaults and picture stand-in.
 *
 * Sections are a list: each row carries its visibility toggle, an edit
 * button that opens the section editor, a delete button and a drag
 * handle. Obsidian draws the last two for every row of a list. Folder
 * pages with sections of their own, and the images added as backgrounds,
 * are lists too.
 */

import { PluginSettingTab, type EventRef, type Plugin, type Setting, type SettingDefinitionItem } from "obsidian";
import { chooseImage, type BackgroundStore } from "../render/backgrounds";
import type { PageActions } from "../render/page-actions";
import { renderBackgroundPicker } from "../render/swatches";
import { partnerOf, setPartner } from "../settings/custom-background";
import { normalizeFolderPath } from "../settings/folders";
import { cardDefaultsOf, newCardSection } from "../settings/normalize";
import { scopeSummary } from "../settings/pages";
import {
  BACKGROUND_FITS,
  CARD_DESIGNS,
  defaultSettings,
  duplicateSection,
  isChoice,
  labelOf,
  LIMITS,
  sectionTitle,
  SURFACES,
  VIEW_MODES,
  type CustomBackground,
  type HomeCardsSettings,
} from "../settings/schema";
import type { SettingsAccess } from "../settings/store";
import { BackgroundModal } from "./background-modal";
import { PageModal } from "./page-modal";
import { SectionModal, type EditorContext } from "./section-modal";
import { choiceOptions, sectionSummary } from "./widgets";

/** Settings no control binds to: lists and editors of their own, and records the plugin keeps. */
const COLLECTIONS = ["version", "sections", "pages", "marks", "customBackgrounds", "lastShownVersion", "cardDefaults"] as const;

/** Settings a control binds to directly. */
type ScalarKey = Exclude<keyof HomeCardsSettings, (typeof COLLECTIONS)[number]>;

const DEFAULTS = defaultSettings();

/** Dropdown keys, with the registry each value must belong to. */
const CHOICES = {
  defaultView: VIEW_MODES,
  cardSurface: SURFACES,
} as const;

/**
 * Text fields whose stored form differs from what is typed: trimmed, and
 * an empty entry falls back to the default rather than storing nothing.
 */
const TEXT_RULES: Partial<Record<ScalarKey, (typed: string) => string>> = {
  typeProperty: (v) => v.trim() || DEFAULTS.typeProperty,
  summaryProperty: (v) => v.trim(),
};

/** The glyph dropdown stands for two stored flags. */
const GLYPH = "glyph";
const GLYPH_OPTIONS = { letter: "Note initial", typify: "Icon from Typify", folder: "Picture from a folder" };
const DEFAULT_DESIGN = "defaultCardDesign";
const DEFAULT_SUMMARY_LINES = "defaultCardSummaryLines";
const SUMMARY_LINES = Object.fromEntries(Array.from({ length: LIMITS.dekLines.max + 1 }, (_, lines) =>
  [String(lines), lines ? String(lines) : "None"]));

/** What the settings tab uses from the rest of the plugin; main.ts supplies it. */
export interface SettingsTabServices {
  editor: EditorContext;
  pages: PageActions;
  backgrounds: BackgroundStore;
  /** Opens the release notes. */
  showWhatsNew(): void;
  /** The installed version, from the manifest. */
  version: string;
  /** Subscribe to changes in the list of pages and to reloads from sync. */
  onPagesChanged(callback: () => void): EventRef;
}

export class HomeCardsSettingTab extends PluginSettingTab {
  private readonly store: SettingsAccess;

  constructor(
    plugin: Plugin,
    private readonly services: SettingsTabServices
  ) {
    super(plugin.app, plugin);
    this.store = services.editor.store;
    // Pages also change from the command palette and from a page's own
    // header, and settings arrive from other devices, while this tab is
    // closed or open; its rows follow.
    plugin.registerEvent(services.onPagesChanged(() => this.update()));
  }

  /** Obsidian calls this when the tab closes: write any pending edit. */
  hide(): void {
    super.hide();
    void this.store.flush();
  }

  // ------------------------------------------------------------ bindings

  getControlValue(key: string): unknown {
    const s = this.store.settings;
    if (key === GLYPH) return s.standInFromFolder ? "folder" : s.showGlyph && s.typifyIcons ? "typify" : "letter";
    if (key === DEFAULT_DESIGN) return cardDefaultsOf(s).design;
    if (key === DEFAULT_SUMMARY_LINES) return String(cardDefaultsOf(s).summaryLines);
    if (key === "defaultView") return s.defaultView === "list" || s.defaultView === "rows" ? "rows" : "grid";
    if (key === "webImages") return s.webImages === true;
    return isScalarKey(key) ? s[key] : undefined;
  }

  setControlValue(key: string, value: unknown): void {
    const s = this.store.settings;
    if (key === GLYPH) {
      if (value !== "letter" && value !== "typify" && value !== "folder") return;
      s.showGlyph = true;
      s.typifyIcons = value === "typify";
      s.standInFromFolder = value === "folder";
    } else if (key === "standInFolder") {
      if (typeof value !== "string") return;
      s.standInFolder = normalizeFolderPath(value);
    } else if (key === DEFAULT_DESIGN) {
      if (!isChoice(CARD_DESIGNS, value)) return;
      s.cardDefaults = { ...cardDefaultsOf(s), design: value };
    } else if (key === DEFAULT_SUMMARY_LINES) {
      if (typeof value !== "string" || !Object.prototype.hasOwnProperty.call(SUMMARY_LINES, value)) return;
      s.cardDefaults = { ...cardDefaultsOf(s), summaryLines: Number(value) };
    } else if (key === "webImages") {
      if (typeof value !== "boolean") return;
      s.webImages = value;
    } else if (isScalarKey(key)) {
      const next = coerce(key, value, s[key]);
      if (next === undefined) return;
      // `coerce` has checked the value's kind against the stored one.
      Object.assign(s, { [key]: next });
    } else {
      return;
    }
    this.store.touch();
    // Rows that show or hide with this value re-check their predicates.
    this.refreshDomState();
  }

  // --------------------------------------------------------- definitions

  /**
   * Called on every redraw and once at startup for the search index, so
   * it only describes rows; the vault-wide work (the property list for
   * the section editor) waits until a row is drawn or a modal opens.
   */
  getSettingDefinitions(): SettingDefinitionItem[] {
    const s = this.store.settings;
    return [
      ...this.general(),
      this.sectionList(s),
      this.pageList(s),
      this.cardsGroup(s),
      this.textGroup(),
      this.appearanceGroup(),
      this.backgroundList(s),
      this.headerGroup(s),
    ];
  }

  private general(): SettingDefinitionItem[] {
    return [
      {
        name: "Open on startup",
        desc: "Show the home page when Obsidian opens.",
        control: { type: "toggle", key: "openOnStartup" },
      },
      {
        name: "Close the right sidebar on pages",
        desc: "The right sidebar shows the last note you opened, which is not on screen on the home page or a page of cards. Home Cards closes it there and opens it again when you go back to a note.",
        aliases: ["hide sidebar", "properties panel"],
        control: { type: "toggle", key: "closeSidebarOnPages" },
      },
      {
        name: "Default view",
        desc: "The layout the home page opens in. The header switches it for the current page.",
        control: { type: "dropdown", key: "defaultView", options: choiceOptions(VIEW_MODES) },
      },
      {
        name: "One section per note",
        desc: "Show each note only in the first section that claims it, so section order sets precedence.",
        control: { type: "toggle", key: "dedupe" },
      },
      {
        name: "Rediscover notes untouched for",
        desc: "In months. Rediscover sections and the shuffle button draw from these notes.",
        aliases: ["random note", "forgotten notes"],
        control: {
          type: "slider",
          key: "rediscoverMonths",
          min: LIMITS.rediscoverMonths.min,
          max: LIMITS.rediscoverMonths.max,
          step: 1,
        },
      },
      {
        name: "Snoozed and passed-over notes",
        desc: "Cards you snoozed, or told Rediscover to pass over, from their menus. Clearing brings them back; pins stay.",
        aliases: ["snooze", "don't rediscover"],
        render: (setting) => {
          const marks = this.store.settings.marks;
          const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
          setting
            .addButton((b) =>
              b
                .setButtonText(`Clear ${count(Object.keys(marks.snoozed).length, "snooze", "snoozes")}`)
                .setDisabled(!Object.keys(marks.snoozed).length)
                .onClick(() => {
                  this.store.settings.marks.snoozed = {};
                  void this.restructure();
                })
            )
            .addButton((b) =>
              b
                .setButtonText(`Clear ${count(marks.quiet.length, "passed-over note", "passed-over notes")}`)
                .setDisabled(!marks.quiet.length)
                .onClick(() => {
                  this.store.settings.marks.quiet = [];
                  void this.restructure();
                })
            );
        },
      },
      {
        name: "Announce updates",
        desc: "After Home Cards updates, show a note at the top of the home page that opens the release notes.",
        aliases: ["what's new", "release notes", "changelog"],
        control: { type: "toggle", key: "showReleaseNotes" },
      },
      {
        name: "What's new",
        desc: `Release notes for Home Cards ${this.services.version} and the releases before it.`,
        aliases: ["release notes", "changelog"],
        render: (setting) => {
          setting.addButton((b) => b.setButtonText("Show").onClick(() => this.services.showWhatsNew()));
        },
      },
    ];
  }

  /**
   * One row per section, in page order. Obsidian adds the delete button
   * and drag handle; each row adds its toggle and edit button. Callbacks
   * look the section up by its id, which survives reordering.
   */
  private sectionList(s: HomeCardsSettings): SettingDefinitionItem {
    const find = (id: string) => this.store.settings.sections.find((c) => c.id === id);
    return {
      type: "list",
      heading: "Sections",
      emptyState: "No sections. Add one to fill the home page.",
      addItem: {
        name: "Add section",
        action: () => {
          const cfg = newCardSection(this.store.settings);
          this.store.settings.sections.push(cfg);
          void this.restructure();
          this.editSection(cfg.id, true);
        },
      },
      onReorder: (from, to) => {
        const list = this.store.settings.sections;
        const [moved] = list.splice(from, 1);
        if (moved) list.splice(to, 0, moved);
        void this.restructure();
      },
      onDelete: (index) => {
        this.store.settings.sections.splice(index, 1);
        void this.restructure();
      },
      items: s.sections.map((cfg) => ({
        name: sectionTitle(cfg),
        desc: sectionSummary(cfg),
        searchable: false,
        render: (setting: Setting) => {
          setting
            .addToggle((t) =>
              t
                .setTooltip("Show this section")
                .setValue(cfg.enabled)
                .onChange((on) => {
                  const live = find(cfg.id);
                  if (!live) return;
                  live.enabled = on;
                  this.store.touch();
                })
            )
            .addExtraButton((b) =>
              b
                .setIcon("pencil")
                .setTooltip("Edit section")
                .onClick(() => this.editSection(cfg.id))
            )
            .addExtraButton((b) =>
              b
                .setIcon("copy")
                .setTooltip("Duplicate section")
                .onClick(() => {
                  const list = this.store.settings.sections;
                  const at = list.findIndex((section) => section.id === cfg.id);
                  if (at === -1) return;
                  list.splice(at + 1, 0, duplicateSection(list[at]));
                  void this.restructure();
                })
            );
        },
      })),
    };
  }

  /**
   * Named pages. A folder without an entry here still opens a page, with
   * the home sections limited to it, so this list holds only the pages
   * the user made or customized.
   */
  private pageList(s: HomeCardsSettings): SettingDefinitionItem {
    const { app } = this;
    return {
      type: "list",
      heading: "Pages",
      emptyState:
        "No pages yet. A page shows the notes of one folder, tag or property, with the home sections or sections of its own.",
      addItem: {
        name: "Add page",
        action: () => this.services.pages.create({ open: false, onCreated: () => void this.restructure() }),
      },
      onDelete: (index) => {
        this.store.settings.pages.splice(index, 1);
        void this.restructure();
      },
      items: s.pages.map((page) => {
        const own = page.sections
          ? `${page.sections.length} ${page.sections.length === 1 ? "section" : "sections"}`
          : "home sections";
        const folderGone =
          page.scope.kind === "folder" && page.scope.folder !== "" && !app.vault.getFolderByPath(page.scope.folder);
        return {
          name: page.name,
          desc: `${scopeSummary(page.scope)} · ${own}${folderGone ? " · folder not found" : ""}`,
          searchable: false,
          render: (setting: Setting) => {
            setting
              .addExtraButton((b) =>
                b
                  .setIcon("layout-grid")
                  .setTooltip("Open page")
                  .onClick(() => void this.services.pages.open({ page: page.id }))
              )
              .addExtraButton((b) =>
                b.setIcon("pencil").setTooltip("Edit page").onClick(() => this.editPage(page.id))
              );
          },
        };
      }),
    };
  }

  private cardsGroup(s: HomeCardsSettings): SettingDefinitionItem {
    return {
      type: "group",
      heading: "Cards",
      items: [
        {
          type: "page",
          name: "Default card design",
          desc: "Choose how new sections start and how cards show labels and picture stand-ins.",
          displayValue: () => labelOf(CARD_DESIGNS, cardDefaultsOf(this.store.settings).design),
          items: [
            {
              name: "Design",
              desc: "New sections start with this design. Edit a section to change its design.",
              control: { type: "dropdown", key: DEFAULT_DESIGN, options: choiceOptions(CARD_DESIGNS) },
            },
            {
              name: "Summary lines",
              desc: "Used by new sections and named designs in Bases.",
              control: { type: "dropdown", key: DEFAULT_SUMMARY_LINES, options: SUMMARY_LINES },
            },
            {
              name: "Picture stand-in",
              desc: "When a note has no picture, show its initial, its type icon if Typify supplies one, or a picture from a folder you choose.",
              control: { type: "dropdown", key: GLYPH, options: GLYPH_OPTIONS },
            },
            {
              name: "Stand-in pictures",
              desc: "A note without a picture shows one from this folder, the same one each time. With the folder empty, it shows the note's initial.",
              control: { type: "folder", key: "standInFolder", placeholder: "Folder of pictures" },
              visible: () => s.standInFromFolder,
            },
            {
              name: "Type label",
              desc: "Show the note's type as the first pill on Summary and Cover cards.",
              control: { type: "toggle", key: "showRubric" },
            },
            {
              name: "Type property",
              desc: "The property that holds each note's type.",
              control: { type: "text", key: "typeProperty", placeholder: DEFAULTS.typeProperty },
              visible: () => s.showRubric || s.typifyIcons,
            },
            {
              name: "Type label in accent color",
              desc: "Off uses the theme's muted text color.",
              control: { type: "toggle", key: "accentRubrics" },
              visible: () => s.showRubric,
            },
            {
              name: "Tags",
              desc: "Frontmatter tags first, then inline tags.",
              control: { type: "toggle", key: "showTags" },
            },
            {
              name: "Tags per card",
              control: { type: "slider", key: "maxTags", min: LIMITS.maxTags.min, max: LIMITS.maxTags.max, step: 1 },
              visible: () => s.showTags,
            },
            {
              name: "File size in the footer",
              desc: "Adds each note's size at the end of its card's footer.",
              control: { type: "toggle", key: "showFileSize" },
            },
          ],
        },
        {
          name: "Pictures look",
          desc: "The design and layout every page uses when you switch it to Pictures.",
          aliases: ["gallery", "images"],
          render: (setting) => {
            setting.addButton((b) => b.setButtonText("Edit").onClick(() => this.services.pages.edit({ pictures: true })));
          },
        },
        {
          name: "Image properties",
          desc: "Properties that name a card's image, in order of preference, separated by commas.",
          control: { type: "text", key: "imageProperties", placeholder: "cover, image, banner" },
        },
        {
          name: "Web images",
          desc: "Load HTTPS images from notes when a vault image is unavailable. Image hosts receive these requests.",
          control: { type: "toggle", key: "webImages" },
        },
      ],
    };
  }

  private textGroup(): SettingDefinitionItem {
    return {
      type: "group",
      heading: "Card text",
      items: [
        {
          name: "Summary property",
          desc: "When a note has this property, its value replaces the opening sentence.",
          control: { type: "text", key: "summaryProperty", placeholder: "summary" },
        },
        {
          name: "Skip openings that begin with",
          desc: "Comma separated. Home Cards passes over a first sentence that starts with one of these.",
          control: { type: "text", key: "boilerplateOpeners", placeholder: "this note, this page" },
        },
        {
          name: "Remove from titles",
          desc: "Comma separated prefixes to drop from card titles.",
          control: { type: "text", key: "titlePrefixes", placeholder: "(Draft)" },
        },
        {
          name: "Remove trailing dates from titles",
          desc: "Drops a date stamp at the end of a title, such as 2026-10-14.",
          control: { type: "toggle", key: "stripTrailingDates" },
        },
      ],
    };
  }

  private appearanceGroup(): SettingDefinitionItem {
    return {
      type: "group",
      heading: "Appearance",
      items: [
        {
          name: "Minimum card width",
          desc: "Cards reflow to fill the page; this sets how narrow they may get.",
          control: {
            type: "slider",
            key: "cardMinWidth",
            min: LIMITS.cardMinWidth.min,
            max: LIMITS.cardMinWidth.max,
            step: 2,
            displayFormat: (v) => `${v}px`,
          },
        },
        {
          name: "Card surface",
          desc: "Flat uses the theme's panel color and a thin border. Elevated lifts each card on a shadow. Frosted lets a background pattern show through, blurred.",
          control: { type: "dropdown", key: "cardSurface", options: choiceOptions(SURFACES) },
        },
        {
          name: "Background",
          desc: "Plain follows the theme. Each pattern has a light and a dark version that follow the theme's mode.",
          aliases: ["pattern", "wallpaper"],
          render: (setting: Setting) => {
            setting.settingEl.addClass("hc-picker-row");
            // A redraw of the tab can render this row into the element it
            // already filled; clear the old grid so there is only ever one.
            setting.settingEl.findAll(".hc-swatches").forEach((grid) => grid.remove());
            renderBackgroundPicker(setting.settingEl, this.store, this.services.backgrounds);
          },
        },
      ],
    };
  }

  /**
   * Images the user added as backgrounds. Their files live in the
   * plugin's own folder; deleting a row deletes its file.
   */
  private backgroundList(s: HomeCardsSettings): SettingDefinitionItem {
    return {
      type: "list",
      heading: "Your backgrounds",
      emptyState:
        "Add a PNG, JPEG, WebP or GIF to use as the page background. Home Cards keeps a resized copy in its own plugin folder and leaves your vault's files alone.",
      addItem: {
        name: "Add image",
        action: () =>
          chooseImage((file) =>
            new BackgroundModal(this.app, this.store, this.services.backgrounds, { kind: "add", file }, () =>
              void this.restructure()
            ).open()
          ),
      },
      onDelete: (index) => void this.deleteBackground(index),
      items: s.customBackgrounds.map((bg) => ({
        name: bg.label,
        desc: backgroundSummary(s.customBackgrounds, bg),
        searchable: false,
        render: (setting: Setting) => {
          setting.addExtraButton((b) =>
            b
              .setIcon("pencil")
              .setTooltip("Edit background")
              .onClick(() =>
                new BackgroundModal(
                  this.app,
                  this.store,
                  this.services.backgrounds,
                  { kind: "edit", background: bg },
                  () => void this.restructure()
                ).open()
              )
          );
          // A sync may bring the settings before the image; say so rather than show a blank swatch.
          void this.services.backgrounds.exists(bg).then((found) => {
            if (!found) setting.setDesc("The image file is missing. Remove this entry or add the image again.");
          });
        },
      })),
    };
  }

  private headerGroup(s: HomeCardsSettings): SettingDefinitionItem {
    return {
      type: "group",
      heading: "Header",
      items: [
        {
          name: "Greeting",
          desc: "Follows the time of day and the calendar, with a word from another language now and then.",
          control: { type: "toggle", key: "greetingEnabled" },
        },
        {
          name: "Your name",
          desc: "Some greetings address you by it.",
          control: { type: "text", key: "greetingName", placeholder: "Your name" },
          visible: () => s.greetingEnabled,
        },
        {
          name: "Holiday greetings",
          desc: "Mark fixed-date holidays, such as New Year's Day, from the next time the home page opens.",
          control: { type: "toggle", key: "greetingOccasions" },
          visible: () => s.greetingEnabled,
        },
        {
          name: "Note count",
          desc: "Show how many notes the vault holds, after the date.",
          control: { type: "toggle", key: "showNoteCount" },
        },
      ],
    };
  }

  // ------------------------------------------------------------- actions

  /** Write now and rebuild the rows, for changes to the section list. */
  private async restructure(): Promise<void> {
    await this.store.commit();
    this.update();
  }

  /** Remove an added background and its file. */
  private async deleteBackground(index: number): Promise<void> {
    const settings = this.store.settings;
    const bg = settings.customBackgrounds[index];
    if (!bg) return;
    // The other image of a pair takes over, so the page keeps a background in its mode.
    const partner = partnerOf(settings.customBackgrounds, bg);
    setPartner(settings.customBackgrounds, bg.id, undefined);
    settings.customBackgrounds.splice(index, 1);
    if (settings.background === bg.id) settings.background = partner?.id ?? "plain";
    await this.store.commit();
    await this.services.backgrounds.remove(bg);
    this.update();
  }

  /** Open the editor for one page; its row redraws when it closes. */
  private editPage(id: string): void {
    const page = this.store.settings.pages.find((p) => p.id === id);
    if (!page) return;
    new PageModal(this.services.editor, page, "edit", () => void this.restructure()).open();
  }

  /** Open the editor for one section; its row redraws when it closes. */
  private editSection(id: string, newSection = false): void {
    const cfg = this.store.settings.sections.find((c) => c.id === id);
    if (!cfg) return;
    new SectionModal(this.services.editor, cfg, () => void this.restructure(), newSection).open();
  }
}

// ----------------------------------------------------------------- helpers

function isScalarKey(key: string): key is ScalarKey {
  return !(COLLECTIONS as readonly string[]).includes(key) && key in DEFAULTS;
}

/**
 * The stored form of a control's value, or undefined to refuse it. The
 * controls only produce values of the right kind; this guards the
 * registries and the text rules.
 */
function coerce(key: ScalarKey, value: unknown, current: unknown): unknown {
  if (key in CHOICES) {
    const registry = CHOICES[key as keyof typeof CHOICES];
    return typeof value === "string" && isChoice(registry, value) ? value : undefined;
  }
  if (typeof value !== typeof current) return undefined;
  const rule = TEXT_RULES[key];
  return rule && typeof value === "string" ? rule(value) : value;
}

/** A background row's summary: its use, fade, mode and partner. */
function backgroundSummary(list: readonly CustomBackground[], bg: CustomBackground): string {
  const parts = [labelOf(BACKGROUND_FITS, bg.fit), `${bg.fade}% fade`];
  if (bg.mode !== "both") {
    const partner = partnerOf(list, bg);
    parts.push(partner ? `${bg.mode} mode, paired with ${partner.label}` : `${bg.mode} mode only`);
  }
  return parts.join(" · ");
}
