/**
 * Watches Show more cards buttons for coming within a screen of the end
 * of what the reader can see (D36), so the next batch is drawn before
 * the reader gets there.
 *
 * It observes against the pane that actually scrolls the view, with a
 * margin of that pane's height in pixels: the window would clip a button
 * below the pane's edge, and a percentage margin is read against the
 * root's width. When the pane is resized it measures again.
 */

/**
 * The pane that scrolls `el`: its nearest ancestor that is scrolling now,
 * whose content overflows it. While nothing overflows yet, as in a pane
 * too tall for one batch, the nearest that may scroll and is no taller
 * than the window. A wrapper that only grows with its content never
 * overflows, so it is passed over once the real pane scrolls. Null means
 * the window.
 */
export function scrollPane(el: HTMLElement): HTMLElement | null {
  const win = el.ownerDocument.defaultView;
  const tall = win?.innerHeight ?? Infinity;
  let fallback: HTMLElement | null = null;
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY !== "auto" && overflowY !== "scroll") continue;
    if (at.scrollHeight > at.clientHeight + 1) return at;
    if (!fallback && at.clientHeight <= tall + 1) fallback = at;
  }
  return fallback;
}

export class NearEnd {
  /** Each watched button, and when it was last observed: older notices are stale. */
  private readonly targets = new Map<Element, number>();
  private observer: IntersectionObserver | null = null;
  private resize: ResizeObserver | null = null;
  private pane: HTMLElement | null = null;
  private height = 0;
  private stopped = false;

  /**
   * @param anchor an element inside the view, attached to the page when
   *   the first button is observed.
   * @param near called with the buttons near the end, in no given order.
   * @param known the pane that scrolls the view, when the view owns it;
   *   otherwise it is found with scrollPane.
   */
  constructor(
    private readonly anchor: HTMLElement,
    private readonly near: (targets: Element[]) => void,
    private readonly known: HTMLElement | null = null
  ) {}

  /** Watch a button; observing again asks afresh whether it is near. */
  observe(el: Element): void {
    if (this.stopped) return;
    this.targets.set(el, performance.now());
    const observer = this.observer ?? this.start();
    observer.unobserve(el);
    observer.observe(el);
  }

  unobserve(el: Element): void {
    this.targets.delete(el);
    this.observer?.unobserve(el);
  }

  /** Stop for good: nothing more is reported, even if asked. */
  dispose(): void {
    this.stopped = true;
    this.targets.clear();
    this.observer?.disconnect();
    this.observer = null;
    this.resize?.disconnect();
    this.resize = null;
  }

  private start(): IntersectionObserver {
    this.pane = this.known ?? scrollPane(this.anchor);
    const win = this.anchor.ownerDocument.defaultView;
    this.height = this.pane?.clientHeight ?? win?.innerHeight ?? 0;
    const observer = new IntersectionObserver(
      (entries, from) => {
        // Notices queued before a rebuild or a stop are stale.
        if (from !== this.observer || this.stopped) return;
        // A notice from before a button was observed again is stale.
        const near = entries
          .filter((e) => e.isIntersecting && e.time >= (this.targets.get(e.target) ?? Infinity))
          .map((e) => e.target);
        if (near.length) this.near(near);
      },
      { root: this.pane, rootMargin: `${Math.round(this.height)}px 0px` }
    );
    this.observer = observer;
    if (!this.resize && typeof ResizeObserver !== "undefined") {
      // The pane resizing, or the view growing until a different pane
      // scrolls it, calls for measuring again.
      this.resize = new ResizeObserver(() => this.remeasure());
      this.resize.observe(this.pane ?? this.anchor.ownerDocument.documentElement);
      this.resize.observe(this.anchor);
    }
    return observer;
  }

  /** The pane changed size, or a wrapper grew: measure again and watch afresh. */
  private remeasure(): void {
    if (this.stopped || !this.observer) return;
    const pane = this.known ?? scrollPane(this.anchor);
    const win = this.anchor.ownerDocument.defaultView;
    const height = pane?.clientHeight ?? win?.innerHeight ?? 0;
    if (pane === this.pane && Math.abs(height - this.height) < 1) return;
    this.observer.disconnect();
    this.observer = null;
    if (pane !== this.pane) {
      this.resize?.disconnect();
      this.resize = null;
    }
    const observer = this.start();
    for (const el of this.targets.keys()) {
      this.targets.set(el, performance.now());
      observer.observe(el);
    }
  }
}
