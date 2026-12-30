import { effectiveSectionLayout, FILE_FIELDS, offersWithoutPicture, sectionLayouts, type SectionCardDesign } from "./schema";

export interface LookControls {
  layout: boolean;
  picture: boolean;
  fit: boolean;
  shape: boolean;
  without: boolean;
  underTitle: boolean;
  fields: boolean;
  lines: boolean;
  posterCaption: boolean;
}

export function lookControls(design: SectionCardDesign, pictures: boolean): LookControls {
  const layout = effectiveSectionLayout(design);
  const hasPicture = design.picture !== "none";
  const detailed = design.design === "summary" || design.design === "cover";
  const poster = design.design === "poster";
  return {
    layout: sectionLayouts(design.design).length > 0,
    picture: !pictures,
    fit: hasPicture,
    shape: layout !== "staggered-columns" && hasPicture && design.pictureFit === "crop" && design.design !== "summary",
    without: !pictures && offersWithoutPicture({ design: design.design, layout }) && hasPicture,
    underTitle: !pictures || !poster,
    fields: pictures ? detailed : detailed || poster,
    lines: !pictures && (detailed || poster),
    posterCaption: poster && hasPicture,
  };
}

export interface PropertyChoice {
  value: string;
  label: string;
}

export function lookPropertyChoices(pictures: boolean, vaultProperties: readonly string[], stored: string): PropertyChoice[] {
  const choices: PropertyChoice[] = [
    { value: "", label: "None" },
    ...FILE_FIELDS.map((field) => ({ value: field.id, label: field.label })),
    ...(pictures ? [] : vaultProperties.map((key) => ({ value: key, label: key }))),
  ];
  if (stored && !choices.some((choice) => choice.value === stored)) choices.push({ value: stored, label: missingLabel(stored, pictures) });
  return choices;
}

export function missingLabel(key: string, pictures: boolean): string {
  return `${key} (${pictures ? "not on pictures" : "not in vault"})`;
}
