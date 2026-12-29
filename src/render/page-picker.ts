/**
 * A searchable list of the home page and every named page, for the
 * command that opens one without a command of its own.
 */

import { FuzzySuggestModal, renderResults, type App, type FuzzyMatch } from "obsidian";
import { pageChoices, type PageChoice } from "../settings/pages";
import type { SettingsAccess } from "../settings/store";
import type { PageActions } from "./page-actions";

class PagePicker extends FuzzySuggestModal<PageChoice> {
  constructor(
    app: App,
    private readonly store: SettingsAccess,
    private readonly pages: PageActions
  ) {
    super(app);
    this.setPlaceholder("Choose a page");
  }

  getItems(): PageChoice[] {
    const folders = this.app.vault.getAllFolders(false).map((f) => f.path);
    return pageChoices(this.store.settings, folders);
  }

  getItemText(choice: PageChoice): string {
    return choice.title;
  }

  renderSuggestion(match: FuzzyMatch<PageChoice>, el: HTMLElement): void {
    const content = el.createDiv({ cls: "suggestion-content" });
    renderResults(content.createDiv({ cls: "suggestion-title" }), match.item.title, match.match);
    content.createDiv({ cls: "suggestion-note", text: match.item.note });
  }

  onChooseItem(choice: PageChoice): void {
    void this.pages.open(choice.ref);
  }
}

/** Open the picker; the chosen page opens in its tab. */
export function pickPage(app: App, store: SettingsAccess, pages: PageActions): void {
  new PagePicker(app, store, pages).open();
}
