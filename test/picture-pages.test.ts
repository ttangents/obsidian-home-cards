import type { TFile } from "obsidian";
import assert from "node:assert/strict";
import { test } from "vitest";
import { buildCard } from "../src/compose/card";
import { composePage } from "../src/compose/compose";
import { MENU_NOTES, pictureUsers } from "../src/compose/pictures";
import { compilePageScope } from "../src/compose/scope";
import { normalizeSettingsV4 } from "../src/settings/normalize";
import { refFromState, resolvePage, sameRef, stateFromRef } from "../src/settings/pages";
import { blankScope, defaultPicturesCard, defaultSettings, type PageScope } from "../src/settings/schema";
import { fakeVault } from "./fake-vault";

const scope = (over: Partial<PageScope>) => compilePageScope({ ...blankScope(), ...over });
const shown = (section: { cards: { file: { path: string }; title: string; reason: string }[] }) =>
  section.cards.map((card) => [card.file.path, card.title, card.reason]);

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
        { path: "Assets/map.jpg", ctime: 100 },
        { path: "Assets/notes.pdf", ctime: 600 },
      ],
      links: {
        "Hokusai.md": { "Assets/badge.png": 1, "Assets/fuji.jpg": 1, "Assets/wave.jpg": 1 },
        "Prints.md": { "Assets/wave.jpg": 1, "Assets/map.jpg": 1 },
      },
    }
  );
  const page = await composePage(vault.app, defaultSettings(), { pictures: true });

  assert.equal(page.sections.length, 1);
  assert.deepEqual(shown(page.sections[0]), [
    ["Old/scan.jpg", "scan", "Not used in any note"],
    ["Assets/fuji.jpg", "Hokusai", "fuji.jpg"],
    ["Assets/wave.jpg", "Hokusai", "wave.jpg · 2 notes"],
    ["Assets/badge.png", "badge", "Linked from Hokusai"],
    ["Assets/map.jpg", "map", "Linked from Prints"],
  ]);
  assert.deepEqual(page.sections[0].more, []);
  assert.equal(page.notes, 5);
  const wave = page.sections[0].cards.find((card) => card.file.path === "Assets/wave.jpg");
  assert.ok(wave?.search.includes("hokusai") && wave.search.includes("wave"));
});

