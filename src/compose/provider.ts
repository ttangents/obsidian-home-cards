/**
 * Home Cards' own API, versions 1 and 2: it lends the background patterns, and
 * the images the reader added, to other plugins. Pagewise paints them behind its
 * pages for readers who install both plugins (Pagewise D29). The contract is
 * API.md in Home Cards' Vibes folder; test/contract/home-cards-api.json pins
 * its literals.
 *
 * Home Cards is the provider in the family handshake of the Vibes standard:
 * `home-cards:ready` carries the frozen APIs, version 1 then version 2, once
 * the layout is ready and again on every `home-cards:request`; `home-cards:unload` goes first in `onunload`;
 * `home-cards:changed` says the list of backgrounds changed. After unload the
 * API is inert, and `backgrounds()` returns an empty list.
 *
 * Pure: it reaches the workspace's events only through the bus it is given,
 * and main.ts hands it the patterns and images to lend.
 */

import type { EventRef } from "obsidian";
import { partnerOf } from "../settings/custom-background";
import type { BackgroundMode, CustomBackground } from "../settings/schema";
import type { EventBus } from "./partner";

/** The oldest API version this Home Cards serves: the first argument of `home-cards:ready`. */
export const HOME_CARDS_API_VERSION = 1;

/** Every API version this Home Cards serves, in the order `home-cards:ready` passes them. */
export const HOME_CARDS_API_VERSIONS = [1, 2] as const;

/** The workspace events in Home Cards' contract. */
export const HOME_CARDS_EVENTS = {
  ready: "home-cards:ready",
  request: "home-cards:request",
  unload: "home-cards:unload",
  changed: "home-cards:changed",
} as const;

/** One background as version 1 hands it over. */
export interface ApiBackground {
  id: string;
  label: string;
  /** The image for light themes and for dark themes: a data URL or an `app://` URL. */
  light: string;
  dark: string;
  /** Home Cards' veil for each theme, from 0 to 1: the share of the theme background laid over the image. */
  veil: { light: number; dark: number };
}

/** Version 1 of Home Cards' API. */
export interface HomeCardsApi {
  readonly version: 1;
  /** Every built-in pattern, then every added image, in the background picker's order. */
  backgrounds(): ApiBackground[];
}

/**
 * One background as version 2 hands it over: version 1's fields, and every id
 * that picks it. A light and dark pair is one entry whose `ids` holds both
 * images' ids, so a consumer finds the entry from either one it stored.
 */
export interface ApiBackgroundV2 extends ApiBackground {
  /** Every id that picks this background, its own `id` first. */
  ids: string[];
}

/** Version 2 of Home Cards' API: a light and dark pair of added images is one background. */
export interface HomeCardsApiV2 {
  readonly version: 2;
  /** Every built-in pattern, then the added images, a pair as one entry, in the background picker's order. */
  backgrounds(): ApiBackgroundV2[];
}

/** A built-in pattern as main.ts knows it: its tiles from the bundle and its veils in percent. */
export interface PatternSource {
  id: string;
  label: string;
  tiles: { readonly light: string; readonly dark: string } | undefined;
  veil: { readonly light: number; readonly dark: number } | undefined;
}

/**
 * An image the reader added: the URL Obsidian serves it from, its fade in
 * percent, the mode it is for, and the id of its other-mode partner when the
 * two make a valid pair.
 */
export interface ImageSource {
  id: string;
  label: string;
  url: string;
  fade: number;
  mode?: BackgroundMode;
  pair?: string;
}

/**
 * The added images as the APIs lend them, in the picker's order: each with
 * the URL Obsidian serves it from, its mode, and its partner's id when the two
 * make a valid pair.
 */
export function imageSources(images: readonly CustomBackground[], url: (bg: CustomBackground) => string): ImageSource[] {
  return images.map((bg) => ({
    id: bg.id,
    label: bg.label,
    url: url(bg),
    fade: bg.fade,
    mode: bg.mode,
    pair: partnerOf(images, bg)?.id,
  }));
}

/** A percentage as a share from 0 to 1, rounded to three places. */
function share(percent: number): number {
  const clamped = Math.min(100, Math.max(0, percent));
  return Math.round(clamped * 10) / 1000;
}

/**
 * The URL with every character that could end a CSS `url()` value written as
 * a percent escape: quotes, backslashes, parentheses and white space. Obsidian
 * serves `app://` URLs decoded, so the escaped URL loads the same file, and a
 * vault named "Notes (work)" still passes a consumer's check.
 */
