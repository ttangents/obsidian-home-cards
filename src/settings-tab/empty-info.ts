/**
 * Marks each setting whose name and description are both empty, so the
 * stacked phone layout can drop its empty label column (90-settings.css).
 * Done here rather than with :has, which the community review warns about.
 * Returns a function that stops watching.
 */
export function markEmptySettingInfo(root: HTMLElement): () => void {
  const mark = () => {
    for (const info of Array.from(root.querySelectorAll<HTMLElement>(".setting-item-info"))) {
      const empty = Array.from(info.children).every((child) => child.childNodes.length === 0);
      if (info.hasClass("hc-empty-info") !== empty) info.toggleClass("hc-empty-info", empty);
    }
  };
  mark();
  if (typeof MutationObserver === "undefined") return () => undefined;
  const observer = new MutationObserver(mark);
  observer.observe(root, { childList: true, subtree: true, characterData: true });
  return () => observer.disconnect();
}
