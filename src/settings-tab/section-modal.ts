/**
 * The section editor: one section's source, size, filters and sort, in a
 * modal opened from its row in the settings tab.
 *
 * Edits apply as they are made: a keystroke or slider tick calls the
 * plugin's `touch()`, which saves once the edits stop and redraws open
 * home pages, so the page behind the modal follows along. A change that
 * adds or removes fields (a new source or property) redraws the modal.
 * Closing it hands control back to the tab, which redraws the row. While
 * it is open, settings that sync brings wait (see SettingsStore.hold).
 */

import { markEmptySettingInfo } from "./empty-info";
import { Modal, Setting, type App, type DropdownComponent, type TFile } from "obsidian";
import type { PictureShapes } from "../compose/picture-shapes";
import { buildCard, type DekSource } from "../compose/card";
import { RELATE_INCOMPATIBLE, type RelateStatus } from "../compose/relate";
import { cardPictureSelection, IMAGE_FILE, standInPictures } from "../compose/images";
import { discoverPropertyTypes } from "../compose/vault";
import { renderCardPreview } from "../render/card";
import { cardDefaultsOf, cardImageOf, sectionCardDesign, selectSectionSource } from "../settings/normalize";
import { isVaultNote } from "../vault-note";
import {
  autoTitle,
  CARD_DESIGNS,
  CARD_PICTURE_FITS,
  CARD_PICTURE_SHAPES,
  WITHOUT_PICTURE_CHOICES,
  effectiveSectionLayout,
  sectionLayouts,
  offersWithoutPicture,
  usesStaggeredColumns,
  PICTURE_SOURCES,
  FILE_FIELDS,
  isChoice,
  isGenerated,
  isPictureKind,
  needsRelate,
  REDISCOVER_STRATEGIES,
  LIMITS,
  SECTION_KINDS,
  TODAY_DUE_PROPERTY,
  sectionTitle,
  type SectionCardDesign,
  type SectionConfig,
  type SectionKind,
  type ValueType,
} from "../settings/schema";
import type { SettingsAccess } from "../settings/store";
import { renderConditionList } from "./condition-list";
import { addChoices, cssClassSetting, editorDisclosure, labelSettingControl } from "./widgets";

/** What a source draws on, where that is not obvious from its name. */
const SOURCE_NOTES: Partial<Record<SectionKind, string>> = {
  pinned: "Notes you pin from a card's menu, the latest pin first. A Pinned section always leads the page, and it stays hidden while you have no pins.",
  continue: "Your latest work session on this device, then notes edited during it, then the session before.",
  today: "Due notes, Continue working, notes created since yesterday, and one Rediscover pick.",
  related: "Notes linked to what you opened most recently, or sharing links or tags with it.",
  "recent-opened": "Notes opened on this device, the latest first.",
  relate: "Notes from a search in the Relate plugin, which reads relationships, chains of links and dates. Each card says why it matches.",
};

const LAYOUT_DESCRIPTIONS: Record<SectionCardDesign["layout"], string> = {
  grid: "Cards line up in rows.",
  "staggered-columns": "Cards of different heights fit together in columns.",
  shelf: "Cards stay in one row that scrolls sideways.",
};

/** Free-text section fields bound by the same kind of row. */
type TextKey = "todayDateProperty" | "propertyValue" | "tag" | "filterTags" | "filterProps" | "filterFolders" | "query";

/** What the section and page editors use from the rest of the plugin; main.ts supplies it. */
export interface EditorContext {
  app: App;
  store: SettingsAccess;
  /** Reads the preview note using the same bounded cache as the page. */
  getDek: DekSource;
  pictureShapes?: PictureShapes;
  /** Whether Relate runs, and whether Home Cards can use it. */
  relateStatus(): RelateStatus;
}

export class SectionModal extends Modal {
  /** Frontmatter keys and their types, gathered once per opening: the walk is vault-wide. */
  private types: ReadonlyMap<string, ValueType> = new Map();
  private properties: readonly string[] = [];
  private previewFile: TFile | null = null;
  private previewEpoch = 0;
  /** Lets a reload from sync proceed once the modal closes; see SettingsStore.hold. */
  private release: (() => void) | null = null;

  constructor(
    private readonly context: EditorContext,
    private readonly cfg: SectionConfig,
    private readonly onDone: () => void,
    private useSourceDefault = false
  ) {
    super(context.app);
  }

  private stopMarking: (() => void) | null = null;

