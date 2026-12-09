import { setIcon, setTooltip } from "obsidian";

/** A shelf scrolls natively. These buttons also make it usable with a plain mouse. */
export function shelfControls(section: HTMLElement, nearEnd: () => void):
  { sync(): void; rearm(): void; dispose(): void } | undefined {
  const grid = section.querySelector<HTMLElement>(":scope > .hc-shelf");
  const head = section.querySelector<HTMLElement>(":scope > .hc-section-head");
  if (!grid || !head) return;

  const controls = createDiv({ cls: "hc-shelf-controls" });
  const events = new AbortController();
  const win = grid.ownerDocument.defaultView ?? window;
  const button = (direction: -1 | 1, label: string, icon: string) => {
    const el = controls.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": label } });
    setIcon(el, icon);
    setTooltip(el, label, { placement: "top" });
    el.addEventListener("click", (evt) => {
      evt.stopPropagation();
      if (el.getAttribute("aria-disabled") === "true") return;
      const first = grid.querySelector<HTMLElement>(":scope > .hc-card:not(.is-hidden)");
      const style = getComputedStyle(grid);
      const distance = first ? first.offsetWidth + (Number.parseFloat(style.columnGap) || 0) : grid.clientWidth;
      const sign = style.direction === "rtl" ? -1 : 1;
      grid.scrollBy({
        left: direction * sign * distance,
        behavior: win.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
    }, { signal: events.signal });
    return el;
  };
  const previous = button(-1, "Previous card", "chevron-left");
  const next = button(1, "Next card", "chevron-right");
  const fold = head.querySelector(".hc-fold");
  head.insertBefore(controls, fold);

  const sync = () => {
    const overview = grid.closest(".home-cards")?.getAttribute("data-view") === "grid";
    const end = grid.scrollWidth - grid.clientWidth;
    controls.hidden = !overview || !grid.clientWidth || end <= 1;
    if (controls.hidden) return false;
    const position = Math.abs(grid.scrollLeft);
    previous.setAttribute("aria-disabled", String(position < 2));
    next.setAttribute("aria-disabled", String(position >= end - 2));
    return end - position <= grid.clientWidth;
  };
  const rearm = () => {
    if (sync()) nearEnd();
  };
  let timer: number | undefined;
  const resize = new ResizeObserver(() => {
    if (timer !== undefined) return;
    // Showing the controls can resize the pane. Wait for the observer to finish.
    timer = win.setTimeout(() => { timer = undefined; sync(); });
  });
  resize.observe(grid);
  grid.addEventListener("scroll", rearm, { passive: true, signal: events.signal });
  return {
    sync,
    rearm,
    dispose: () => {
      events.abort();
      resize.disconnect();
      win.clearTimeout(timer);
    },
  };
}
