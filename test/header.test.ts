import assert from "node:assert/strict";
import { test } from "vitest";
import { quickSettingsFor, resolvePage, withPictures, type PageRef } from "../src/settings/pages";
import { blankScope, defaultSettings } from "../src/settings/schema";
import { handoffPaint, handoffState, noMatchText, vaultSearchUri } from "../src/render/vault-search";

test("the hand-off opens Obsidian search in this vault with the words as typed", () => {
  assert.equal(vaultSearchUri("Plugin Playground", "lofoten fjord"), "obsidian://search?vault=Plugin%20Playground&query=lofoten%20fjord");
  assert.equal(
    vaultSearchUri("Notes & more", 'tag:#trip "red cabins"?'),
    "obsidian://search?vault=Notes%20%26%20more&query=tag%3A%23trip%20%22red%20cabins%22%3F"
  );
  assert.equal(vaultSearchUri("Vibes", "  kyoto  "), "obsidian://search?vault=Vibes&query=kyoto");
  assert.equal(vaultSearchUri("Vibes", "Red Cabins"), "obsidian://search?vault=Vibes&query=Red%20Cabins");
});

test("the hand-off line shows once there are words, and lights up when no card matches", () => {
  assert.deepEqual(handoffState("", 0, 9), { shown: false, hot: false, message: false });
  assert.deepEqual(handoffState("   ", 0, 9), { shown: false, hot: false, message: false });
  assert.deepEqual(handoffState("lofoten fjord", 0, 9), { shown: true, hot: true, message: true });
  assert.deepEqual(handoffState("lofoten fjord", 1, 9), { shown: true, hot: false, message: false });
  assert.deepEqual(handoffState("lofoten fjord", 12, 12), { shown: true, hot: false, message: false });
  assert.deepEqual(handoffState("kyoto", 0, 3), { shown: true, hot: true, message: true });
  assert.deepEqual(handoffState("kyoto", 3, 3), { shown: true, hot: false, message: false });
});

test("a page with no cards keeps its own empty line, and Enter still searches the vault", () => {
  assert.deepEqual(handoffState("kyoto", 0, 0), { shown: true, hot: true, message: false });
  assert.deepEqual(handoffState("kyoto", 0, 1), { shown: true, hot: true, message: true });
  assert.deepEqual(handoffState("", 0, 0), { shown: false, hot: false, message: false });
});

test("the empty page says what found nothing, in the words of its mode", () => {
  assert.equal(noMatchText("  dakhka ", false), "No cards on this page match “dakhka”.");
  assert.equal(noMatchText("da", true), "No pictures on this page match “da”.");
});

test("a screen reader hears once that nothing matches, and again after matches come back, in the words of each mode", () => {
  for (const pictures of [false, true]) {
    const said = `No ${pictures ? "pictures" : "cards"} on this page match. Press Enter to search the vault.`;
    let hot = false;
    const lives: (string | null)[] = [];
    const notices: (string | null)[] = [];
    for (const [query, matches] of [["k", 3], ["kyotoo", 0], ["kyotooo", 0], ["kyo", 2], ["kyotx", 0], ["", 0]] as const) {
      const paint = handoffPaint(hot, query, matches, 3, pictures);
      assert.equal(paint.shown, query.trim() !== "");
      hot = paint.hot;
      lives.push(paint.live);
      notices.push(paint.notice);
    }
    assert.deepEqual(lives, [null, said, null, "", said, ""]);
    assert.deepEqual(notices, [null, noMatchText("kyotoo", pictures), noMatchText("kyotooo", pictures), null, noMatchText("kyotx", pictures), null]);
  }
  const empty = handoffPaint(false, "kyoto", 0, 0, false);
  assert.equal(empty.live, "No cards on this page match. Press Enter to search the vault.");
  assert.equal(empty.notice, null);
  assert.equal(handoffPaint(false, "kyoto", 0, 3, true).notice, "No pictures on this page match “kyoto”.");
});

test("quick settings opens the same kind of thing in Notes and Pictures on each page, and nothing on a note's page", () => {
  const page = (id: string, scope: Partial<ReturnType<typeof blankScope>>) => ({ id, name: id, scope: { ...blankScope(), ...scope }, sections: null, cssClass: "" });
  const settings = {
    ...defaultSettings(),
    pages: [
      page("reading", {}),
      page("trips", { kind: "tag", tag: "trip" }),
      page("rated", { kind: "property", propertyKey: "rating" }),
    ],
  };
  const target = (ref: PageRef) => {
    const page = resolvePage(settings, ref);
    assert.ok(page);
    return quickSettingsFor(page);
  };
  const cases: [PageRef, string | null, string | null][] = [
    [{}, "home-sections", "pictures-look"],
    [{ page: "reading" }, "page-settings", "pictures-look"],
    [{ page: "trips" }, "page-settings", "pictures-look"],
    [{ page: "rated" }, "page-settings", "pictures-look"],
    [{ folder: "Trips" }, "page-settings", "pictures-look"],
    [{ note: "Trip.md" }, null, null],
  ];
  for (const [ref, notes, pictures] of cases) {
    assert.equal(target(withPictures(ref, false)), notes, JSON.stringify(ref));
    assert.equal(target(withPictures(ref, true)), pictures, JSON.stringify(ref));
  }
});
