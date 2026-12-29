import { FuzzySuggestModal, type App, type TFile } from "obsidian";

class NotePicker extends FuzzySuggestModal<TFile> {
  constructor(
    app: App,
    private readonly notes: readonly TFile[],
    placeholder: string,
    private readonly onPick: (note: TFile) => void
  ) {
    super(app);
    this.setPlaceholder(placeholder);
  }

  getItems(): TFile[] {
    return [...this.notes];
  }

  getItemText(note: TFile): string {
    return note.path.replace(/\.md$/, "");
  }

  onChooseItem(note: TFile): void {
    this.onPick(note);
  }
}

export function pickNote(app: App, notes: readonly TFile[], placeholder: string, onPick: (note: TFile) => void): void {
  new NotePicker(app, notes, placeholder, onPick).open();
}
