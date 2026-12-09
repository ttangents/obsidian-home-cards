/** Positions in card order, with the shorter column first and ties at the start. */
export function staggeredPositions(heights: readonly number[], columns: number, gap: number) {
  const bottoms = Array<number>(columns).fill(0);
  const cards = heights.map((height) => {
    const column = bottoms.indexOf(Math.min(...bottoms));
    const top = bottoms[column];
    bottoms[column] += height + gap;
    return { column, top };
  });
  return { cards, height: Math.max(0, Math.max(...bottoms) - gap) };
}

/** One observer per draw pass. It reacts to pane width and card content changes. */
export class StaggeredColumns {
  private readonly watched = new WeakSet<Element>();
  private readonly pending = new Set<HTMLElement>();
  private readonly observer: ResizeObserver;
  private readonly window: Window;
  private timer: number | null = null;

  constructor(root: HTMLElement) {
    this.window = root.ownerDocument.defaultView ?? window;
    this.observer = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        const grid = target.matches(".hc-staggered") ? target : target.parentElement;
        if (grid) this.pending.add(grid as HTMLElement);
      }
      if (this.timer !== null || !this.pending.size) return;
      // Let the observer finish before changing sizes it observes.
      this.timer = this.window.setTimeout(() => {
        this.timer = null;
        for (const grid of this.pending) this.arrange(grid);
        this.pending.clear();
      });
    });
  }

  /** Position newly drawn or filtered cards before the caller moves focus or arms batching. */
  sync(section: HTMLElement): void {
    const grid = section.querySelector<HTMLElement>(":scope > .hc-staggered");
    if (!grid) return;
    this.watch(grid);
    for (const card of grid.children) this.watch(card);
    this.arrange(grid);
  }

  dispose(): void {
    this.observer.disconnect();
    if (this.timer !== null) this.window.clearTimeout(this.timer);
    this.pending.clear();
  }

  private watch(el: Element): void {
    if (this.watched.has(el)) return;
    this.watched.add(el);
    this.observer.observe(el, { box: "border-box" });
  }

  private arrange(grid: HTMLElement): void {
    const width = grid.clientWidth;
    if (grid.closest(".home-cards")?.getAttribute("data-view") !== "grid" || !width) return;
    const style = grid.ownerDocument.defaultView?.getComputedStyle(grid);
    if (!style) return;
    // Reuse the CSS grid's column count. Once all cards are out of flow,
    // some WebKit versions report track widths without deducting the gaps.
    const columns = style.gridTemplateColumns.split(" ").filter((track) => track.endsWith("px")).length;
    grid.classList.toggle("hc-staggered-ready", columns > 0);
    if (!columns) return;
    const gap = Number.parseFloat(style.columnGap) || 0;
    const cardWidth = (width - (columns - 1) * gap) / columns;
    grid.classList.toggle("hc-staggered-single", columns === 1);
    grid.style.setProperty("--_hc-staggered-width", `${cardWidth}px`);
    const cards = Array.from(grid.children) as HTMLElement[];
    const visible = cards.filter((card) => !card.classList.contains("is-hidden"));
    // Set widths together, measure together, then position. No DOM reordering:
    // the same order serves tab stops, screen readers, sorting and batches.
    const heights = visible.map((card) => card.getBoundingClientRect().height);
    const positions = staggeredPositions(heights, columns, gap);
    visible.forEach((card, i) => {
      const { column, top } = positions.cards[i];
      card.style.setProperty("--_hc-staggered-start", `${column * (cardWidth + gap)}px`);
      card.style.setProperty("--_hc-staggered-top", `${top}px`);
    });
    grid.style.setProperty("--_hc-staggered-height", `${positions.height}px`);
  }
}
