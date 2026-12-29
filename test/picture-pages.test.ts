import assert from "node:assert/strict";
import { test } from "vitest";
import { buildCard } from "../src/compose/card";
import { composePage } from "../src/compose/compose";
import { pictureUsers } from "../src/compose/pictures";
import { compilePageScope } from "../src/compose/scope";
import { normalizeSettingsV4 } from "../src/settings/normalize";
import { refFromState, resolvePage, sameRef, stateFromRef } from "../src/settings/pages";
import { blankScope, defaultPicturesCard, defaultSettings, type PageScope } from "../src/settings/schema";
import { fakeVault } from "./fake-vault";

const scope = (over: Partial<PageScope>) => compilePageScope({ ...blankScope(), ...over });
const shown = (section: { cards: { file: { path: string }; reason: string }[] }) =>
  section.cards.map((card) => [card.file.path, card.reason]);

test("the whole vault shows every image, newest first, and says which notes use each", async () => {
  const vault = fakeVault(
    [
      { path: "Hokusai.md", fm: { cover: "wave.jpg" }, embeds: ["fuji.jpg", "badge.png|100"], mtime: 5000 },
      { path: "Prints.md", embeds: ["wave.jpg"], mtime: 4000 },
    ],
    {
      attachments: [
        { path: "Assets/wave.jpg", ctime: 300 },
        { path: "Assets/fuji.jpg", ctime: 400 },
        { path: "Assets/badge.png", ctime: 200 },
        { path: "Old/scan.jpg", ctime: 500 },
        { path: "Assets/notes.pdf", ctime: 600 },
      ],
      links: { "Hokusai.md": { "Assets/badge.png": 1, "Assets/fuji.jpg": 1, "Assets/wave.jpg": 1 }, "Prints.md": { "Assets/wave.jpg": 1 } },
    }
  );
  const page = await composePage(vault.app, defaultSettings(), { pictures: true });

  assert.equal(page.sections.length, 1);
  assert.deepEqual(shown(page.sections[0]), [
    ["Old/scan.jpg", "Not used in any note"],
    ["Assets/fuji.jpg", "In Hokusai"],
    ["Assets/wave.jpg", "In Hokusai and 1 more"],
    ["Assets/badge.png", "Linked from Hokusai"],
  ]);
  assert.deepEqual(page.sections[0].more, []);
  assert.equal(page.notes, 4);
});

test("a folder shows the pictures its notes use wherever they are stored, and the images kept in it", async () => {
  const vault = fakeVault(
    [
      { path: "Trips/Kyoto.md", embeds: ["temple.jpg"] },
      { path: "Work/Report.md", embeds: ["chart.png"] },
    ],
    { attachments: ["Assets/temple.jpg", "Assets/chart.png", "Trips/map.png", "Assets/other.jpg"] }
  );
  const page = await composePage(vault.app, defaultSettings(), { pictures: true, scope: scope({ kind: "folder", folder: "Trips" }) });

  assert.deepEqual(page.sections[0].cards.map((card) => card.file.path).sort(), ["Assets/temple.jpg", "Trips/map.png"]);
});

test("a tag page shows only the pictures of the notes that carry the tag", async () => {
  const vault = fakeVault(
    [
      { path: "Art.md", tags: ["art"], fm: { image: "print.jpg" } },
      { path: "Diary.md", embeds: ["lunch.jpg"] },
    ],
    { attachments: ["print.jpg", "lunch.jpg", "loose.jpg"] }
  );
  const page = await composePage(vault.app, defaultSettings(), { pictures: true, scope: scope({ kind: "tag", tag: "art" }) });

  assert.deepEqual(shown(page.sections[0]), [["print.jpg", "In Art"]]);
});

test("a note shows its own pictures in its order, then its links' pictures without repeating any", async () => {
  const vault = fakeVault(
    [
      { path: "Trip.md", embeds: ["second.jpg", "icon.png|100", "first.jpg", "hero.png|cover|80"] },
      { path: "Kyoto.md", embeds: ["first.jpg", "garden.jpg"], mtime: 3000 },
      { path: "Nara.md", embeds: ["garden.jpg", "deer.jpg"], mtime: 2000 },
      { path: "Elsewhere.md", embeds: ["unrelated.jpg"] },
    ],
    {
      attachments: [
        { path: "first.jpg", ctime: 100 },
        { path: "second.jpg", ctime: 200 },
        { path: "icon.png", ctime: 300 },
        { path: "hero.png", ctime: 400 },
        { path: "garden.jpg", ctime: 500 },
        { path: "deer.jpg", ctime: 600 },
        { path: "unrelated.jpg", ctime: 700 },
      ],
      links: { "Trip.md": { "Kyoto.md": 1, "Nara.md": 1 } },
    }
  );
  const settings = { ...defaultSettings(), dedupe: false };
  const page = await composePage(vault.app, settings, { pictures: true, note: "Trip.md" });

  assert.deepEqual(page.sections.map((s) => s.config.kind), ["pictures-in-note", "pictures-linked"]);
  assert.deepEqual(page.sections[0].cards.map((card) => card.file.path), ["hero.png", "second.jpg", "first.jpg"]);
  assert.deepEqual(shown(page.sections[1]), [
    ["deer.jpg", "In Nara"],
    ["garden.jpg", "In Kyoto and 1 more"],
  ]);
  assert.equal(page.notes, 5);
});

