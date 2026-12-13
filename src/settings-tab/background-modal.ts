/**
 * Add an image as a page background, or change one already added.
 *
 * Adding starts from a file the user picked: the modal shows it as it
 * will look, asks what it is for (a repeating pattern or a single picture)
 * and how strongly the theme's background covers it, and stores it only
 * on "Add background". Editing changes the name, the fade, the mode and
 * the partner of a stored image; its kind stays as it was added, because
 * the image was stored at a size that suits that kind.
 *
 * An image may be for light mode, dark mode or both. One for a single
 * mode can name its version for the other mode, and the page then shows
 * whichever suits the theme.
 */

import { Modal, Notice, Setting, type App } from "obsidian";
import { BackgroundError, backgroundProps, type BackgroundStore } from "../render/backgrounds";
import type { SettingsAccess } from "../settings/store";
import { canPair, CUSTOM_BACKGROUNDS, labelFromFileName, otherMode, setPartner } from "../settings/custom-background";
import { BACKGROUND_FITS, BACKGROUND_MODES, LIMITS, type BackgroundFit, type BackgroundMode, type CustomBackground } from "../settings/schema";
import { addChoices } from "./widgets";

export type BackgroundTarget =
  | { kind: "add"; file: File }
  | { kind: "edit"; background: CustomBackground };

export class BackgroundModal extends Modal {
  private label: string;
  private fit: BackgroundFit = "picture";
  private fade: number;
  private mode: BackgroundMode = "both";
  /** The id of the image's version for the other mode, if any. */
  private partner: string | undefined;
  /** Holds the partner setting, redrawn when the mode or kind changes. */
  private pairingEl: HTMLElement | null = null;
  /** Where the preview loads the image from; revoked when the modal closes. */
  private previewUrl: string;
  private readonly ownsPreviewUrl: boolean;
  /** Width the stored image will have, for a pattern preview. */
  private width = 400;
  private busy = false;
  private preview: HTMLElement | null = null;
  /** Lets a reload from sync proceed once the modal closes; see SettingsStore.hold. */
  private release: (() => void) | null = null;

  constructor(
    app: App,
    private readonly store: SettingsAccess,
    private readonly backgrounds: BackgroundStore,
    private readonly target: BackgroundTarget,
    private readonly onDone: () => void
  ) {
    super(app);
    if (target.kind === "add") {
      this.label = labelFromFileName(target.file.name);
      this.fade = CUSTOM_BACKGROUNDS.defaultFade;
      this.previewUrl = URL.createObjectURL(target.file);
      this.ownsPreviewUrl = true;
    } else {
      this.label = target.background.label;
      this.fit = target.background.fit;
      this.fade = target.background.fade;
      this.width = target.background.width;
      this.mode = target.background.mode;
      this.partner = target.background.pair;
      this.previewUrl = backgrounds.url(target.background);
      this.ownsPreviewUrl = false;
    }
  }

  onOpen(): void {
    this.release = this.store.hold();
    this.modalEl.addClass("hc-section-modal");
    this.setTitle(this.target.kind === "add" ? "Add background" : "Edit background");
    const { contentEl } = this;

    this.preview = contentEl.createDiv({ cls: "hc-swatch hc-bg-preview", attr: { "aria-hidden": "true" } });
    this.paintPreview();
    if (this.target.kind === "add") void this.measure(this.target.file);

    new Setting(contentEl).setName("Name").addText((t) =>
      t
        .setValue(this.label)
        .onChange((v) => {
          this.label = v;
          if (this.target.kind === "edit") this.target.background.label = v.trim().slice(0, CUSTOM_BACKGROUNDS.maxLabel) || "Background";
          this.saveEdit();
        })
    );

    if (this.target.kind === "add") {
      new Setting(contentEl)
        .setName("Use as")
        .setDesc("A pattern repeats across the page, like the built-in ones. A picture covers the page once.")
        .addDropdown((d) =>
          addChoices(d, BACKGROUND_FITS)
            .setValue(this.fit)
            .onChange((v) => {
              this.fit = v === "pattern" ? "pattern" : "picture";
              this.paintPreview();
              this.drawPairing();
            })
        );
    }

    new Setting(contentEl)
      .setName("Show in")
      .setDesc("An image for one mode is offered only in that mode.")
      .addDropdown((d) =>
        addChoices(d, BACKGROUND_MODES)
          .setValue(this.mode)
          .onChange((v) => {
            this.mode = BACKGROUND_MODES.find((m) => m.id === v)?.id ?? "both";
            this.partner = undefined;
            if (this.target.kind === "edit") {
              setPartner(this.store.settings.customBackgrounds, this.target.background.id, undefined);
              this.target.background.mode = this.mode;
            }
            this.drawPairing();
            this.saveEdit();
          })
      );
    this.pairingEl = contentEl.createDiv();
    this.drawPairing();

    new Setting(contentEl)
      .setName("Fade")
      .setDesc("How much of your theme's background covers the image. Raise it when text is hard to read.")
      .addSlider((sl) =>
        sl
          .setLimits(LIMITS.fade.min, LIMITS.fade.max, 5)
          .setValue(this.fade)
          .onChange((v) => {
            this.fade = v;
            if (this.target.kind === "edit") this.target.background.fade = v;
            this.paintPreview();
            this.saveEdit();
          })
      );

    if (this.target.kind === "add") {
      new Setting(contentEl).addButton((b) =>
        b
          .setButtonText("Add background")
          .setCta()
          .onClick(() => {
            b.setDisabled(true);
            // The callback returns nothing on purpose: a promise callback
            // that returns an Obsidian component makes the promise follow
            // it, and the page never leaves its microtask loop.
            void this.add().finally(() => {
              b.setDisabled(false);
            });
          })
      );
    }
  }

