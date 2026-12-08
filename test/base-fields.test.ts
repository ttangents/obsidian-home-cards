/**
 * The fields a card shows in a Bases view: the base's chosen properties,
 * in its order, under its display names.
 */

import assert from "node:assert/strict";
import { test } from "vitest";
import type { BasesPropertyId } from "obsidian";
import { baseFields, type BaseValue } from "../src/compose/base-fields";

/** A stand-in for a Bases value: its text, whether it is truthy, and what it draws. */
const value = (text: string, truthy = text !== ""): BaseValue & { drawn: string } => ({
  toString: () => text,
  isTruthy: () => truthy,
  drawn: `<${text}>`,
});

/** One note's values in a base whose Properties menu lists `order`. */
function fieldsOf(order: BasesPropertyId[], values: Record<string, ReturnType<typeof value> | null>, names: Record<string, string> = {}) {
  const drawn: string[] = [];
  const fields = baseFields(
    order,
    (id) => names[id] ?? id.slice(id.indexOf(".") + 1),
    (id) => values[id] ?? null,
    (v, el) => {
      drawn.push(v.drawn);
      (el as unknown as { text: string }).text = v.drawn;
    }
  );
  return { fields, drawn };
}

test("fields follow the base's order and display names, formulas included", () => {
  const { fields } = fieldsOf(
    ["note.author", "formula.pages_left", "note.status", "file.mtime"],
    {
      "note.author": value("Mary Shelley"),
      "formula.pages_left": value("112"),
      "note.status": value("Reading"),
      "file.mtime": value("2026-12-08"),
    },
    { "formula.pages_left": "Pages left", "file.mtime": "Modified" }
  );
  assert.deepEqual(
    fields.map((f) => [f.name, f.text]),
    [
      ["author", "Mary Shelley"],
      ["Pages left", "112"],
      ["status", "Reading"],
      ["Modified", "2026-12-08"],
    ]
  );
});

test("the file name is left out, because it is the card's title", () => {
  const { fields } = fieldsOf(["file.name", "file.basename", "note.status"], {
    "file.name": value("Frankenstein.md"),
    "file.basename": value("Frankenstein"),
    "note.status": value("Reading"),
  });
  assert.deepEqual(fields.map((f) => f.name), ["status"]);
});

test("a property the note has no value for is left out, but false and zero show", () => {
  const { fields } = fieldsOf(["note.missing", "note.empty", "note.list", "note.none", "note.done", "note.count"], {
    "note.missing": null,
    "note.empty": value(""),
    "note.list": value("", false),
    "note.none": value("null", false),
    "note.done": value("false", false),
    "note.count": value("0", false),
  });
  assert.deepEqual(fields.map((f) => f.name), ["done", "count"]);
});

test("each field draws its own value through Obsidian when rendered", () => {
  const { fields, drawn } = fieldsOf(["note.a", "note.b"], { "note.a": value("x"), "note.b": value("y") });
  assert.deepEqual(drawn, [], "nothing is drawn until the card renders");
  const el = { text: "" };
  fields[1].render(el as unknown as HTMLElement);
  assert.equal(el.text, "<y>");
  assert.deepEqual(drawn, ["<y>"]);
});
