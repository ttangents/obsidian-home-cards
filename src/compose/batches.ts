/**
 * Cards built and drawn in batches, so a view of thousands of entries
 * opens with one batch and builds the rest as the reader scrolls (D36).
 *
 * The loader walks the groups in order. Each call to `next` builds the
 * next batch of cards, then hands each group's share to `mount`, which
 * draws it. Calls made while a batch is building wait for that batch
 * instead of building it again, so every card is built and drawn once.
 *
 * Pure: the caller supplies the building and the drawing.
 */

/** Cards built and drawn before the reader scrolls, and in each batch after. */
export const BATCH_SIZE = 48;

export class BatchLoader<E, C> {
  private group = 0;
  private index = 0;
  private running: Promise<boolean> | null = null;
  private cancelled = false;

  constructor(
    private readonly groups: readonly { readonly entries: readonly E[] }[],
    private readonly build: (entry: E) => Promise<C>,
    private readonly mount: (group: number, first: number, cards: C[]) => void,
    private readonly size = BATCH_SIZE
  ) {
    this.skipEmpty();
  }

  /** Whether every card has been handed to `mount`, or the loader was cancelled. */
  get done(): boolean {
    return this.cancelled || this.group >= this.groups.length;
  }

  /** Build and draw the next batch. Resolves to whether cards remain. */
  next(): Promise<boolean> {
    if (this.done) return Promise.resolve(false);
    this.running ??= this.load().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Stop: a batch still building is not drawn, and no more are built. */
  cancel(): void {
    this.cancelled = true;
  }

  private async load(): Promise<boolean> {
    const parts: { group: number; first: number; entries: readonly E[] }[] = [];
    let room = this.size;
    while (room > 0 && this.group < this.groups.length) {
      const entries = this.groups[this.group].entries;
      const take = entries.slice(this.index, this.index + room);
      parts.push({ group: this.group, first: this.index, entries: take });
      room -= take.length;
      this.index += take.length;
      if (this.index >= entries.length) {
        this.group++;
        this.index = 0;
        this.skipEmpty();
      }
    }
    const built = await Promise.all(parts.map((p) => Promise.all(p.entries.map((e) => this.build(e)))));
    if (this.cancelled) return false;
    parts.forEach((p, i) => this.mount(p.group, p.first, built[i]));
    return !this.done;
  }

  private skipEmpty(): void {
    while (this.group < this.groups.length && this.groups[this.group].entries.length === 0) this.group++;
  }
}
