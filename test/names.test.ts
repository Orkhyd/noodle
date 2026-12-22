import assert from "node:assert/strict";
import { test } from "node:test";
import { displayNames } from "../src/names.ts";

const shown = (...fullNames: string[]) =>
  [...displayNames(fullNames.map((fullName, id) => ({ id, name: fullName.split(" ")[0] ?? "", familyName: fullName.split(" ").slice(1).join(" ") }))).values()];

test("a first name stays alone as long as nobody else has it", () => {
  assert.deepEqual(shown("Zoé Martin", "Tom Martin"), ["Zoé", "Tom"]);
});

test("people with the same first name all get the start of their family name", () => {
  assert.deepEqual(shown("Zoé Martin", "Tom Petit", "zoe durand"), ["Zoé M.", "Tom", "zoe D."]);
  assert.deepEqual(shown("Zoé DUPONT", "Zoé Durand", "Zoé Martin"), ["Zoé Dup.", "Zoé Dur.", "Zoé M."]);
  assert.deepEqual(shown("Zoé Élie", "Zoé Emery"), ["Zoé Él.", "Zoé Em."]);
  assert.deepEqual(shown("Zoé", "Zoé Martin"), ["Zoé", "Zoé M."]);
});

test("nobody shares a name, and a family name is never shown further than three letters", () => {
  assert.deepEqual(shown("Zoé Martin", "Zoé Martinez", "Zoé Martin"), ["Zoé Mar.", "Zoé Mar. 2", "Zoé Mar. 3"]);
  assert.deepEqual(shown("Zoé", "zoe"), ["Zoé", "zoe 2"]);
});