export function cssSafeUrl(url: string): string {
  return url.replace(/[\s"'()\\]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`);
}

/**
 * The list version 1's `backgrounds()` returns: each pattern with both tiles
 * and both veils, then each added image, which serves both themes and is
 * veiled by its own fade. A pattern missing a tile or a veil is left out.
 */
export function listBackgrounds(patterns: readonly PatternSource[], images: readonly ImageSource[]): ApiBackground[] {
  return [
    ...lentPatterns(patterns),
    ...images.map((image) => lentImages(image, image)),
  ];
}

/**
 * The list version 2's `backgrounds()` returns: version 1's list, except that
 * a light image and a dark image that name each other become one entry, where
 * the first of them stands, with the light image's id and label, each image
 * for its own theme, and both ids. An image for one mode without such a
 * partner serves both themes, as in version 1.
 */
export function listPairedBackgrounds(patterns: readonly PatternSource[], images: readonly ImageSource[]): ApiBackgroundV2[] {
  const list: ApiBackgroundV2[] = lentPatterns(patterns).map((bg) => ({ ...bg, ids: [bg.id] }));
  const byId = new Map(images.map((image) => [image.id, image]));
  const lent = new Set<string>();
  for (const image of images) {
    if (lent.has(image.id)) continue;
    const partner = partnerIn(byId, image);
    const light = partner && image.mode === "dark" ? partner : image;
    const dark = partner && image.mode === "light" ? partner : image;
    lent.add(light.id).add(dark.id);
    list.push({ ...lentImages(light, dark), ids: partner ? [light.id, dark.id] : [image.id] });
  }
  return list;
}

function lentPatterns(patterns: readonly PatternSource[]): ApiBackground[] {
  const list: ApiBackground[] = [];
  for (const { id, label, tiles, veil } of patterns) {
    if (!tiles || !veil) continue;
    list.push({ id, label, light: tiles.light, dark: tiles.dark, veil: { light: share(veil.light), dark: share(veil.dark) } });
  }
  return list;
}

/** One entry from the image for light themes and the image for dark themes, which may be the same. */
function lentImages(light: ImageSource, dark: ImageSource): ApiBackground {
  return {
    id: light.id,
    label: light.label,
    light: cssSafeUrl(light.url),
    dark: cssSafeUrl(dark.url),
    veil: { light: share(light.fade), dark: share(dark.fade) },
  };
}

/** The image's partner when the two are for opposite modes and name each other. */
function partnerIn(byId: ReadonlyMap<string, ImageSource>, image: ImageSource): ImageSource | undefined {
  if (image.mode !== "light" && image.mode !== "dark") return undefined;
  const partner = image.pair === undefined ? undefined : byId.get(image.pair);
  if (!partner || partner.pair !== image.id) return undefined;
  return partner.mode === (image.mode === "light" ? "dark" : "light") ? partner : undefined;
}

type Warn = (message: string, detail?: unknown) => void;

/** What Home Cards lends: its built-in patterns and the images the reader added. */
export interface LentSources {
  patterns: readonly PatternSource[];
  images: readonly ImageSource[];
}

/**
 * Announces Home Cards' APIs and keeps them inert after unload. main.ts calls
 * `listen` in `onload`, `ready` once the layout is ready, `changed` when the
 * added images change, and `unload` first in `onunload`.
 */
export class ApiProvider {
  private live = false;
  private gone = false;
  private warned = false;
  /** The added images as partners last saw them, in imagesKey's form. */
  private lentImages = "";

  /** The one version 1 object every `ready` carries, first, until Home Cards reloads. */
  readonly api: HomeCardsApi;
  /** The one version 2 object every `ready` carries, second, until Home Cards reloads. */
  readonly apiV2: HomeCardsApiV2;

  constructor(
    private readonly bus: EventBus,
    sources: () => LentSources,
    private readonly warn: Warn = (message, detail) => console.warn(message, detail ?? "")
  ) {
    this.api = Object.freeze({
      version: 1 as const,
      backgrounds: (): ApiBackground[] => this.guard(() => {
        const { patterns, images } = sources();
        return listBackgrounds(patterns, images);
      }),
    });
    this.apiV2 = Object.freeze({
      version: 2 as const,
      backgrounds: (): ApiBackgroundV2[] => this.guard(() => {
        const { patterns, images } = sources();
        return listPairedBackgrounds(patterns, images);
      }),
    });
  }

  /** Remember the added images partners start from, without telling them anything. */
  startFrom(images: readonly CustomBackground[]): void {
    this.lentImages = imagesKey(images);
  }

  /**
   * Tell partners when the reader added, removed, renamed or refaded an image,
   * or changed its mode or partner; other settings changes say nothing.
   */
  noticeImages(images: readonly CustomBackground[]): void {
    const key = imagesKey(images);
    if (key === this.lentImages) return;
    this.lentImages = key;
    this.changed();
  }

  /** Answer requests; the caller passes its `registerEvent`. */
  listen(register: (ref: EventRef) => void): void {
    register(
      this.bus.on(HOME_CARDS_EVENTS.request, () => {
        if (this.live) this.announce();
      })
    );
  }

  /** The API is usable: announce it now, and on every request from here on. */
  ready(): void {
    if (this.gone || this.live) return;
    this.live = true;
    this.announce();
  }

  /** The list of backgrounds changed. */
  changed(): void {
    if (this.live) this.bus.trigger(HOME_CARDS_EVENTS.changed);
  }

  /** Home Cards is unloading: say so, and make the API inert. */
  unload(): void {
    if (this.gone) return;
    this.gone = true;
    this.live = false;
    this.bus.trigger(HOME_CARDS_EVENTS.unload);
  }

  private announce(): void {
    this.bus.trigger(HOME_CARDS_EVENTS.ready, this.api, this.apiV2);
  }

  /** An empty list after unload, and in place of a failure, which is reported once. */
  private guard<T>(list: () => T[]): T[] {
    if (this.gone) return [];
    try {
      return list();
    } catch (error) {
      if (!this.warned) {
        this.warned = true;
        this.warn("Home Cards: could not list its backgrounds for another plugin.", error);
      }
      return [];
    }
  }
}

/** A key that changes whenever an added image's place in `backgrounds()` changes. */
export function imagesKey(
  images: readonly { id: string; label: string; file: string; fade: number; mode?: BackgroundMode; pair?: string }[]
): string {
  return JSON.stringify(images.map(({ id, label, file, fade, mode, pair }) => [id, label, file, fade, mode, pair ?? null]));
}
