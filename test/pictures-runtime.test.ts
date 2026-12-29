import assert from "node:assert/strict";
import type { App, CachedMetadata, TFile } from "obsidian";
import { test } from "vitest";
import { buildCard, type CardContext } from "../src/compose/card";
import { cardPictureSelection, pictureCandidates, pictureStandIn } from "../src/compose/images";
import { defaultSettings } from "../src/settings/schema";

type PictureNote = { path: string; frontmatter?: CachedMetadata["frontmatter"]; embeds?: string[] };
const pos = { start: { line: 0, col: 0, offset: 0 }, end: { line: 0, col: 0, offset: 0 } };

function linkOf(original: string): string {
  const markdown = /^!\[[^\]]*\]\(([^)]*)\)$/.exec(original);
  return markdown ? markdown[1] : original.replace(/^!\[\[|\]\]$/g, "").split("|")[0];
}

function vault(notes: PictureNote[], pictures: string[]) {
  const files = new Map([...notes.map((note) => note.path), ...pictures].map((path) => [path, {
    path, extension: path.slice(path.lastIndexOf(".") + 1), basename: path.slice(0, path.lastIndexOf(".")),
    stat: { ctime: 0, mtime: 0, size: 1 },
  }]));
  const cache = new Map(notes.map((note) => [note.path, {
    frontmatter: note.frontmatter,
    embeds: (note.embeds ?? []).map((original) => ({ original, link: linkOf(original), position: pos })),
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

test("web pictures are opt-in, follow all vault pictures, and count as pictures in the card model", async () => {
  const path = "Reading.md";
  const remote = "Remote.md";
  const url = "https://example.org/cover?size=large";
  const v = vault([
    { path, frontmatter: { position: pos, cover: [url, "local.jpg"] }, embeds: ["![[other.jpg]]"] },
    { path: remote, frontmatter: { position: pos, cover: url } },
  ], ["local.jpg", "other.jpg"]);
  const off = cardPictureSelection(v.app, v.file(path), v.meta(path), "cover", { includeEmbeds: true, webImages: false });
  assert.deepEqual(off.pictures.map(({ url }) => url), ["app://vault/local.jpg", "app://vault/other.jpg"]);
  assert.equal(off.readWebEmbeds, undefined);

  const on = cardPictureSelection(v.app, v.file(path), v.meta(path), "cover", { includeEmbeds: true, webImages: true });
  assert.deepEqual(on.pictures.map(({ url }) => url), ["app://vault/local.jpg", "app://vault/other.jpg", url]);
  assert.deepEqual(on.pictures[2], { url, web: true, whole: false, y: undefined });
  const card = await buildCard({
    settings: defaultSettings(), cacheOf: () => v.meta(remote), now: new Date(), metaKey: "date",
    image: "cover", icons: new Map(), fields: [],
    pictures: (file, cache) => cardPictureSelection(v.app, file, cache, "cover", { includeEmbeds: true, webImages: true }),
  }, v.file(remote));
  assert.equal(card.imageMode, "cover");
  assert.equal(card.image, url);
});
test("web fallbacks skip unsafe addresses and read note images only after the properties", async () => {
  const path = "Reading.md";
  const v = vault([{
    path,
    frontmatter: {
      position: pos,
      cover: ["http://example.org/clear.jpg", "//example.org/relative.jpg", "https://user:secret@example.org/auth.jpg",
        "https://i.ytimg.com/vi/example/0.jpg", "![](<https://example.org/property.svg>)"],
      banner_y: 26,
    },
  }], []);
  const body = [
    '[plain link](https://example.org/link.jpg)',
    '%% ![](https://example.org/comment.jpg) %%',
    '`![](https://example.org/example.jpg)`',
    '![](https://example.org/small.jpg "title")',
    '![cover|100](https://example.org/cover.jpg)',
    '![sized|120](https://example.org/tiny.jpg)',
    '![](https://example.org/property.svg)',
  ].join("\n");
  const cache = v.meta(path);
  assert.ok(cache);
  cache.sections = [{ type: "paragraph", position: {
    start: pos.start,
    end: { line: 6, col: 0, offset: body.length },
  } }];
  let reads = 0;
  v.app.vault.cachedRead = async () => { reads++; return body; };
  const result = cardPictureSelection(v.app, v.file(path), cache, "cover", { includeEmbeds: true, webImages: true });
  assert.deepEqual(result.pictures, [{ url: "https://example.org/property.svg", web: true, whole: true, y: 26 }]);
  assert.equal(reads, 0, "a valid property picture does not require opening the note");
  assert.ok(result.readWebEmbeds);
  assert.deepEqual(await result.readWebEmbeds(), [
    { url: "https://example.org/cover.jpg", web: true, whole: true, y: 26 },
    { url: "https://example.org/small.jpg", web: true, whole: false, y: 26 },
  ]);
  assert.equal(reads, 1);

  const propertiesOnly = cardPictureSelection(v.app, v.file(path), cache, "cover", { includeEmbeds: false, webImages: true });
  assert.deepEqual(propertiesOnly.pictures, result.pictures);
  assert.equal(propertiesOnly.readWebEmbeds, undefined);
  assert.equal(reads, 1);
});
