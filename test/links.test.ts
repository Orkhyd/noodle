import assert from "node:assert/strict";
import { test } from "node:test";
import { kindOf, parseLink } from "../src/links.ts";

const url = (input: string) => {
  const link = parseLink(input);
  return link.ok ? link.url : null;
};

test("the same project pasted in different ways gives the same link", () => {
  for (const input of ["mon-projet.vercel.app", " https://Mon-Projet.vercel.app/ ", "https://mon-projet.vercel.app/?utm_source=teams"]) {
    assert.equal(url(input), "https://mon-projet.vercel.app");
  }
});

test("paths, queries and hash routes are kept", () => {
  assert.equal(url("https://a.fr/jeu/?niveau=2#/score"), "https://a.fr/jeu/?niveau=2#/score");
});

test("addresses other people cannot open are refused", () => {
  for (const input of ["localhost:3000", "http://localhost:5173", "http://127.0.0.1:8080", "192.168.1.20", "http://[::1]/", "http://tower.local", "http://2130706433/", "file:///C:/index.html"]) {
    const link = parseLink(input);
    assert.equal(link.ok, false, input);
    if (!link.ok) assert.match(link.error, /que sur ton ordinateur/, input);
  }
});

test("anything that is not a web link is refused", () => {
  for (const input of ["", "bonjour", "mon projet", "javascript:alert(1)", "JavaScript:alert(1)", "javascript://a.fr/%0aalert(1)", "data:text/html,x", "ftp://a.fr", "https://moi:secret@a.fr"]) {
    assert.equal(parseLink(input).ok, false, input);
  }
});

test("kinds", () => {
  assert.equal(kindOf("https://claude.ai/public/artifacts/abc"), "artifact");
  assert.equal(kindOf("https://claude.ai/artifact/abc"), "artifact");
  assert.equal(kindOf("https://abc.claude.site"), "artifact");
  assert.equal(kindOf("https://github.com/a/b"), "code");
  assert.equal(kindOf("https://a.github.io/b"), "site");
  assert.equal(kindOf("https://notclaude.site"), "site");
});
