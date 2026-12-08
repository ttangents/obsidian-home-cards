/**
 * Cards built and drawn in batches, so a view of thousands of entries
 * opens with one batch and builds the rest as the reader nears them or
 * asks for them (D36).
 *
 * The loader walks the groups in order. Each call to `next` builds the
 * next batch of cards, then hands each group's share to `mount`, which
 * draws it. Calls made while a batch is building wait for that batch
 * instead of building it again, so every card is built and drawn once.
 *
 * A folded group is passed over: its cards are built only once the
 * reader opens it, and then in their own order. A group asked for, by
 * opening it or by its Show more cards button, comes first in the next
 * batch, in the order asked, even if a batch was building at the time;
 * for one batch, then page order resumes.
 *
 * Pure: the caller supplies the building and the drawing.
 */

/** Cards built and drawn on opening, and in each batch after (D36). */
export const BATCH_SIZE = 48;

export class BatchLoader<E, C> {
  /** How many of each group's entries have been taken for building. */
  private readonly taken: number[];
  /** How many of each group's cards have been drawn. */
  private readonly drawn: number[];
  private running: Promise<boolean> | null = null;
  private cancelled = false;
  /** Groups the reader opened, in that order, each first in a coming batch. */
  private preferred: number[] = [];
  /** Groups the reader asked for by pressing or opening, which may draw while held. */
  private readonly asked = new Set<number>();

  constructor(
    private readonly groups: readonly { readonly entries: readonly E[] }[],
    private readonly build: (entry: E) => Promise<C>,
    private readonly mount: (group: number, first: number, cards: C[]) => void,
    /** Whether a group is folded now; folded groups wait. */
    private readonly folded: (group: number) => boolean = () => false,
    private readonly size = BATCH_SIZE,
    /**
     * Whether a group waits unless asked for by name, as while the
     * reader's focus is on its Show more cards button: a batch for
     * another group does not spill into it.
     */
    private readonly held: (group: number) => boolean = () => false
  ) {
    this.taken = groups.map(() => 0);
    this.drawn = groups.map(() => 0);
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

  /** How many of a group's cards are not drawn yet. */
  undrawn(group: number): number {
    return this.groups[group].entries.length - this.drawn[group];
  }

  /**
   * Draw a group's next cards ahead of the groups still waiting.
   * Resolves once its first new cards are drawn, or when it has none to
   * draw, is folded again, is held without being asked for, or the
   * loader stops; then as `more`. `asked` is false when the view loads
   * on its own, which waits like any other while the group is held.
   */
  async drawGroup(group: number, asked = true): Promise<boolean> {
    if (!this.preferred.includes(group)) this.preferred.push(group);
    if (asked) this.asked.add(group);
    const before = this.drawn[group];
    const waiting = () =>
      !this.cancelled &&
      !this.folded(group) &&
      !(this.held(group) && !this.asked.has(group)) &&
      this.drawn[group] === before &&
      before < this.groups[group].entries.length;
    try {
      while (waiting()) {
        // A batch already building may hold this group or not; wait for it, then look again.
        if (this.running) await this.running.catch(() => undefined);
        // Nothing left to build, as after a failed batch: stop asking.
        else if (!(await this.next())) break;
      }
    } finally {
      // Drawn, or failed: either way the rest wait their turn in page order.
      this.preferred = this.preferred.filter((g) => g !== group);
      if (asked) this.asked.delete(group);
    }
    return this.more;
  }

  /** Stop: a batch still building is not drawn, and no more are built. */
  cancel(): void {
    this.cancelled = true;
  }

  private async load(): Promise<boolean> {
    const parts: { group: number; first: number; entries: readonly E[] }[] = [];
    let room = this.size;
    const all = this.groups.map((_, g) => g);
    const order = [...this.preferred, ...all.filter((g) => !this.preferred.includes(g))];
    for (const g of order) {
      if (room <= 0) break;
      if (this.folded(g)) continue;
      if (this.held(g) && !this.asked.has(g)) continue;
      const entries = this.groups[g].entries;
      const first = this.taken[g];
      const take = entries.slice(first, first + room);
      if (!take.length) continue;
      parts.push({ group: g, first, entries: take });
      room -= take.length;
    }
    // Only one batch builds at a time (see next), so the positions above
    // stay free until it is drawn. A batch that fails is not counted, and
    // its cards are built again next time.
    // Nothing to take, as when the only cards left are in a held group:
    // say so, so a caller asking again and again stops.
    if (!parts.length) return false;
    const asked = new Set(this.asked);
    // Each group's share stands alone: one that fails to build or draw
    // leaves the others drawn, and is built again next time.
    const built = await Promise.allSettled(parts.map((p) => Promise.all(p.entries.map((e) => this.build(e)))));
    if (this.cancelled) return false;
    let failure: { reason: unknown } | null = null;
    parts.forEach((p, i) => {
      const result = built[i];
      if (result.status === "rejected") {
        failure ??= { reason: result.reason };
        return;
      }
      // Held while building, by a reader who did not ask for it: left
      // undrawn, to be built again when its turn comes.
      if (this.held(p.group) && !asked.has(p.group)) return;
      try {
        this.mount(p.group, p.first, result.value);
      } catch (err) {
        failure ??= { reason: err };
        return;
      }
      this.taken[p.group] += result.value.length;
      this.drawn[p.group] += result.value.length;
    });
    // The rest are in; now say what failed.
    if (failure) throw (failure as { reason: unknown }).reason;
    return this.more;
  }
}
