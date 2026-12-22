import assert from "node:assert/strict";
import { test } from "node:test";
import { countTags, MAX_TAG, readTags, SUGGESTED, tagsOf } from "../src/tags.ts";

test("one tag written in different ways stays one tag", () => {
  assert.deepEqual(readTags("Jeux, #cv ,  appli-mobile,, jeu; Etude", []), { tags: ["jeu", "CV", "appli mobile", "études"] });
  assert.deepEqual(readTags(["Applis mobiles", "jeu, ia"], []), { tags: ["appli mobile", "jeu", "IA"] });
  assert.deepEqual(readTags("Quiz de  Noël", []), { tags: ["quiz de noël"] });
  assert.deepEqual(readTags("QUIZ DE NOEL", ["quiz de noël"]), { tags: ["quiz de noël"] });
  for (const nothing of ["", " , # ,", undefined, null, []]) assert.deepEqual(readTags(nothing, []), { tags: [] });
});

test("too many tags, or too long ones, are explained and kept to be corrected", () => {
  const many = readTags("a, b, c, d, e, f", []);
  assert.deepEqual(many.tags, ["a", "b", "c", "d", "e", "f"]);
  assert.match(many.error ?? "", /Cinq tags au plus/);
  assert.match(readTags("x".repeat(MAX_TAG + 1), []).error ?? "", /trop long/);
  assert.ok(readTags(Array.from({ length: 1_000_000 }, (_, i) => i).join(","), []).tags.length < 1000, "millions of tags are cut before they are read");
  for (const tag of SUGGESTED) assert.deepEqual(readTags(tag, []), { tags: [tag] });
});

test("the address gives a tag by itself, once", () => {
  assert.deepEqual(tagsOf({ url: "https://zoe.itch.io/a", tags: ["quiz"] }), ["quiz", "jeu"]);
  assert.deepEqual(tagsOf({ url: "https://zoe.itch.io/a", tags: ["jeu"] }), ["jeu"]);
  assert.deepEqual(tagsOf({ url: "https://github.com/zoe/a", tags: [] }), ["dépôt de code"]);
  assert.deepEqual(tagsOf({ url: "https://a.fr", tags: [] }), []);
  assert.deepEqual(countTags([["quiz", "jeu"], ["jeu"], ["art"]]), [["jeu", 2], ["art", 1], ["quiz", 1]]);
});
