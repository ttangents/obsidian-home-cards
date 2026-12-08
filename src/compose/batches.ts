/**
 * Cards built and drawn in batches, so a view of thousands of entries
 * opens with one batch and builds the rest as the reader scrolls (D36).
 *
 * The loader walks the groups in order. Each call to `next` builds the
 * next batch of cards, then hands each group's share to `mount`, which
 * draws it. Calls made while a batch is building wait for that batch
 * instead of building it again, so every card is built and drawn once.
 *
 * A folded group is passed over: its cards are built only once the
 * reader opens it, and then in their own order.
 *
 * Pure: the caller supplies the building and the drawing.
 */

/** Cards built and drawn before the reader scrolls, and in each batch after. */
export const BATCH_SIZE = 48;

export class BatchLoader<E, C> {
  /** How many of each group's entries have been taken for building. */
  private readonly taken: number[];
  private running: Promise<boolean> | null = null;
  private cancelled = false;

  constructor(
    private readonly groups: readonly { readonly entries: readonly E[] }[],
    private readonly build: (entry: E) => Promise<C>,
    private readonly mount: (group: number, first: number, cards: C[]) => void,
    /** Whether a group is folded now; folded groups wait. */
    private readonly folded: (group: number) => boolean = () => false,
    private readonly size = BATCH_SIZE
  ) {
    this.taken = groups.map(() => 0);
  }

  /** Whether every card has been drawn, or the loader was cancelled. */
  get done(): boolean {
    return this.cancelled || (this.running === null && this.groups.every((g, i) => this.taken[i] >= g.entries.length));
  }

  /** Whether cards remain in groups that are open now. */
  get more(): boolean {
    return !this.cancelled && this.groups.some((g, i) => !this.folded(i) && this.taken[i] < g.entries.length);
  }

  /**
   * Build and draw the next batch from the open groups. Resolves to
   * whether cards remain in open groups. A call while a batch is building
   * waits for it.
   */
  next(): Promise<boolean> {
    if (this.running) return this.running;
    if (!this.more) return Promise.resolve(false);
    this.running = this.load().finally(() => {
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
    for (let g = 0; g < this.groups.length && room > 0; g++) {
      if (this.folded(g)) continue;
      const entries = this.groups[g].entries;
      const first = this.taken[g];
      const take = entries.slice(first, first + room);
      if (!take.length) continue;
      parts.push({ group: g, first, entries: take });
      this.taken[g] += take.length;
      room -= take.length;
    }
    const built = await Promise.all(parts.map((p) => Promise.all(p.entries.map((e) => this.build(e)))));
    if (this.cancelled) return false;
    parts.forEach((p, i) => this.mount(p.group, p.first, built[i]));
    return this.more;
  }
}
