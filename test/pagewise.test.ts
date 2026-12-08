/**
 * Pagewise, the optional companion plugin: what Home Cards accepts from it and
 * the toolbar button it offers.
 */

import assert from "node:assert/strict";
import type { App, TAbstractFile } from "obsidian";
import { test } from "vitest";
import { asPagewiseApi, notePageButton, PAGEWISE_CONTRACT } from "../src/compose/pagewise";

const api = { version: PAGEWISE_CONTRACT, registerToolbarItem: () => () => undefined };

function file(path: string): TAbstractFile {
  return { path, extension: path.split(".").pop() } as unknown as TAbstractFile;
}

function appWith(...files: TAbstractFile[]): App {
  const byPath = new Map(files.map((entry) => [entry.path, entry]));
  return { vault: { getAbstractFileByPath: (path: string) => byPath.get(path) ?? null } } as App;
}

test("accepts Pagewise's API only at the known contract version", () => {
  assert.equal(asPagewiseApi(api), api);
  assert.equal(asPagewiseApi({ ...api, version: 2 }), null);
  assert.equal(asPagewiseApi({ version: PAGEWISE_CONTRACT }), null);
  assert.equal(asPagewiseApi(null), null);
  assert.equal(asPagewiseApi("pagewise"), null);
});

test("the toolbar button opens the note's page and shows only for vault Markdown notes", () => {
  const opened: string[] = [];
  const note = { file: file("Notes/Pricing.md") };
  const canvas = { file: file("Board.canvas") };
  const button = notePageButton(appWith(note.file, canvas.file), (path) => opened.push(path));
  assert.equal(button.isVisible(note), true);
  assert.equal(button.isVisible(canvas), false);
  assert.equal(button.isVisible({ file: null }), false);
  button.onClick(note);
  button.onClick(canvas);
  button.onClick({ file: null });
  assert.deepEqual(opened, ["Notes/Pricing.md"]);
  assert.equal(button.readingView, true);
});

test("the toolbar hides and ignores its button for Markdown files outside the vault", () => {
  const opened: string[] = [];
  const note = file("Notes/Pricing.md");
  const button = notePageButton(appWith(note), (path) => opened.push(path));
  const outside = file("/outside/Pricing.md");
  const samePathAsNote = file(note.path);

  for (const external of [outside, samePathAsNote]) {
    assert.equal(button.isVisible({ file: external }), false);
    button.onClick({ file: external });
  }
  assert.deepEqual(opened, []);
});