  onOpen(): void {
    this.release = this.context.store.hold();
    this.types = discoverPropertyTypes(this.app);
    this.properties = [...this.types.keys()];
    const active = this.app.workspace.getActiveFile();
    this.previewFile = isPictureKind(this.cfg.kind)
      ? (this.app.vault.getFiles().find((file) => IMAGE_FILE.test(file.path)) ?? null)
      : isVaultNote(this.app, active) ? active : (this.app.vault.getMarkdownFiles()[0] ?? null);
    this.modalEl.addClass("hc-section-modal", "hc-polished-editor");
    this.stopMarking = markEmptySettingInfo(this.contentEl);
    this.draw();
  }

  onClose(): void {
    this.stopMarking?.();
    this.stopMarking = null;
    this.previewEpoch++;
    this.contentEl.empty();
    this.onDone();
    this.release?.();
    this.release = null;
  }

  /** Draw every field for the current source. */
  private draw(): void {
    const { cfg, contentEl } = this;
    const active = contentEl.ownerDocument.activeElement;
    const focusKey = contentEl.contains(active) ? active?.getAttribute("data-hc-editor-focus") : null;
    const scroll = contentEl.scrollTop;
    const open = new Set(Array.from(contentEl.querySelectorAll("details[open] > summary"), (el) => el.textContent));
    contentEl.empty();
    if (isPictureKind(cfg.kind)) {
      this.setTitle("Pictures look");
      const look = contentEl.createDiv({ cls: "hc-editor-group" });
      look.createEl("p", { cls: "setting-item-description", text: "Every page shows its pictures this way." });
      this.drawCardDesign(look);
      return;
    }
    this.setTitle(sectionTitle(cfg));

    // The heading's placeholder and the modal title follow the fields
    // they derive from as those are typed into.
    let heading: { setPlaceholder(text: string): unknown } | null = null;
    const touch = () => {
      this.setTitle(sectionTitle(cfg));
      heading?.setPlaceholder(autoTitle(cfg));
      this.context.store.touch();
    };
    const redraw = () => {
      this.context.store.touch();
      this.draw();
    };
    const source = contentEl.createDiv({ cls: "hc-editor-group" });
    source.createEl("h2", { cls: "hc-editor-heading", text: "Section" });
    let group = source;
    const row = (name: string, desc?: string) => {
      const setting = new Setting(group).setName(name);
      if (desc) setting.setDesc(desc);
      return setting;
    };
    const text = (name: string, desc: string, placeholder: string, key: TextKey) => {
      const setting = row(name, desc);
      setting.addText((t) => {
        labelSettingControl(setting, t.inputEl);
        t
          .setPlaceholder(placeholder)
          .setValue(cfg[key] ?? "")
          .onChange((v) => {
            cfg[key] = v;
            touch();
          });
      });
    };

    const title = row("Heading", "Leave empty to follow the source.");
    title.addText((t) => {
      labelSettingControl(title, t.inputEl);
      (heading = t)
        .setPlaceholder(autoTitle(cfg))
        .setValue(cfg.title)
        .onChange((v) => {
          cfg.title = v;
          touch();
        });
    });

    // Sources that need Relate appear while it runs, or when this section
    // already uses one; sources for a note's page never appear.
    const relate = this.context.relateStatus() === "present";
    const offered = <T extends { readonly id: string }>(list: readonly T[], current: string) =>
      list.filter((k) => (relate || k.id === current || !needsRelate(k)));
    const kinds = offered(SECTION_KINDS, cfg.kind).filter((k) => k.id === cfg.kind || !isGenerated(k.id));
    const sourceSetting = row("Source", SOURCE_NOTES[cfg.kind] ?? "");
    sourceSetting.addDropdown((d) => {
      labelSettingControl(sourceSetting, d.selectEl);
      d.selectEl.dataset.hcEditorFocus = "source";
      addChoices(d, kinds)
        .setValue(cfg.kind)
        .onChange((v) => {
          if (!isChoice(SECTION_KINDS, v)) return;
          const defaults = this.useSourceDefault ? cardDefaultsOf(this.context.store.settings) : undefined;
          selectSectionSource(cfg, v, defaults);
          redraw();
        });
    });

    const cards = row("Cards", "How many the section shows before See more.");
    cards.addSlider((sl) => {
      labelSettingControl(cards, sl.sliderEl);
      sl
        .setLimits(LIMITS.count.min, LIMITS.count.max, 1)
        .setValue(cfg.count)
        .onChange((v) => {
          cfg.count = v;
          touch();
        });
    });

    if (cfg.kind === "today") {
      text("Due date property", "Looks for dates due today or earlier. Leave blank to use due.", TODAY_DUE_PROPERTY, "todayDateProperty");
    }

    if (cfg.kind === "rediscover") {
      const strategy = REDISCOVER_STRATEGIES.find((st) => st.id === cfg.strategy);
      const setting = row("Strategy", strategy?.desc ?? "");
      setting.addDropdown((d) => {
        labelSettingControl(setting, d.selectEl);
        d.selectEl.dataset.hcEditorFocus = "strategy";
        addChoices(d, offered(REDISCOVER_STRATEGIES, cfg.strategy))
          .setValue(cfg.strategy)
          .onChange((v) => {
            if (!isChoice(REDISCOVER_STRATEGIES, v)) return;
            cfg.strategy = v;
            redraw();
          });
      });
    }

    if (cfg.kind === "property") {
      const desc = this.properties.length
        ? "Only notes with this property appear here."
        : "The notes in this vault have no properties yet.";
      const setting = row("Property", desc);
      setting.addDropdown((d) => {
        labelSettingControl(setting, d.selectEl);
        d.selectEl.dataset.hcEditorFocus = "property";
        this.propertyOptions(d.addOption("", "Pick a property"), cfg.propertyKey);
        d.setValue(cfg.propertyKey).onChange((v) => {
          cfg.propertyKey = v;
          if (!cfg.sortKey) cfg.sortKey = v;
          redraw();
        });
      });
      text("Value", "Optional. Leave empty to include every note with the property.", "Report", "propertyValue");
    }

    if (cfg.kind === "relate") {
      const status = this.context.relateStatus();
      text(
        "Search",
        status === "present"
          ? "Any search Relate understands."
          : status === "incompatible"
            ? RELATE_INCOMPATIBLE
            : "Relate is not running, so this section stays empty until it is.",
        "notes of Q3 Plan this week",
        "query"
      );
    }

    if (cfg.kind === "tag") {
      text("Tag", "Matches the tag and any tag nested under it.", "project/active", "tag");
    }

    if (cfg.kind === "property" || cfg.kind === "tag") {
      const sort = row("Sort by", "Notes without the property sort by when they last changed.");
      sort
        .addDropdown((d) => {
          labelSettingControl(sort, d.selectEl);
          this.propertyOptions(d.addOption("", "File modified"), cfg.sortKey);
          d.setValue(cfg.sortKey).onChange((v) => {
            cfg.sortKey = v;
            this.context.store.touch();
          });
        })
        .addDropdown((d) => {
          labelSettingControl(sort, d.selectEl, "Sort direction");
          d
            .addOption("desc", "Newest first")
            .addOption("asc", "Oldest first")
            .setValue(cfg.sortDir)
            .onChange((v) => {
              cfg.sortDir = v === "asc" ? "asc" : "desc";
              this.context.store.touch();
            });
        });
    }

    group = contentEl.createDiv({ cls: "hc-editor-group" });
    group.createEl("h2", { cls: "hc-editor-heading", text: "Filters" });
    text("Tags", "Comma separated. A tag includes the tags nested under it.", "project/active, reading", "filterTags");
    text("Properties", "A key requires the property; key=value matches its value.", "status=active, author", "filterProps");
    text("Folders", "A pattern with a slash matches a path; anything else matches a folder name. Start a pattern with ! to leave those folders out.", "/Projects/*, !archive", "filterFolders");

    const conditions = group.createDiv({ cls: "hc-editor-conditions" });
    conditions.createEl("h3", { cls: "hc-editor-heading", text: "Conditions" });
    conditions.createEl("p", { cls: "setting-item-description", text: "A note must meet every condition." });
    renderConditionList(conditions, cfg.conditions, this.types, () => this.context.store.touch(), () => this.draw());

    const appearance = contentEl.createDiv({ cls: "hc-editor-group" });
    appearance.createEl("h2", { cls: "hc-editor-heading", text: "Appearance" });
    this.drawCardDesign(appearance);

    const { body: advanced } = editorDisclosure(contentEl.createDiv({ cls: "hc-editor-group" }), "Advanced");
    cssClassSetting(advanced, "section", cfg.cssClass, (value) => {
      cfg.cssClass = value;
      this.context.store.touch();
    });
    for (const details of contentEl.querySelectorAll<HTMLDetailsElement>("details")) {
      details.open = open.has(details.querySelector("summary")?.textContent ?? "");
    }
    contentEl.scrollTop = scroll;
    if (focusKey) {
      const replacement = contentEl.querySelector<HTMLElement>(`[data-hc-editor-focus="${focusKey}"]`);
      const fallback = focusKey.startsWith("remove-condition-")
        ? contentEl.querySelector<HTMLElement>('[data-hc-editor-focus="add-condition"]')
        : null;
      (replacement ?? fallback)?.focus();
    }
  }

