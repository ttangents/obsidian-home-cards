import { NearEnd } from "./near-end";

/** Pictures use the same one-screen scroll-pane boundary as deferred card batches. */
export class PictureLoader {
  private readonly waiting = new Map<Element, () => void>();
  private readonly near: NearEnd;
  private stopped = false;

  constructor(anchor: HTMLElement, pane?: HTMLElement) {
    this.near = new NearEnd(anchor, (targets) => {
      for (const element of targets) {
        const start = this.waiting.get(element);
        this.waiting.delete(element);
        this.near.unobserve(element);
        start?.();
      }
    }, pane);
  }

  /** Continue picture work only when its target approaches the scroll pane. */
  defer(target: HTMLElement, start: () => void): void {
    if (this.stopped) return;
    this.waiting.set(target, start);
    this.near.observe(target);
  }

  /** Cancel every picture that has yet to start in this render. */
  dispose(): void {
    this.stopped = true;
    this.waiting.clear();
    this.near.dispose();
  }
}
