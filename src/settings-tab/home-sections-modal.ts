import { Modal } from "obsidian";
import { markEmptySettingInfo } from "./empty-info";
import { renderSectionList } from "./section-list";
import type { EditorContext } from "./section-modal";

export class HomeSectionsModal extends Modal {
  private release: (() => void) | null = null;
  private stopMarking: (() => void) | null = null;

  constructor(
    private readonly context: EditorContext,
    private readonly onDone: () => void
  ) {
    super(context.app);
  }

  onOpen(): void {
    this.release = this.context.store.hold();
    this.modalEl.addClass("hc-section-modal", "hc-polished-editor");
    this.stopMarking = markEmptySettingInfo(this.contentEl);
    this.draw();
  }

  onClose(): void {
    this.stopMarking?.();
    this.stopMarking = null;
    this.contentEl.empty();
    this.release?.();
    this.release = null;
    this.onDone();
  }

  private draw(): void {
    const { contentEl } = this;
    const { store } = this.context;
    contentEl.empty();
    this.setTitle("Home page");
    contentEl.createEl("p", {
      cls: "setting-item-description",
      text: "Sections on the home page, in order. Move one, or edit it to change its notes and design.",
    });
    renderSectionList(contentEl, this.context, store.settings.sections, () => store.touch(), () => this.draw());
  }
}
