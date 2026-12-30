import { Modal, Setting, type App } from "obsidian";
import { describeRecovery, recoveryMessage, REVIEW_SETTINGS, type RecoveryReview } from "../settings/recovery";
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
      ? recoveryMessage(review) + " Home Cards is showing this device’s copy. Show your settings below and copy them, then restore the synced file from a backup or sync history."
      : recoveryMessage(review) + " Home Cards will keep showing this device’s copy until you choose which to keep."
    });
    if (message) contentEl.createEl("p", { text: message, attr: { role: "status" } });
    const differences = describeRecovery(review);
    for (const group of differences) {
      new Setting(contentEl).setName(group.label).setHeading();
      const list = contentEl.createEl("ul");
      for (const text of group.lines) list.createEl("li", { text });
    }
    if (!differences.length) contentEl.createEl("p", { text: "The two copies match in the current format." });

    const controls = contentEl.createDiv();
    new Setting(controls)
      .setName("Export copies")
      .setDesc("Show either version as JSON, selected, to copy with your keyboard.")
      .addButton((button) => button.setButtonText("Show this device’s version").onClick(() => this.show(review.settings)))
      .addButton((button) => button.setButtonText(review.restoreFirst ? "Show previous version" : "Show incoming version")
        .onClick(() => this.show(review.incoming)));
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
    else this.draw("Review the latest copies before choosing again. Close any other Home Cards settings editor first.");
  }

  private show(value: unknown): void {
    if (!this.showing) return;
    this.contentEl.querySelector(".hc-recovery-export")?.remove();
    const area = this.contentEl.createEl("textarea", {
      cls: "hc-recovery-export",
      attr: { readonly: "", rows: "6", "aria-label": "Settings JSON to copy" },
    });
    area.value = JSON.stringify(value ?? null, null, 2);
    area.focus();
    area.select();
  }
}
