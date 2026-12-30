import type { App, TFile } from "obsidian";
import { cardImageOf } from "../settings/normalize";
import type { HomeCardsSettings, SectionCardDesign } from "../settings/schema";
import { buildCard, type CardItem, type DekSource } from "./card";
import { cardPictureSelection, IMAGE_FILE, standInPictures } from "./images";
import { pictureLead } from "./pictures";

export interface PreviewOptions {
  settings: HomeCardsSettings;
  design: SectionCardDesign;
  metaKey: string;
  deks: DekSource;
  now?: Date;
}

export function previewCard(app: App, file: TFile, { settings, design, metaKey, deks, now = new Date() }: PreviewOptions): Promise<CardItem> {
  return buildCard({
    settings,
    cacheOf: (note) => app.metadataCache.getFileCache(note),
    now,
    metaKey,
    fields: design.propertiesShown,
    design: { ...design, propertiesShown: [...design.propertiesShown] },
    image: cardImageOf(design),
    pictures: (note, cache) => cardPictureSelection(app, note, cache, settings.imageProperties, {
      includeEmbeds: design.picture === "automatic", webImages: settings.webImages === true,
    }),
    fallbackPicture: settings.standInFromFolder ? standInPictures(app, settings.standInFolder) : undefined,
    icons: new Map(),
    deks,
  }, file, IMAGE_FILE.test(file.path) ? pictureLead(file) : undefined);
}
