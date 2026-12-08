import type { LocalStore } from "./open-history";

const SHAPE_KEY = "home-cards-picture-shapes";
/** Enough for several screens of pictures across the reader's pages. */
const SHAPE_LIMIT = 512;

function validRatio(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

/** A device-local cache of picture proportions. The caller batches private storage writes. */
export class PictureShapes {
  private values: Map<string, number> | null = null;
  private dirty = false;

  constructor(private readonly store: LocalStore, private readonly onChange: () => void) {}

  /** The aspect ratio previously observed for this revision of a vault file. */
  get(key: string | undefined): number | undefined {
    return key ? this.load().get(key) : undefined;
  }

  /** Record dimensions the browser already learned while displaying a picture. */
  remember(key: string | undefined, width: number, height: number): void {
    const ratio = width / height;
    if (!key || !validRatio(ratio)) return;
    const values = this.load();
    if (values.get(key) === ratio) return;
    values.delete(key);
    values.set(key, ratio);
    if (values.size > SHAPE_LIMIT) {
      const oldest = values.keys().next().value;
      if (oldest !== undefined) values.delete(oldest);
    }
    if (this.dirty) return;
    this.dirty = true;
    this.onChange();
  }

  /** Write the latest batch of geometry to the vault's private local storage. */
  flush(): void {
    if (!this.dirty || !this.values) return;
    this.dirty = false;
    try {
      this.store.saveLocalStorage(SHAPE_KEY, [...this.values]);
    } catch {
      // A full store can discard cached geometry. The frames have fixed fallbacks.
    }
  }

  private load(): Map<string, number> {
    if (this.values) return this.values;
    const values = new Map<string, number>();
    let stored: unknown;
    try {
      stored = this.store.loadLocalStorage(SHAPE_KEY);
    } catch {
      stored = null;
    }
    if (Array.isArray(stored)) {
      for (const entry of stored.slice(-SHAPE_LIMIT)) {
        if (Array.isArray(entry) && typeof entry[0] === "string" && validRatio(entry[1])) values.set(entry[0], entry[1]);
      }
    }
    this.values = values;
    return values;
  }
}