test("picture cards use the stored look and never read a picture as text", async () => {
  const vault = fakeVault([{ path: "Book.md", embeds: ["jacket.jpg"] }], { attachments: ["jacket.jpg"] });
  const settings = { ...defaultSettings(), picturesCard: { ...defaultPicturesCard(), design: "summary" as const, summaryLines: 2 } };
  let summaries = 0;
  const page = await composePage(vault.app, settings, {
    pictures: true,
    deks: async () => { summaries++; return "text"; },
  });
  const card = page.sections[0].cards[0];

  assert.equal(card.design?.design, "summary");
  assert.equal(card.dek, "");
  assert.equal(card.image, "app://vault/jacket.jpg");
  assert.equal(summaries, 0);
  assert.equal(vault.reads.size, 0);
});

test("an image in a base becomes a picture card without a summary read", async () => {
  const vault = fakeVault([], { attachments: ["Gallery/wave.jpg"] });
  const file = vault.app.vault.getFileByPath("Gallery/wave.jpg");
  assert.ok(file);
  let summaries = 0;
  const card = await buildCard({
    settings: defaultSettings(),
    cacheOf: () => null,
    now: new Date(0),
    metaKey: "date",
    fields: [],
    image: "cover",
    design: { ...defaultPicturesCard(), design: "cover", summaryLines: 3 },
    pictures: () => ({ pictures: [{ url: "app://vault/Gallery/wave.jpg", whole: false }] }),
    icons: new Map(),
    deks: async () => { summaries++; return "text"; },
  }, file);

  assert.equal(card.title, "wave");
  assert.equal(card.image, "app://vault/Gallery/wave.jpg");
  assert.equal(card.dek, "");
  assert.equal(summaries, 0);
});

test("the notes that link to a picture are the ones its menu can open", () => {
  const vault = fakeVault(
    [{ path: "Prints.md" }, { path: "Hokusai.md" }, { path: "Diary.md" }],
    { attachments: ["wave.jpg"], links: { "Prints.md": { "wave.jpg": 2 }, "Hokusai.md": { "wave.jpg": 1, "Prints.md": 1 }, "Diary.md": { "Prints.md": 1 } } }
  );
  const users = pictureUsers(vault.app, vault.app.vault.getFileByPath("wave.jpg")!);

  assert.deepEqual(users.map((note) => note.path), ["Hokusai.md", "Prints.md"]);
});

test("a Pictures tab keeps its page and switch through a restart", () => {
  const settings = defaultSettings();
  for (const ref of [{ pictures: true as const }, { folder: "Trips", pictures: true as const }, { note: "Trip.md", pictures: true as const }]) {
    const restored = refFromState(JSON.parse(JSON.stringify(stateFromRef(ref))));
    assert.deepEqual(restored, ref);
    const notes = { ...ref, pictures: undefined };
    assert.equal(sameRef(restored, notes), false);
    const resolved = resolvePage(settings, restored);
    const plain = resolvePage(settings, notes);
    assert.ok(resolved && plain);
    assert.notEqual(resolved.key, plain.key);
    assert.equal(resolved.title, `Pictures: ${plain.title}`);
  }
  assert.deepEqual(refFromState({ folder: "Trips", pictures: "yes" }), { folder: "Trips" });
});

test("one Pictures look is stored, falls back when missing or damaged, and survives a restart", () => {
  const fresh = normalizeSettingsV4(undefined);
  assert.deepEqual(fresh.picturesCard, defaultPicturesCard());
  assert.equal(fresh.picturesCard.design, "poster");
  assert.equal(fresh.picturesCard.layout, "staggered-columns");

  const older = normalizeSettingsV4({ version: 3, sections: [] });
  assert.deepEqual(older.picturesCard, defaultPicturesCard());

  const damaged = normalizeSettingsV4({ ...fresh, picturesCard: { design: "mosaic", layout: 7, summaryLines: "lots" } });
  assert.deepEqual(damaged.picturesCard, defaultPicturesCard());

  fresh.picturesCard = { ...fresh.picturesCard, design: "cover", layout: "grid", pictureFit: "whole" };
  const restarted = normalizeSettingsV4(JSON.parse(JSON.stringify(fresh)));
  assert.deepEqual(restarted.picturesCard, fresh.picturesCard);
});
