/**
 * The background picker: one swatch per built-in background, then one
 * per image the user added, used by both the settings tab and the home
 * page's header picker, so the two offer the same choices and write the
 * same setting.
 *
 * Each swatch paints with the custom properties the page itself uses, so
 * a preview cannot drift from the real background, and the theme's mode
 * selects the light or dark tile for the swatch exactly as it does for
 * the page. An image added for one mode is offered only in that mode; the
 * stylesheet hides it in the other, so a theme switch needs no redraw. Its
 * partner for the other mode shows as selected whenever it is.
 */

import { partnerOf } from "../settings/custom-background";
import { BACKGROUNDS } from "../settings/schema";
import type { SettingsAccess } from "../settings/store";
import { backgroundProps, patternProps, type BackgroundStore } from "./backgrounds";

export interface BackgroundPicker {
  /** Move the selection mark to the stored background. */
  paint(): void;
}

/**
 * Draw the swatch grid into `parent`. A pick stores the choice, repaints
 * the grid, calls `onPick` so the caller can apply it at once, and
 * writes settings, which redraws every open view.
 */
export function renderBackgroundPicker(
  parent: HTMLElement,
  store: SettingsAccess,
  backgrounds: BackgroundStore,
  onPick?: () => void
): BackgroundPicker {
  const grid = parent.createDiv({
    cls: "hc-swatches",
    attr: { role: "radiogroup", "aria-label": "Background" },
  });

  const choices = [
    ...BACKGROUNDS.map((bg) => ({ id: bg.id, label: bg.label, custom: null })),
    ...store.settings.customBackgrounds.map((bg) => ({ id: bg.id, label: bg.label, custom: bg })),
  ];
  const items = choices.map((bg) => {
    const item = grid.createEl("button", { cls: "hc-swatch-item", attr: { role: "radio", type: "button" } });
    const face = item.createDiv({ cls: "hc-swatch" });
    if (bg.custom) {
      if (bg.custom.mode !== "both") item.dataset.mode = bg.custom.mode;
      face.dataset.pattern = "custom";
      face.dataset.fit = bg.custom.fit;
      face.setCssProps(backgroundProps(backgrounds.url(bg.custom), bg.custom));
    } else if (bg.id !== "plain") {
      face.dataset.pattern = bg.id;
      face.setCssProps(patternProps(bg.id));
    }
    item.createDiv({ cls: "hc-swatch-label", text: bg.label });
    item.addEventListener("click", () => {
      if (store.settings.background === bg.id) return;
      store.settings.background = bg.id;
      paint();
      onPick?.();
      void store.commit();
    });
    return { id: bg.id, custom: bg.custom, item };
  });

  const paint = () => {
    let selected: HTMLElement | undefined;
    const chosen = store.settings.background;
    for (const { id, custom, item } of items) {
      const partner = custom ? partnerOf(store.settings.customBackgrounds, custom) : undefined;
      const on = chosen === id || (partner !== undefined && partner.id === chosen);
      item.toggleClass("is-selected", on);
      item.setAttr("aria-checked", String(on));
      item.tabIndex = -1;
      // Both images of a pair take the tab stop; the stylesheet hides one.
      if (on) {
        item.tabIndex = 0;
        selected = item;
      }
    }
    if (!selected) items[0].item.tabIndex = 0;
  };

  grid.addEventListener("keydown", (event) => {
    // Swatches for the other mode are hidden; the arrows skip them.
    const shown = items.filter(({ item }) => item.isShown());
    const index = shown.findIndex(({ item }) => item === event.target);
    if (index < 0) return;
    const rtl = grid.ownerDocument.defaultView?.getComputedStyle(grid).direction === "rtl";
    const previous = rtl ? "ArrowRight" : "ArrowLeft";
    const next = rtl ? "ArrowLeft" : "ArrowRight";
    const step = event.key === previous || event.key === "ArrowUp" ? -1
      : event.key === next || event.key === "ArrowDown" ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    const item = shown[(index + step + shown.length) % shown.length].item;
    item.focus();
    item.click();
  });
  paint();
  return { paint };
}