  /** Edit the named design without replacing the rest of the section editor. */
  private drawCardDesign(parent: HTMLElement): void {
    const settings = this.context.store.settings;
    const existing = sectionCardDesign(this.cfg, settings);
    const design: SectionCardDesign = { ...existing, propertiesShown: [...existing.propertiesShown] };
    const choice = new Setting(parent).setName("Card design");
    const layout = new Setting(parent).setName("Layout");
    const layoutPreview = layout.controlEl.createSpan({ cls: "hc-layout-preview", attr: { "aria-hidden": "true" } });
    for (let i = 0; i < 4; i++) layoutPreview.createSpan();
    const previewGroup = parent.createDiv({ cls: "hc-editor-preview" });
    previewGroup.createEl("h3", { cls: "hc-editor-heading", text: "Card preview" });
    const preview = previewGroup.createDiv({ cls: "home-cards hc-card-preview", attr: {
      "data-surface": settings.cardSurface, "data-view": "grid",
    } });
    const { details: disclosure, body: details } = editorDisclosure(parent, "Details");
    disclosure.classList.add("hc-card-editor-detail");
    const picture = new Setting(details).setName("Picture");
    const fit = new Setting(details).setName("Picture fit");
    const shape = new Setting(details).setName("Frame shape");
    const without = new Setting(details).setName("Cards without a picture")
      .setDesc("A stand-in is a picture from your stand-in folder. Without one, covers show the note's icon or initial and posters show text.");
    const byline = new Setting(details).setName("Under the title");
    const fields = new Setting(details).setName("Properties shown").setDesc("In the order shown on the card.");
    const lines = new Setting(details).setName("Summary lines");

    const pictures = isPictureKind(this.cfg.kind);
    const show = (setting: Setting, visible: boolean) => { setting.settingEl.hidden = !visible; };
    for (const item of [layout, picture, fit, shape, without, byline, fields, lines]) item.settingEl.addClass("hc-card-editor-detail");
    let layoutControl: DropdownComponent;
    let previousDesign: SectionCardDesign["design"] | undefined;
    const update = () => {
      const row = design.design === "row";
      const detailed = design.design === "summary" || design.design === "cover";
      disclosure.hidden = row;
      const choices = sectionLayouts(design.design);
      const selected = effectiveSectionLayout(design);
      show(layout, choices.length > 0);
      if (previousDesign !== design.design) {
        layoutControl.selectEl.empty();
        addChoices(layoutControl, choices);
        previousDesign = design.design;
      }
      layoutControl.setValue(selected);
      layout.setDesc(LAYOUT_DESCRIPTIONS[selected]);
      layoutPreview.dataset.layout = selected;
      const staggered = selected === "staggered-columns";
      preview.toggleClass("hc-staggered-preview", staggered);
      show(fit, design.picture !== "none");
      show(shape, !staggered && design.picture !== "none" && design.pictureFit === "crop" && design.design !== "summary");
      show(picture, !pictures);
      show(without, !pictures && offersWithoutPicture({ design: design.design, layout: selected }) && design.picture !== "none");
      show(fields, detailed || design.design === "poster");
      show(lines, detailed || design.design === "poster");
      fields.setDesc(design.design === "poster" ? "A Poster shows the first property only if no reason or subtitle appears." : "In the order shown on the card.");
      lines.setDesc(design.design === "poster" ? "A Poster can show one summary line when no other detail appears." : "");
      void this.drawCardPreview(preview, design);
    };
    const change = () => {
      this.cfg.card = design;
      if (pictures) this.context.store.settings.picturesCard = design;
      this.context.store.touch();
      update();
    };
    const selectProperty = (key: string, write: (value: string) => void) =>
      (dropdown: DropdownComponent) => {
        dropdown.addOption("", "None");
        for (const field of FILE_FIELDS) dropdown.addOption(field.id, field.label);
        this.propertyOptions(dropdown, key);
        dropdown.setValue(key).onChange(write);
      };
    choice.addDropdown((d) => {
      labelSettingControl(choice, d.selectEl);
      addChoices(d, CARD_DESIGNS).setValue(design.design).onChange((value) => {
        if (!isChoice(CARD_DESIGNS, value)) return;
        this.useSourceDefault = false;
        design.design = value;
        change();
      });
    });
    layout.addDropdown((d) => {
      labelSettingControl(layout, d.selectEl);
      layoutControl = d.onChange((value) => {
        if (!isChoice(sectionLayouts(design.design), value)) return;
        this.useSourceDefault = false;
        design.layout = value;
        change();
      });
    });
    picture.addDropdown((d) => addChoices(d, PICTURE_SOURCES).setValue(design.picture).onChange((value) => {
      if (!isChoice(PICTURE_SOURCES, value)) return;
      design.picture = value;
      change();
    }));
    fit.addDropdown((d) => addChoices(d, CARD_PICTURE_FITS).setValue(design.pictureFit).onChange((value) => {
      if (!isChoice(CARD_PICTURE_FITS, value)) return;
      design.pictureFit = value;
      change();
    }));
    shape.addDropdown((d) => addChoices(d, CARD_PICTURE_SHAPES).setValue(design.pictureShape).onChange((value) => {
      if (!isChoice(CARD_PICTURE_SHAPES, value)) return;
      design.pictureShape = value;
      change();
    }));
    without.addDropdown((d) => addChoices(d, WITHOUT_PICTURE_CHOICES).setValue(design.withoutPicture).onChange((value) => {
      if (!isChoice(WITHOUT_PICTURE_CHOICES, value)) return;
      design.withoutPicture = value;
      change();
    }));
    byline.addDropdown(selectProperty(design.underTitle, (value) => {
      design.underTitle = value;
      change();
    }));
    const fieldControls: DropdownComponent[] = [];
    for (let i = 0; i < LIMITS.fields.max; i++) {
      fields.addDropdown((dropdown) => {
        labelSettingControl(fields, dropdown.selectEl, `Property ${i + 1} to show`);
        fieldControls.push(dropdown);
        selectProperty(design.propertiesShown[i] ?? "", (value) => {
          const next = [...design.propertiesShown];
          next[i] = value;
          design.propertiesShown = next.filter((key, index) => key && next.indexOf(key) === index);
          fieldControls.forEach((control, index) => {
            const key = design.propertiesShown[index] ?? "";
            if (key && !Array.from(control.selectEl.options).some((option) => option.value === key)) {
              control.addOption(key, `${key} (not in vault)`);
            }
            control.setValue(key);
          });
          change();
        })(dropdown);
      });
    }
    lines.addDropdown((d) => {
      d.addOption("0", "None");
      for (let i = 1; i <= LIMITS.dekLines.max; i++) d.addOption(String(i), String(i));
      d.setValue(String(design.summaryLines)).onChange((value) => {
        design.summaryLines = Number(value);
        change();
      });
    });
    for (const setting of [picture, fit, shape, without, byline, lines]) {
      const control = setting.controlEl.querySelector("select");
      if (control) labelSettingControl(setting, control);
    }
    update();
  }