test("a picture's filter text holds its full file name and every note that uses it, whatever its card shows", async () => {
  const vault = fakeVault(
    [
      { path: "Trip.md", embeds: ["hero.png", "shared.jpg"], mtime: 1000 },
      { path: "Kyoto.md", embeds: ["shared.jpg", "garden.jpg"], mtime: 3000 },
      { path: "Nara Park.md", embeds: ["shared.jpg", "garden.jpg"], mtime: 2000 },
      { path: "Osaka.md", embeds: ["garden.jpg"], mtime: 500 },
      { path: "Sapporo.md", mtime: 9000 },
    ],
    {
      attachments: ["hero.png", "shared.jpg", "garden.jpg", "Old/charlotte-bronte.jpg", "Scans/map.jpg"],
      links: {
        "Trip.md": { "hero.png": 1, "shared.jpg": 1, "Kyoto.md": 1 },
        "Kyoto.md": { "shared.jpg": 1, "garden.jpg": 1 },
        "Nara Park.md": { "shared.jpg": 1, "garden.jpg": 1 },
        "Osaka.md": { "garden.jpg": 1, "Scans/map.jpg": 1 },
        "Sapporo.md": { "Scans/map.jpg": 1 },
      },
    }
  );
  const words = (cards: { file: { path: string }; search: string }[], path: string) => cards.find((card) => card.file.path === path)?.search ?? "";

  const home = (await composePage(vault.app, defaultSettings(), { pictures: true })).sections[0].cards;
  const unused = words(home, "Old/charlotte-bronte.jpg");
  assert.ok(unused.includes("charlotte-bronte.jpg"), unused);
  assert.equal(home.find((card) => card.file.path === "Scans/map.jpg")?.reason, "Linked from Sapporo and 1 more");
  const map = words(home, "Scans/map.jpg");
  for (const name of ["map.jpg", "osaka"]) assert.ok(map.includes(name), `${name} in ${map}`);
  const garden = words(home, "garden.jpg");
  for (const name of ["garden.jpg", "kyoto", "nara park", "osaka"]) assert.ok(garden.includes(name), `${name} in ${garden}`);

  const note = await composePage(vault.app, { ...defaultSettings(), dedupe: false }, { pictures: true, note: "Trip.md" });
  const own = note.sections[0].cards;
  assert.equal(own.find((card) => card.file.path === "hero.png")?.reason, "In this note");
  const hero = words(own, "hero.png");
  for (const name of ["hero.png", "trip"]) assert.ok(hero.includes(name), `${name} in ${hero}`);
  const shared = words(own, "shared.jpg");
  for (const name of ["shared.jpg", "kyoto", "nara park"]) assert.ok(shared.includes(name), `${name} in ${shared}`);
  const linked = words(note.sections[1].cards, "garden.jpg");
  for (const name of ["garden.jpg", "kyoto"]) assert.ok(linked.includes(name), `${name} in ${linked}`);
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

test("tag and property pages show only their notes' own pictures, without following a linked note's picture", async () => {
  const vault = fakeVault(
    [
      { path: "Art.md", tags: ["art"], fm: { image: "print.jpg", cover: "[[Artist]]", status: "framed" }, embeds: ["sketch.jpg"] },
      { path: "Artist.md", fm: { cover: "portrait.jpg" } },
      { path: "Diary.md", embeds: ["lunch.jpg"], fm: { status: "draft" } },
    ],
    { attachments: [{ path: "print.jpg", ctime: 200 }, { path: "sketch.jpg", ctime: 100 }, "portrait.jpg", "lunch.jpg", "loose.jpg"] }
  );
  const expected = [["print.jpg", "Art", "print.jpg"], ["sketch.jpg", "Art", "sketch.jpg"]];
  const tag = await composePage(vault.app, defaultSettings(), { pictures: true, scope: scope({ kind: "tag", tag: "art" }) });
  const property = await composePage(vault.app, defaultSettings(), {
    pictures: true, scope: scope({ kind: "property", propertyKey: "status", propertyValue: "framed" }),
  });

  assert.deepEqual(shown(tag.sections[0]), expected);
  assert.deepEqual(shown(property.sections[0]), expected);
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
      links: {
        "Trip.md": { "Kyoto.md": 1, "Nara.md": 1, "first.jpg": 1, "second.jpg": 1, "hero.png": 1, "icon.png": 1 },
        "Kyoto.md": { "first.jpg": 1, "garden.jpg": 1 },
        "Nara.md": { "garden.jpg": 1, "deer.jpg": 1 },
        "Elsewhere.md": { "Trip.md": 1, "unrelated.jpg": 1 },
      },
    }
  );
  const settings = { ...defaultSettings(), dedupe: false };
  const page = await composePage(vault.app, settings, { pictures: true, note: "Trip.md" });

  assert.deepEqual(page.sections.map((s) => s.config.kind), ["pictures-in-note", "pictures-linked"]);
  assert.deepEqual(shown(page.sections[0]), [
    ["hero.png", "hero", "In this note"],
    ["second.jpg", "second", "In this note"],
    ["first.jpg", "Kyoto", "Also in Kyoto · first.jpg"],
  ]);
  assert.deepEqual(shown(page.sections[1]), [
    ["deer.jpg", "Nara", "deer.jpg"],
    ["garden.jpg", "Kyoto", "garden.jpg · 2 notes"],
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

test("every kind of Pictures page uses the one stored look", async () => {
  const vault = fakeVault(
    [{ path: "Trips/Kyoto.md", embeds: ["temple.jpg"] }, { path: "Trips/Nara.md", embeds: ["deer.jpg"] }],
    { attachments: ["temple.jpg", "deer.jpg"], links: { "Trips/Kyoto.md": { "Trips/Nara.md": 1 } } }
  );
  const look = { ...defaultPicturesCard(), design: "cover" as const, layout: "grid" as const, pictureFit: "whole" as const, summaryLines: 0 };
  const settings = { ...defaultSettings(), picturesCard: look };
  const pages = [
    await composePage(vault.app, settings, { pictures: true }),
    await composePage(vault.app, settings, { pictures: true, scope: scope({ kind: "folder", folder: "Trips" }) }),
    await composePage(vault.app, settings, { pictures: true, note: "Trips/Kyoto.md" }),
  ];
  const designs = pages.flatMap((page) => page.sections.flatMap((section) => section.cards.map((card) => card.design)));

  assert.equal(designs.length, 6);
  for (const design of designs) assert.deepEqual(design, look);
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

test("a note whose picture property names the picture titles its card before a newer note that embeds it", async () => {
  const vault = fakeVault(
    [
      { path: "People/Ada Lovelace.md", fm: { cover: "ada.jpg" }, mtime: 100 },
      { path: "What Note G computes.md", embeds: ["ada.jpg", "engine.jpg"], mtime: 900 },
      { path: "People/Babbage.md", fm: { image: "[[engine.jpg]]" }, mtime: 50 },
      { path: "Tour.md", fm: { cover: "map.jpg" }, embeds: ["ada.jpg", "engine.jpg", "loom.jpg"], mtime: 950 },
      { path: "Weaving.md", embeds: ["loom.jpg"], mtime: 400 },
    ],
    { attachments: [{ path: "ada.jpg", ctime: 3 }, { path: "engine.jpg", ctime: 2 }, { path: "loom.jpg", ctime: 1 }, { path: "map.jpg", ctime: 0 }] }
  );
  const page = await composePage(vault.app, defaultSettings(), { pictures: true });

  assert.deepEqual(shown(page.sections[0]), [
    ["ada.jpg", "Ada Lovelace", "ada.jpg · 3 notes"],
    ["engine.jpg", "Babbage", "engine.jpg · 3 notes"],
    ["loom.jpg", "Tour", "loom.jpg · 2 notes"],
    ["map.jpg", "Tour", "map.jpg"],
  ]);
});

test("on a note's page, a picture titled by another note says it is also in that note", async () => {
  const vault = fakeVault(
    [
      { path: "People/Ada Lovelace.md", fm: { cover: "ada.jpg" }, mtime: 100 },
      { path: "What Note G computes.md", embeds: ["ada.jpg"], mtime: 900 },
      { path: "Tour.md", fm: { cover: "map.jpg" }, embeds: ["ada.jpg", "loom.jpg", "engine.jpg"], mtime: 950 },
      { path: "Weaving.md", embeds: ["loom.jpg"], mtime: 400 },
      { path: "Machines/Babbage.md", fm: { image: "[[engine.jpg]]" }, mtime: 50 },
      { path: "Machines/Difference.md", embeds: ["engine.jpg"], mtime: 300 },
      { path: "Machines/Analytical.md", embeds: ["engine.jpg"], mtime: 200 },
    ],
    {
      attachments: [{ path: "ada.jpg", ctime: 3 }, { path: "engine.jpg", ctime: 2 }, { path: "loom.jpg", ctime: 1 }, { path: "map.jpg", ctime: 0 }],
      links: {
        "What Note G computes.md": { "ada.jpg": 1 },
        "Tour.md": { "ada.jpg": 1, "loom.jpg": 1, "engine.jpg": 1 },
        "Weaving.md": { "loom.jpg": 1 },
        "Machines/Difference.md": { "engine.jpg": 1 },
        "Machines/Analytical.md": { "engine.jpg": 1 },
      },
    }
  );
  const tour = await composePage(vault.app, defaultSettings(), { pictures: true, note: "Tour.md" });

  assert.deepEqual(shown(tour.sections[0]), [
    ["map.jpg", "map", "In this note"],
    ["ada.jpg", "Ada Lovelace", "Also in Ada Lovelace and 1 more · ada.jpg"],
    ["loom.jpg", "Weaving", "Also in Weaving · loom.jpg"],
    ["engine.jpg", "Babbage", "Also in Babbage and 2 more · engine.jpg"],
  ]);

  const leads = (page: { sections: { cards: { file: { path: string }; title: string; reason: string }[] }[] }) =>
    Object.fromEntries(shown(page.sections[0]).map(([path, title, reason]) => [path, [title, reason]]));
  const everything = await composePage(vault.app, defaultSettings(), { pictures: true });
  assert.deepEqual(leads(everything)["ada.jpg"], ["Ada Lovelace", "ada.jpg · 3 notes"]);
  assert.deepEqual(leads(everything)["loom.jpg"], ["Tour", "loom.jpg · 2 notes"]);
  assert.deepEqual(leads(everything)["engine.jpg"], ["Babbage", "engine.jpg · 4 notes"]);

  const machines = await composePage(vault.app, defaultSettings(), { pictures: true, scope: scope({ kind: "folder", folder: "Machines" }) });
  assert.deepEqual(leads(machines), { "engine.jpg": ["Babbage", "engine.jpg · 3 notes"] });
});

test("among notes alike, the newest changed titles a picture, whatever their order or path, and a tie goes by path", async () => {
  const vault = fakeVault(
    [
      { path: "A/Early cover.md", fm: { cover: "dune.jpg" }, mtime: 100 },
      { path: "B/Late text.md", embeds: ["dune.jpg"], mtime: 900 },
      { path: "Z/Late cover.md", fm: { cover: "dune.jpg" }, mtime: 500 },
      { path: "A/Early text.md", embeds: ["sand.jpg"], mtime: 100 },
      { path: "Z/Late text.md", embeds: ["sand.jpg"], mtime: 500 },
      { path: "Y/Abe.md", embeds: ["tie.jpg"], mtime: 300 },
      { path: "X/Zed.md", embeds: ["tie.jpg"], mtime: 300 },
      { path: "Z/Recent cover.md", fm: { cover: "dawn.jpg" }, mtime: 800 },
      { path: "C/Busy text.md", embeds: ["dawn.jpg"], mtime: 990 },
      { path: "A/Old cover.md", fm: { cover: "dawn.jpg" }, mtime: 200 },
    ],
    { attachments: [{ path: "dawn.jpg", ctime: 4 }, { path: "dune.jpg", ctime: 3 }, { path: "sand.jpg", ctime: 2 }, { path: "tie.jpg", ctime: 1 }] }
  );
  const page = await composePage(vault.app, defaultSettings(), { pictures: true });

  assert.deepEqual(shown(page.sections[0]), [
    ["dawn.jpg", "Recent cover", "dawn.jpg · 3 notes"],
    ["dune.jpg", "Late cover", "dune.jpg · 3 notes"],
    ["sand.jpg", "Late text", "sand.jpg · 2 notes"],
    ["tie.jpg", "Zed", "tie.jpg · 2 notes"],
  ]);
});

test("as a row, a picture keeps its picture and a note does not", async () => {
  const vault = fakeVault([{ path: "Book.md", embeds: ["jacket.jpg"] }], { attachments: ["jacket.jpg"] });
  const row = { ...defaultPicturesCard(), design: "row" as const };
  const context = {
    settings: defaultSettings(),
    cacheOf: (file: TFile) => vault.app.metadataCache.getFileCache(file),
    now: new Date(0),
    metaKey: "date",
    fields: [],
    image: "none" as const,
    design: row,
    pictures: (file: TFile) => ({ pictures: [{ url: `app://vault/${file.path}`, whole: false }] }),
    icons: new Map(),
  };
  const picture = await buildCard(context, vault.app.vault.getFileByPath("jacket.jpg")!);
  const note = await buildCard(context, vault.app.vault.getFileByPath("Book.md")!);

  assert.equal(picture.isPicture, true);
  assert.equal(picture.imageSlot, "thumbnail");
  assert.equal(picture.image, "app://vault/jacket.jpg");
  assert.equal(note.isPicture, false);
  assert.equal(note.imageSlot, "none");
  assert.equal(note.image, null);

  const cover = await buildCard({ ...context, image: "cover", design: { ...defaultPicturesCard(), design: "cover" as const } }, vault.app.vault.getFileByPath("jacket.jpg")!);
  assert.equal(cover.isPicture, true);
  assert.equal(cover.imageSlot, "cover");
});

test("a picture's menu opens the notes that link to it and those that name it in a picture property", () => {
  const vault = fakeVault(
    [{ path: "Prints.md" }, { path: "Hokusai.md", fm: { cover: "[[wave.jpg]]" } }, { path: "Diary.md" }, { path: "Dusk.md", fm: { cover: "wave.jpg" } }, { path: "Draft.md", fm: { status: "wave.jpg" } }],
    { attachments: ["wave.jpg"], links: { "Prints.md": { "wave.jpg": 2 }, "Hokusai.md": { "wave.jpg": 1, "Prints.md": 1 }, "Diary.md": { "Prints.md": 1 } } }
  );
  const users = pictureUsers(vault.app, vault.app.vault.getFileByPath("wave.jpg")!, "cover, image");

  assert.deepEqual(users.map((note) => note.path), ["Dusk.md", "Hokusai.md", "Prints.md"]);
});

test("a picture's notes come in full, those that use it first, newest changed first within each", () => {
  const using = Array.from({ length: 4 }, (_, i) => ({ path: `Trips/Day ${i}.md`, mtime: 100 + ((i * 3) % 4), embeds: ["sea.jpg"] }));
  const linking = Array.from({ length: 4 }, (_, i) => ({ path: `Credits/Note ${i}.md`, mtime: 900 + i }));
  const links = Object.fromEntries([...using, ...linking].map((note) => [note.path, { "sea.jpg": 1 }]));
  const vault = fakeVault([...linking, ...using, { path: "Old.md", mtime: 50, fm: { cover: "sea.jpg" } }], { attachments: ["sea.jpg"], links });
  const users = pictureUsers(vault.app, vault.app.vault.getFileByPath("sea.jpg")!, "cover, image");

  assert.deepEqual(users.map((note) => note.path), [
    "Trips/Day 1.md", "Trips/Day 2.md", "Trips/Day 3.md", "Trips/Day 0.md", "Old.md",
    "Credits/Note 3.md", "Credits/Note 2.md", "Credits/Note 1.md", "Credits/Note 0.md",
  ]);
  assert.equal(MENU_NOTES, 5);
});

test("a picture named only as a plain path in a property still counts as used", async () => {
  const vault = fakeVault(
    [
      { path: "Gallery/Index.md" },
      { path: "Places/Dusk.md", fm: { cover: "Gallery/vestrahorn.jpg" } },
      { path: "Trip.md", fm: { image: "Attachments/beach.jpg" } },
      { path: "Notes/Beach day.md", fm: { cover: "Attachments/beach.jpg" } },
      { path: "Notes/Mention.md" },
    ],
    { attachments: ["Gallery/vestrahorn.jpg", "Attachments/beach.jpg"], links: { "Notes/Mention.md": { "Attachments/beach.jpg": 1 } } }
  );
  const folder = await composePage(vault.app, defaultSettings(), { pictures: true, scope: scope({ kind: "folder", folder: "Gallery" }) });
  const note = await composePage(vault.app, defaultSettings(), { pictures: true, note: "Trip.md" });

  assert.deepEqual(shown(folder.sections[0]), [["Gallery/vestrahorn.jpg", "Dusk", "vestrahorn.jpg"]]);
  assert.deepEqual(shown(note.sections[0]), [["Attachments/beach.jpg", "Beach day", "Also in Beach day · beach.jpg"]]);
});

test("a Pictures tab keeps its page and switch through a restart", () => {
  const settings = { ...defaultSettings(), pages: [{ id: "reading", name: "Reading", scope: blankScope(), sections: null, cssClass: "" }] };
  const refs = [
    { pictures: true as const }, { page: "reading", pictures: true as const },
    { folder: "Trips", pictures: true as const }, { note: "Trip.md", pictures: true as const },
  ];
  for (const ref of refs) {
    const restored = refFromState(JSON.parse(JSON.stringify(stateFromRef(ref))));
    assert.deepEqual(restored, ref);
    const notes = { ...ref, pictures: undefined };
    assert.equal(sameRef(restored, notes), false);
    const resolved = resolvePage(settings, restored);
    const plain = resolvePage(settings, notes);
    assert.ok(resolved && plain);
    assert.notEqual(resolved.key, plain.key);
    assert.equal(resolved.title, `Pictures: ${plain.title}`);
    assert.equal(resolved.pictures, true);
    assert.equal(plain.pictures, undefined);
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

const sharedVault = () => fakeVault(
  [
    { path: "Trips/Kyoto.md", tags: ["japan"], fm: { cover: "temple.jpg" }, embeds: ["garden.jpg"], mtime: 300 },
    { path: "Trips/Nara.md", tags: ["japan"], embeds: ["garden.jpg", "deer.jpg"], mtime: 500 },
    { path: "Credits.md", mtime: 900 },
    { path: "Index.md", fm: { image: "[[deer.jpg]]" }, embeds: ["temple.jpg"], mtime: 100 },
    { path: "Album.md", fm: { cover: "Trips/map.png" }, mtime: 700 },
  ],
  {
    attachments: ["temple.jpg", "garden.jpg", "deer.jpg", "Trips/map.png", "Trips/loose.jpg", "Trips/quoted.jpg"],
    links: {
      "Trips/Kyoto.md": { "temple.jpg": 1, "garden.jpg": 1, "Trips/Nara.md": 1 },
      "Trips/Nara.md": { "garden.jpg": 1, "deer.jpg": 1 },
      "Credits.md": { "garden.jpg": 1, "temple.jpg": 1, "Trips/quoted.jpg": 1 },
      "Index.md": { "deer.jpg": 1, "temple.jpg": 1 },
    },
  }
);

test("every kind of Pictures page hands each card the notes its menu offers, so opening the menu walks nothing", async () => {
  const vault = sharedVault();
  const settings = { ...defaultSettings(), dedupe: false };
  const pages = {
    home: await composePage(vault.app, settings, { pictures: true }),
    folder: await composePage(vault.app, settings, { pictures: true, scope: scope({ kind: "folder", folder: "Trips" }) }),
    tag: await composePage(vault.app, settings, { pictures: true, scope: scope({ kind: "tag", tag: "japan" }) }),
    note: await composePage(vault.app, settings, { pictures: true, note: "Trips/Kyoto.md" }),
  };
  const walked: string[] = [];
  const idle = {
    ...vault.app,
    vault: { ...vault.app.vault, getMarkdownFiles: () => { walked.push("notes"); return []; }, getFiles: () => { walked.push("files"); return []; } },
    metadataCache: { ...vault.app.metadataCache, get resolvedLinks() { walked.push("links"); return {}; } },
  } as unknown as typeof vault.app;
  const expected: Record<string, string[]> = {
    "temple.jpg": ["Trips/Kyoto.md", "Index.md", "Credits.md"],
    "garden.jpg": ["Trips/Nara.md", "Trips/Kyoto.md", "Credits.md"],
    "deer.jpg": ["Trips/Nara.md", "Index.md"],
    "Trips/map.png": ["Album.md"],
    "Trips/quoted.jpg": ["Credits.md"],
    "Trips/loose.jpg": [],
  };
  const shownOn: Record<string, string[]> = {
    home: Object.keys(expected),
    folder: Object.keys(expected),
    tag: ["temple.jpg", "garden.jpg", "deer.jpg"],
    note: ["temple.jpg", "garden.jpg", "deer.jpg"],
  };
  for (const [kind, page] of Object.entries(pages)) {
    const cards = page.sections.flatMap((section) => section.cards);
    assert.deepEqual(cards.map((card) => card.file.path).sort(), [...shownOn[kind]].sort(), kind);
    for (const { file, users } of cards) {
      assert.ok(users, `${kind}: ${file.path}`);
      assert.deepEqual(pictureUsers(idle, file, settings.imageProperties, users).map((note) => note.path), expected[file.path], `${kind}: ${file.path}`);
      assert.deepEqual(pictureUsers(vault.app, file, settings.imageProperties).map((note) => note.path), expected[file.path], file.path);
    }
  }
  assert.deepEqual(walked, []);
  const notes = await composePage(vault.app, settings, {});
  assert.ok(notes.sections.flatMap((section) => section.cards).every((card) => card.users === undefined));
});

test("a menu opened after a note was deleted does not offer it", async () => {
  const vault = sharedVault();
  const page = await composePage(vault.app, defaultSettings(), { pictures: true });
  const garden = page.sections[0].cards.find((card) => card.file.path === "garden.jpg");
  assert.ok(garden);
  const find = vault.app.vault.getAbstractFileByPath.bind(vault.app.vault);
  vault.app.vault.getAbstractFileByPath = (path) => (path === "Trips/Nara.md" ? null : find(path));
  assert.deepEqual(pictureUsers(vault.app, garden.file, "cover, image", garden.users).map((note) => note.path), ["Trips/Kyoto.md", "Credits.md"]);
});

test("a whole-vault Pictures page lists the vault's notes once, and reads a note's picture properties once however many pictures it shares", async () => {
  const count = 40;
  const names = Array.from({ length: count }, (_, i) => `p${i}.jpg`);
  const vault = fakeVault(
    [{ path: "A.md", fm: { cover: "p0.jpg" }, embeds: names, mtime: 1 }, { path: "B.md", fm: { cover: "p1.jpg" }, embeds: names, mtime: 2 }],
    { attachments: [...names, "loose.jpg"], links: { "A.md": { "loose.jpg": 1 } } }
  );
  let lists = 0;
  let lookups = 0;
  const getMarkdownFiles = vault.app.vault.getMarkdownFiles.bind(vault.app.vault);
  const getFirstLinkpathDest = vault.app.metadataCache.getFirstLinkpathDest.bind(vault.app.metadataCache);
  vault.app.vault.getMarkdownFiles = () => { lists++; return getMarkdownFiles(); };
  vault.app.metadataCache.getFirstLinkpathDest = (link, from) => { lookups++; return getFirstLinkpathDest(link, from); };
  const page = await composePage(vault.app, defaultSettings(), { pictures: true });

  const cards = Object.fromEntries(shown(page.sections[0]).map(([path, title, reason]) => [path, [title, reason]]));
  assert.deepEqual(cards["p0.jpg"], ["A", "p0.jpg · 2 notes"]);
  assert.deepEqual(cards["p1.jpg"], ["B", "p1.jpg · 2 notes"]);
  assert.deepEqual(cards["p2.jpg"], ["B", "p2.jpg · 2 notes"]);
  assert.deepEqual(cards["loose.jpg"], ["loose", "Linked from A"]);
  assert.equal(lists, 1);
  const once = 2 * (count + 1);
  assert.ok(lookups <= once + 2, `${lookups} link lookups for ${once} links`);
});

test("a picture card's menu offers every note its page found using it, even before Obsidian lists the link", async () => {
  const vault = fakeVault(
    [
      { path: "Trips/Kyoto.md", embeds: ["temple.jpg"], mtime: 200 },
      { path: "Trips/Nara.md", embeds: ["temple.jpg", "deer.jpg"], mtime: 300 },
      { path: "Index.md", mtime: 100 },
    ],
    { attachments: ["temple.jpg", "deer.jpg"], links: { "Index.md": { "Trips/Nara.md": 1 } } }
  );
  const menus = async (options: Parameters<typeof composePage>[2]) => {
    const page = await composePage(vault.app, defaultSettings(), { pictures: true, ...options });
    return Object.fromEntries(page.sections.flatMap((section) => section.cards).map((card) =>
      [card.file.path, pictureUsers(vault.app, card.file, "cover, image", card.users).map((note) => note.path)]));
  };
  const all = { "temple.jpg": ["Trips/Nara.md", "Trips/Kyoto.md"], "deer.jpg": ["Trips/Nara.md"] };
  assert.deepEqual(await menus({}), all);
  assert.deepEqual(await menus({ scope: scope({ kind: "folder", folder: "Trips" }) }), all);
  assert.deepEqual(await menus({ note: "Trips/Kyoto.md" }), { "temple.jpg": ["Trips/Kyoto.md"] });
  assert.deepEqual(await menus({ note: "Index.md" }), { "temple.jpg": ["Trips/Nara.md"], "deer.jpg": ["Trips/Nara.md"] });
});
