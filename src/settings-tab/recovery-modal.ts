import { Modal, Notice, Setting, type App } from "obsidian";
import { describeRecovery, RECOVERY_NOTICE, RECOVERY_RESTORE_NOTICE, REVIEW_SETTINGS, type RecoveryReview } from "../settings/recovery";
import type { SettingsStore } from "../settings/store";

/** Compare and export both copies before explicitly keeping one. */
export class RecoveryModal extends Modal {
  private showing = false;

  constructor(app: App, private readonly store: SettingsStore, private readonly closed: () => void) {
    super(app);
  }

  onOpen(): void {
    this.showing = true;
    this.modalEl.addClass("hc-section-modal", "hc-recovery-modal");
    this.setTitle(REVIEW_SETTINGS);
    this.draw();
  }

  onClose(): void {
    this.showing = false;
    this.contentEl.empty();
    this.closed();
  }

  private draw(message = ""): void {
    const { contentEl } = this;
    contentEl.empty();
    const review = this.store.recoveryReview;
    if (!review) {
      contentEl.createEl("p", { text: "There are no copies waiting for review." });
      return;
    }
    contentEl.createEl("p", { text: review.restoreFirst
      ? RECOVERY_RESTORE_NOTICE + " Home Cards is showing this device’s copy. Copy your settings below, then restore the synced file from a backup or sync history."
      : RECOVERY_NOTICE + " Home Cards will keep showing this device’s copy until you choose which to keep."
    });
    if (message) contentEl.createEl("p", { text: message, attr: { role: "status" } });
    const differences = describeRecovery(review);
    for (const group of differences) {
      new Setting(contentEl).setName(group.label).setHeading();
      const list = contentEl.createEl("ul");
      for (const text of group.lines) list.createEl("li", { text });
    }
    if (!differences.length) contentEl.createEl("p", { text: "The two copies match once the older one is updated to the current format." });

    const controls = contentEl.createDiv();
    new Setting(controls)
      .setName("Export copies")
      .setDesc("Copy either version as JSON.")
      .addButton((button) => button.setButtonText("Copy this device’s version").onClick(() => void this.copy(review.settings)))
      .addButton((button) => button.setButtonText(review.restoreFirst ? "Copy previous version" : "Copy incoming version")
        .onClick(() => void this.copy(review.incoming)));
    if (review.restoreFirst) return;
    new Setting(controls)
      .setName("Settings to keep")
      .setDesc("Your choice replaces the copy synced to your devices.")
      .addButton((button) => button.setButtonText("Keep this device’s version").onClick(() => void this.choose(controls, review, "device")))
      .addButton((button) => button.setButtonText("Keep incoming version").onClick(() => void this.choose(controls, review, "incoming")));
  }

  private async choose(controls: HTMLElement, review: RecoveryReview, choice: "device" | "incoming"): Promise<void> {
    for (const button of controls.querySelectorAll("button")) button.disabled = true;
    const saved = await this.store.resolveRecovery(review, choice);
    if (!this.showing) return;
    if (saved) this.close();
    else this.draw("The choice could not be saved. Close any other Home Cards settings editor and review the latest copies before trying again.");
  }

  private async copy(value: unknown): Promise<void> {
    const text = JSON.stringify(value ?? null, null, 2);
    try {
      const clipboard = this.contentEl.ownerDocument.defaultView?.navigator.clipboard;
      if (!clipboard) throw new Error("Clipboard unavailable");
      await clipboard.writeText(text);
      new Notice("Copied as JSON.");
    } catch {
      if (!this.showing) return;
      this.contentEl.querySelector(".hc-recovery-export")?.remove();
      const area = this.contentEl.createEl("textarea", {
        cls: "hc-recovery-export",
        attr: { readonly: "", rows: "6", "aria-label": "Settings JSON to copy" },
      });
      area.value = text;
      area.focus();
      area.select();
    }
  }
}