  private async drawCardPreview(parent: HTMLElement, design: SectionCardDesign): Promise<void> {
    const file = this.previewFile;
    const epoch = ++this.previewEpoch;
    if (!file || (isPictureKind(this.cfg.kind) ? this.app.vault.getAbstractFileByPath(file.path) !== file : !isVaultNote(this.app, file))) {
      parent.setText(isPictureKind(this.cfg.kind) ? "Add a picture to see a preview." : "Add a note to see a preview.");
      return;
    }
    const settings = this.context.store.settings;
    try {
      const card = await buildCard({
        settings,
        cacheOf: (note) => this.app.metadataCache.getFileCache(note),
        now: new Date(),
        metaKey: this.cfg.sortKey || this.cfg.propertyKey || "date",
        fields: design.propertiesShown,
        design: { ...design, propertiesShown: [...design.propertiesShown] },
        image: cardImageOf(design),
        pictures: (note, cache) => cardPictureSelection(this.app, note, cache, settings.imageProperties, {
          includeEmbeds: design.picture === "automatic", webImages: settings.webImages === true,
        }),
        // The preview shows the same stand-in the section would.
        fallbackPicture: settings.standInFromFolder ? standInPictures(this.app, settings.standInFolder) : undefined,
        icons: new Map(),
        deks: this.context.getDek,
      }, file);
      if (epoch !== this.previewEpoch || !parent.isConnected) return;
      parent.empty();
      renderCardPreview(parent, card, {
        ...settings, pictureShapes: this.context.pictureShapes, staggered: usesStaggeredColumns(design),
        canLoadWebPictures: () => this.context.store.settings.webImages === true,
      });
    } catch {
      if (epoch === this.previewEpoch && parent.isConnected) parent.setText("Could not read the preview note.");
    }
  }

  /** Every vault property, plus a stored key the vault no longer uses. */
  private propertyOptions(d: { addOption(value: string, label: string): unknown }, stored: string): void {
    for (const k of this.properties) d.addOption(k, k);
    const known = this.properties.includes(stored) || FILE_FIELDS.some((f) => f.id === stored);
    if (stored && !known) d.addOption(stored, `${stored} (not in vault)`);
  }
}