  onClose(): void {
    if (this.ownsPreviewUrl) URL.revokeObjectURL(this.previewUrl);
    this.contentEl.empty();
    this.onDone();
    this.release?.();
    this.release = null;
  }

  /**
   * The partner setting: the added images for the other mode that are
   * used the same way. Hidden for an image shown in both modes.
   */
  private drawPairing(): void {
    const el = this.pairingEl;
    if (!el) return;
    el.empty();
    const other = otherMode(this.mode);
    if (!other) return;
    const self: CustomBackground =
      this.target.kind === "edit"
        ? this.target.background
        : { id: "", label: "", file: "", fit: this.fit, width: this.width, fade: this.fade, mode: this.mode };
    const candidates = this.store.settings.customBackgrounds.filter((bg) => canPair({ ...self, mode: this.mode, fit: this.fit }, bg));
    if (this.partner !== undefined && !candidates.some((bg) => bg.id === this.partner)) this.partner = undefined;
    new Setting(el)
      .setName(other === "dark" ? "Dark mode version" : "Light mode version")
      .setDesc(
        candidates.length
          ? `Shown instead of this image when Obsidian is in ${other} mode.`
          : `Add an image for ${other} mode, used the same way, to pair it with this one.`
      )
      .addDropdown((d) => {
        d.addOption("", "None");
        for (const bg of candidates) d.addOption(bg.id, bg.label);
        d.setValue(this.partner ?? "")
          .setDisabled(!candidates.length)
          .onChange((v) => {
            this.partner = v || undefined;
            if (this.target.kind === "edit") {
              setPartner(this.store.settings.customBackgrounds, this.target.background.id, this.partner);
            }
            this.saveEdit();
          });
      });
  }

  /** Save an edit of a stored image; redraws the open pages. */
  private saveEdit(): void {
    if (this.target.kind === "edit") this.store.touch();
  }

  private paintPreview(): void {
    const el = this.preview;
    if (!el) return;
    el.dataset.pattern = "custom";
    el.dataset.fit = this.fit;
    el.setCssProps(backgroundProps(this.previewUrl, { fade: this.fade, width: this.width }));
  }

  /** Read the picked image's width so a pattern previews at its stored scale. */
  private async measure(file: File): Promise<void> {
    try {
      const bitmap = await createImageBitmap(file);
      this.width = Math.min(bitmap.width, CUSTOM_BACKGROUNDS.patternWidth);
      bitmap.close();
      this.paintPreview();
    } catch {
      // The Add button reports an unreadable file with a proper message.
    }
  }

  private async add(): Promise<void> {
    if (this.target.kind !== "add" || this.busy) return;
    this.busy = true;
    try {
      const bg = await this.backgrounds.add(
        this.target.file,
        { label: this.label, fit: this.fit, fade: this.fade, mode: this.mode },
        this.store.settings.customBackgrounds.length
      );
      const { settings } = this.store;
      settings.customBackgrounds.push(bg);
      if (this.partner !== undefined) setPartner(settings.customBackgrounds, bg.id, this.partner);
      // The reader added it to use it.
      settings.background = bg.id;
      await this.store.commit();
      this.close();
    } catch (err) {
      new Notice(err instanceof BackgroundError ? err.message : "The image could not be added.");
      if (!(err instanceof BackgroundError)) console.error("Home Cards: could not add the background", err);
    } finally {
      this.busy = false;
    }
  }
}
