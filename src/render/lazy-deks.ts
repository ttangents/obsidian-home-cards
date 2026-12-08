/**
 * Fill dek elements as their cards scroll into view.
 *
 * Observes against the viewport (`root: null`), which clips through any
 * scrolling ancestor. Observing against the container itself is wrong in
 * a Bases view: Bases owns the scrolling, the container is as tall as its
 * content, every card intersects it at once, and "lazy" reads all fire on
 * load.
 *
 * The caller owns the observer's lifetime: invoke the returned dispose
 * function from its unload path, or the observer keeps the subtree alive.
 */
export function observeDeks(
  root: HTMLElement,
  fill: (path: string, el: HTMLElement) => void
): () => void {
  const deks = dekObserver(fill);
  deks.watch(root);
  return deks.dispose;
}

/**
 * The same, for cards drawn after the observer starts: `watch` each
 * element as it is drawn.
 */
export function dekObserver(fill: (path: string, el: HTMLElement) => void): {
  watch: (el: HTMLElement) => void;
  dispose: () => void;
} {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const el = entry.target as HTMLElement;
        observer.unobserve(el);
        const path = el.dataset.hcDekPath;
        if (path) fill(path, el);
      }
    },
    // Start one viewport early so the text is there on arrival.
    { root: null, rootMargin: "100% 0px" }
  );
  return {
    watch: (el) => {
      if (el.dataset.hcDekPath) observer.observe(el);
      for (const dek of Array.from(el.querySelectorAll<HTMLElement>("[data-hc-dek-path]"))) observer.observe(dek);
    },
    dispose: () => observer.disconnect(),
  };
}
