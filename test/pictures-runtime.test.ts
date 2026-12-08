import assert from "node:assert/strict";
import type { App, CachedMetadata, TFile } from "obsidian";
import { test } from "vitest";
import { buildCard, type CardContext } from "../src/compose/card";
import { pictureCandidates, pictureStandIn } from "../src/compose/images";
import { defaultSettings } from "../src/settings/schema";

type PictureNote = { path: string; frontmatter?: CachedMetadata["frontmatter"]; embeds?: string[] };
const pos = { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 0, offset: 0 } };

function vault(notes: PictureNote[], pictures: string[]) {
  const files = new Map([...notes.map((note) => note.path), ...pictures].map((path) => [path, {
    path, extension: path.slice(path.lastIndexOf(".") + 1), basename: path.slice(0, path.lastIndexOf(".")),
    stat: { ctime: 0, mtime: 0, size: 1 },
  }]));
  const cache = new Map(notes.map((note) => [note.path, {
    frontmatter: note.frontmatter,
    embeds: (note.embeds ?? []).map((original) => ({ original, link: original.replace(/^.*?\[\[|\]\]$/g, ""), position: pos })),
  }]));
  const resolved: string[] = [];
  const loaded: string[] = [];
  const app = {
    metadataCache: {
      getFileCache: (file: TFile) => cache.get(file.path) ?? null,
      getFirstLinkpathDest: (link: string) => {
        resolved.push(link);
        return files.get(link) ?? files.get(link + ".md") ?? null;
      },
    },
    vault: {
      getAbstractFileByPath: (path: string) => files.get(path) ?? null,
      getFileByPath: (path: string) => files.get(path) ?? null,
      getResourcePath: (file: TFile) => { loaded.push(file.path); return `app://vault/${file.path}`; },
    },
  } as unknown as App;
  const file = (path: string) => {
    const found = app.vault.getFileByPath(path);
    assert.ok(found, path);
    return found;
  };
  const meta = (path: string) => app.metadataCache.getFileCache(file(path));
  const candidates = (path: string, properties = "cover, image, banner", embeds = true) =>
    pictureCandidates(app, file(path), meta(path), properties, embeds);
  return { app, file, meta, candidates, resolved, loaded };
}

test("picture properties follow reader order and keep all valid fallbacks", () => {
  const v = vault([{ path: "Reading.md", frontmatter: { position: pos, cover: ["missing.jpg", "first.jpg"], image: "second.jpg" },
    embeds: ["![[ordinary.jpg]]"] }], ["first.jpg", "second.jpg", "ordinary.jpg"]);
  assert.deepEqual(v.candidates("Reading.md", "image, cover").map((img) => img.url), [
    "app://vault/second.jpg", "app://vault/first.jpg", "app://vault/ordinary.jpg",
  ]);
});

test("a property can follow a linked note once and skips missing, duplicate and looping links", () => {
  const v = vault([
    { path: "Reading.md", frontmatter: { position: pos, cover: ["[[Reading]]", "[[Broken]]", "[[Reference]]"], image: "own.jpg" } },
    { path: "Broken.md", frontmatter: { position: pos, cover: "[[Next]]", image: "[[Reading]]" } },
    { path: "Next.md", frontmatter: { position: pos, cover: "two-levels.jpg" } },
    { path: "Reference.md", frontmatter: { position: pos, cover: "reference.jpg", image: "reference.jpg" } },
  ], ["own.jpg", "reference.jpg", "two-levels.jpg"]);
  assert.deepEqual(v.candidates("Reading.md").map((img) => img.url), ["app://vault/reference.jpg", "app://vault/own.jpg"]);
  assert.equal(v.resolved.includes("Next"), false);
});

test("a cover-marked embed wins at any width, but ordinary small pictures are skipped", () => {
  const v = vault([{ path: "Sketch.md", embeds: ["![[small.png|120]]", "![[regular.png|121]]", "![[banner.png|cover|35]]"] }],
    ["small.png", "regular.png", "banner.png"]);
  assert.deepEqual(v.candidates("Sketch.md"), [
    { url: "app://vault/banner.png", cacheKey: "0:banner.png", whole: true, y: undefined },
    { url: "app://vault/regular.png", cacheKey: "0:regular.png", whole: false, y: undefined },
  ]);
  assert.deepEqual(v.candidates("Sketch.md", "cover", false), []);
});

test("Markdown alt text can mark a cover, SVGs fit whole, and both crop property spellings work", () => {
  const v = vault([
    { path: "One.md", frontmatter: { position: pos, banner_y: 26 }, embeds: ["![[one.jpg]]", "![[diagram.svg]]"] },
    { path: "Two.md", frontmatter: { position: pos, "banner-y": "80%" }, embeds: ["![[other.jpg]]", "![cover|100](poster.jpg)"] },
  ], ["one.jpg", "diagram.svg", "other.jpg", "poster.jpg"]);
  assert.deepEqual(v.candidates("One.md"), [
    { url: "app://vault/one.jpg", cacheKey: "0:one.jpg", whole: false, y: 26 }, { url: "app://vault/diagram.svg", cacheKey: "0:diagram.svg", whole: true, y: 26 },
  ]);
  assert.deepEqual(v.candidates("Two.md")[0], { url: "app://vault/poster.jpg", cacheKey: "0:poster.jpg", whole: true, y: 80 });
});

test("a vault image on its own can be a Bases card, but remote or outside files cannot", () => {
  const v = vault([{ path: "Reading.md", frontmatter: { position: pos, cover: "https://example.org/book.jpg", image: "//example.org/p.png" },
    embeds: ["![[https://example.org/also.png]]"] }], ["local.svg"]);
  assert.deepEqual(v.candidates("local.svg"), [{ url: "app://vault/local.svg", cacheKey: "0:local.svg", whole: true, y: undefined }]);
  assert.deepEqual(v.candidates("Reading.md"), []);
  assert.deepEqual(pictureCandidates(v.app, { ...v.file("local.svg") }, null, "cover"), []);
  assert.deepEqual(v.loaded, ["local.svg"]);
  assert.equal(v.resolved.length, 0);
});

test("stand-ins take icon, banner icon and safe color metadata without exposing a resource URL", () => {
  assert.deepEqual(pictureStandIn({ frontmatter: { position: pos, icon: "book-open", color: "#3d80e0", banner_icon: "book" } }),
    { icon: "book-open", color: "#3d80e0" });
  assert.deepEqual(pictureStandIn({ frontmatter: { position: pos, banner_icon: "📚" } }), { icon: "📚", color: "" });
  assert.deepEqual(pictureStandIn({ frontmatter: { position: pos, color: "url(https://example.org/p.png)" } }), { icon: "", color: "" });
});

test("No picture never calls the resolver or presents a stand-in", async () => {
  const v = vault([{ path: "Reading.md", frontmatter: { position: pos, icon: "book", color: "#3d80e0" } }], []);
  const context: CardContext = {
    settings: defaultSettings(), cacheOf: () => v.meta("Reading.md"), now: new Date(), metaKey: "date",
    fields: [], image: "none", icons: new Map(),
    pictures: () => { throw new Error("No picture attempted to resolve a file"); },
  };
  const card = await buildCard(context, v.file("Reading.md"));
  assert.deepEqual(card.pictures, []);
  assert.equal(card.standIn, undefined);
  assert.equal(card.imageSlot, "none");
});
