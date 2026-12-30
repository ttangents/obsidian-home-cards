import assert from "node:assert/strict";
import { test } from "vitest";
import { foldKey, foldPage, pageKeyExists, pruneFolds } from "../src/compose/folds";
import { resolvePage, withPictures, type PageRef } from "../src/settings/pages";
import { blankScope, defaultSettings } from "../src/settings/schema";

test("a fold key names its section and, off the home page, its page", () => {
  assert.equal(foldKey("recent", { isHome: true, key: "home" }), "recent");
  assert.equal(foldKey("recent", { isHome: false, key: "note:A/B.md" }), "recent@note:A/B.md");
  assert.equal(foldPage("recent"), "home");
  assert.equal(foldPage("links-in@note:A@B.md"), "note:A@B.md");
  assert.equal(foldPage("note-rel-mail@work@page:page-a"), "page:page-a");
});

test("pruning drops keys of pages that are gone and keeps the newest", () => {
  const keys = ["recent", "links-in@note:Gone.md", "links-in@note:Here.md", "s1@page:page-a", "s1@folder:Old"];
  const exists = (page: string) => page === "note:Here.md" || page === "page:page-a";
  assert.deepEqual(pruneFolds(keys, exists), ["recent", "links-in@note:Here.md", "s1@page:page-a"]);
  const many = Array.from({ length: 8 }, (_, i) => `s@note:${i}.md`);
  assert.deepEqual(pruneFolds(many, () => true, 3), ["s@note:5.md", "s@note:6.md", "s@note:7.md"]);
});

test("a fold on a page's Pictures belongs to that page, and stays while the page does", () => {
  const settings = { ...defaultSettings(), pages: [{ id: "reading", name: "Reading", scope: blankScope(), sections: null, cssClass: "" }] };
  const live = new Set(["note:Trips/Kyoto.md", "folder:Trips", "page:reading"]);
  const refs: [PageRef, string, string][] = [
    [{ note: "Trips/Kyoto.md" }, "pictures-note@note:Trips/Kyoto.md:pictures", "note:Trips/Kyoto.md"],
    [{ folder: "Trips" }, "pictures@folder:Trips:pictures", "folder:Trips"],
    [{ page: "reading" }, "pictures@page:reading:pictures", "page:reading"],
  ];
  for (const [ref, stored, owner] of refs) {
    const page = resolvePage(settings, withPictures(ref, true));
    assert.ok(page);
    const key = foldKey(ref.note ? "pictures-note" : "pictures", page);
    assert.equal(key, stored);
    assert.equal(foldPage(key), owner, key);
    assert.deepEqual(pruneFolds([key], (p) => live.has(p)), [key], key);
    assert.deepEqual(pruneFolds([key], () => false), [], key);
  }
});

test("a page key is looked up as the kind of page it names, by the whole of its reference", () => {
  const asked: string[] = [];
  const lookups = (found: boolean) => ({
    page: (id: string) => { asked.push(`page ${id}`); return found; },
    folder: (path: string) => { asked.push(`folder ${path}`); return found; },
    note: (path: string) => { asked.push(`note ${path}`); return found; },
  });
  const keys = ["page:reading", "folder:Trips/2026", "note:Trips/Q: Kyoto.md"];
  assert.deepEqual(keys.map((key) => pageKeyExists(key, lookups(true))), [true, true, true]);
  assert.deepEqual(keys.map((key) => pageKeyExists(key, lookups(false))), [false, false, false]);
  const once = ["page reading", "folder Trips/2026", "note Trips/Q: Kyoto.md"];
  assert.deepEqual(asked, [...once, ...once]);
  assert.equal(pageKeyExists("home", lookups(false)), true);
  assert.equal(asked.length, 6);
});

test("folds on the Pictures of a note, a folder and a named page last as long as the page does", () => {
  const settings = { ...defaultSettings(), pages: [{ id: "reading", name: "Reading", scope: blankScope(), sections: null, cssClass: "" }] };
  const refs: PageRef[] = [{ note: "Trips/Kyoto.md" }, { folder: "Trips" }, { page: "reading" }];
  const vault = (notes: string[], folders: string[], pages: string[]) => (key: string) =>
    pageKeyExists(key, { note: (path) => notes.includes(path), folder: (path) => folders.includes(path), page: (id) => pages.includes(id) });
  const keys = refs.map((ref) => {
    const page = resolvePage(settings, withPictures(ref, true));
    assert.ok(page);
    return foldKey(ref.note ? "pictures-note" : "pictures", page);
  });
  assert.deepEqual(pruneFolds(keys, vault(["Trips/Kyoto.md"], ["Trips"], ["reading"])), keys);
  assert.deepEqual(pruneFolds(keys, vault([], ["Trips"], ["reading"])), [keys[1], keys[2]]);
  assert.deepEqual(pruneFolds(keys, vault(["Trips/Kyoto.md"], [], ["reading"])), [keys[0], keys[2]]);
  assert.deepEqual(pruneFolds(keys, vault(["Trips/Kyoto.md"], ["Trips"], [])), [keys[0], keys[1]]);
});
