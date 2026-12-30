import assert from "node:assert/strict";
import { test } from "vitest";
import { lookControls, lookPropertyChoices, type LookControls } from "../src/settings/look";
import {
  CARD_DESIGNS,
  CARD_PICTURE_FITS,
  defaultPicturesCard,
  effectiveSectionLayout,
  FILE_FIELDS,
  offersWithoutPicture,
  PICTURE_SOURCES,
  SECTION_LAYOUTS,
  sectionLayouts,
  type SectionCardDesign,
} from "../src/settings/schema";

const looks: SectionCardDesign[] = CARD_DESIGNS.flatMap(({ id: design }) =>
  SECTION_LAYOUTS.flatMap(({ id: layout }) =>
    PICTURE_SOURCES.flatMap(({ id: picture }) =>
      CARD_PICTURE_FITS.map(({ id: pictureFit }) => ({ ...defaultPicturesCard(), design, layout, picture, pictureFit }))
    )
  )
);
const named = (look: SectionCardDesign) => `${look.design} ${look.layout} ${look.picture} ${look.pictureFit}`;

function before(look: SectionCardDesign, pictures: boolean): LookControls {
  const layout = effectiveSectionLayout(look);
  const detailed = look.design === "summary" || look.design === "cover";
  return {
    layout: sectionLayouts(look.design).length > 0,
    picture: !pictures,
    fit: look.picture !== "none",
    shape: layout !== "staggered-columns" && look.picture !== "none" && look.pictureFit === "crop" && look.design !== "summary",
    without: !pictures && offersWithoutPicture({ design: look.design, layout }) && look.picture !== "none",
    underTitle: true,
    fields: detailed || look.design === "poster",
    lines: detailed || look.design === "poster",
    posterCaption: look.design === "poster" && look.picture !== "none",
  };
}

test("a note section's look offers its controls, with a caption style only on a Poster that shows pictures, for every design, layout, picture and fit", () => {
  for (const look of looks) assert.deepEqual(lookControls(look, false), before(look, false), named(look));
});

test("the Pictures look drops summary lines everywhere, and under-the-title and properties on a Poster, and changes nothing else", () => {
  for (const look of looks) {
    const poster = look.design === "poster";
    assert.deepEqual(
      lookControls(look, true),
      { ...before(look, true), lines: false, underTitle: !poster, fields: !poster && before(look, true).fields },
      named(look)
    );
  }
  const poster = lookControls(defaultPicturesCard(), true);
  assert.deepEqual([poster.lines, poster.underTitle, poster.fields], [false, false, false]);
  assert.equal(poster.posterCaption, true);
  const cover = lookControls({ ...defaultPicturesCard(), design: "cover" }, true);
  assert.equal(cover.posterCaption, false);
  assert.deepEqual([cover.lines, cover.underTitle, cover.fields], [false, true, true]);
});

test("a picture's property choices are its file details, and a stored note property stays visible as not on pictures", () => {
  const vault = ["type", "status", "cover"];
  const none = { value: "", label: "None" };
  const fileChoices = FILE_FIELDS.map((f) => ({ value: f.id, label: f.label }));
  const noteChoices = vault.map((key) => ({ value: key, label: key }));

  assert.deepEqual(lookPropertyChoices(true, vault, ""), [none, ...fileChoices]);
  assert.deepEqual(lookPropertyChoices(true, vault, "file.folder"), [none, ...fileChoices]);
  assert.deepEqual(lookPropertyChoices(true, vault, "type"), [none, ...fileChoices, { value: "type", label: "type (not on pictures)" }]);
  assert.deepEqual(lookPropertyChoices(true, vault, "gone"), [none, ...fileChoices, { value: "gone", label: "gone (not on pictures)" }]);

  assert.deepEqual(lookPropertyChoices(false, vault, ""), [none, ...fileChoices, ...noteChoices]);
  assert.deepEqual(lookPropertyChoices(false, vault, "file.mtime"), [none, ...fileChoices, ...noteChoices]);
  assert.deepEqual(lookPropertyChoices(false, vault, "status"), [none, ...fileChoices, ...noteChoices]);
  assert.deepEqual(lookPropertyChoices(false, vault, "gone"), [none, ...fileChoices, ...noteChoices, { value: "gone", label: "gone (not in vault)" }]);
});
