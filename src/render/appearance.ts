/**
 * Settings that shape how a card surface looks, expressed as attributes
 * and custom properties on the view root. styles.css keys every visual
 * treatment off these; both views call this, so they cannot disagree.
 */

import { customForModes } from "../settings/custom-background";
import type { HomeCardsSettings } from "../settings/schema";
import { BACKGROUND_PROPS, pageBackgroundProps, PATTERN_PROPS, patternProps, type BackgroundStore } from "./backgrounds";

/** Paint `root` for the settings `s`; `backgrounds` supplies an added image's URL. */
export function applyAppearance(root: HTMLElement, s: HomeCardsSettings, backgrounds: BackgroundStore): void {
  root.addClass("home-cards");
  root.dataset.surface = s.cardSurface;

  const custom = customForModes(s);
  if (custom) {
    // Each mode's image and veil travel as properties on the root; a pair
    // shares its use, so either image names the fit.
    root.dataset.pattern = "custom";
    root.dataset.fit = (custom.light ?? custom.dark)?.fit ?? "pattern";
    root.setCssProps(pageBackgroundProps(backgrounds, custom));
  } else {
    delete root.dataset.fit;
    // The tiles stay: the pattern branch below replaces them only when the pattern changes.
    for (const prop of BACKGROUND_PROPS) {
      if (!(PATTERN_PROPS as readonly string[]).includes(prop)) root.style.removeProperty(prop);
    }
    if (s.background === "plain") {
      // Plain sets no attribute, so no background rule can fire.
      delete root.dataset.pattern;
      for (const prop of PATTERN_PROPS) root.style.removeProperty(prop);
    } else if (root.dataset.pattern !== s.background) {
      // The tiles are large strings, so they are set only when the pattern changes.
      root.dataset.pattern = s.background;
      root.setCssProps(patternProps(s.background));
    }
  }

  root.toggleClass("hc-accent-rubrics", s.accentRubrics);
  root.setCssProps({
    "--_hc-card-min": `${s.cardMinWidth}px`,
    "--_hc-dek-lines": String(s.dekLines),
  });
}
