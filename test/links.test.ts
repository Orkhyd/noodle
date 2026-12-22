import assert from "node:assert/strict";
import { test } from "node:test";
import { asksToSignIn, forgeOf, kindOf, parseLink } from "../src/links.ts";
import { chooseMedia, imageType, videoOf } from "../src/media.ts";

const url = (input: string) => {
  const link = parseLink(input);
  return link.ok ? link.url : null;
};

test("a picture is known by its content, not by its name", () => {
  const type = (start: string) => imageType(Buffer.from(start, "latin1"));
  assert.equal(type("\x89PNG\r\n\x1a\n..."), "image/png");
  assert.equal(type("\xff\xd8\xff\xe0..."), "image/jpeg");
  assert.equal(type("RIFF\x10\x00\x00\x00WEBPVP8 "), "image/webp");
  for (const other of ["", "<svg xmlns='http://www.w3.org/2000/svg'>", "<!doctype html>", "GIF89a", "RIFF\x10\x00\x00\x00WAVE"]) assert.equal(type(other), null, other);
});

test("the same project pasted in different ways gives the same link", () => {
  for (const input of ["mon-projet.vercel.app", " https://Mon-Projet.vercel.app/ ", "https://mon-projet.vercel.app/?utm_source=teams"]) {
    assert.equal(url(input), "https://mon-projet.vercel.app");
  }
});

test("a dot at the end of a name changes nothing", () => {
  assert.deepEqual(parseLink("https://a.fr./x"), { ok: true, url: "https://a.fr/x" });
  for (const local of ["http://localhost.", "http://tower.local./", "http://192.168.1.1./"]) assert.equal(parseLink(local).ok, false, local);
});

test("a link that is too long is refused, also once written in full", () => {
  assert.equal(parseLink(`https://a.fr/${"x".repeat(1987)}`).ok, true);
  for (const long of [`https://a.fr/${"x".repeat(1988)}`, `https://a.fr/${"é".repeat(500)}`]) {
    const link = parseLink(long);
    assert.match(link.ok ? "" : link.error, /trop longue/);
  }
});

test("a page that asks to sign in is told apart from a project", () => {
  for (const page of ["https://gitlab.com/users/sign_in", "https://a.fr/login", "https://a.fr/auth/signin?next=/x", "https://a.fr/log-in/"]) assert.equal(asksToSignIn(page), true, page);
  for (const page of ["https://github.com/zoe/jeu", "https://a.fr/blogin", "https://a.fr/designing", "https://a.fr/?next=/login"]) assert.equal(asksToSignIn(page), false, page);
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

test("the place where the code is kept is recognised", () => {
  const forges = {
    github: ["https://github.com/zoe/jeu", "https://www.github.com/zoe/jeu"],
    gitlab: ["https://gitlab.com/zoe/jeu", "https://gitlab.ecole.fr/zoe/jeu"],
    azure: ["https://dev.azure.com/zoe/jeu/_git/jeu", "https://zoe.visualstudio.com/jeu/_git/jeu"],
    gitea: ["https://gitea.com/zoe/jeu", "https://gitea.zoe.fr/zoe/jeu"],
    other: ["https://codeberg.org/zoe/jeu", "https://fauxgithub.com/zoe/jeu", "https://git.zoe.fr/gitlab/github.com"],
  };
  for (const [forge, links] of Object.entries(forges)) for (const link of links) assert.equal(forgeOf(link), forge, link);
});

test("games are recognised", () => {
  assert.equal(kindOf("https://zoe.itch.io/mon-jeu"), "game");
  for (const other of ["https://itch.io/jam/x", "https://fauxitch.io/jeu", "https://a.fr/?x=.itch.io"]) assert.equal(kindOf(other), "site", other);
});

test("only videos from YouTube and Vimeo are played", () => {
  assert.equal(videoOf("https://www.youtube.com/embed/osJkXuMBsJ0"), "youtube/osJkXuMBsJ0");
  assert.equal(videoOf("https://www.youtube-nocookie.com/embed/osJkXuMBsJ0?rel=0"), "youtube/osJkXuMBsJ0");
  assert.equal(videoOf("https://player.vimeo.com/video/76979871?h=1"), "vimeo/76979871");
  for (const other of ["", "https://pirate.fr/embed/osJkXuMBsJ0", "https://www.youtube.com.pirate.fr/embed/osJkXuMBsJ0", 'https://www.youtube.com/embed/"><script>', "https://www.youtube.com/embed/../../redirect"]) {
    assert.equal(videoOf(other), "", other);
  }
});

test("a game shows its video first, then its pictures", () => {
  const picture = (name: string) => `https://img.itch.zone/x/original/${name}.png`;
  const images = ["a", "b", "a"].map(picture);
  assert.deepEqual(chooseMedia({ images: [...images, "https://pirate.fr/x.png", "http://192.168.1.1/"], videos: [], cover: "" }), [
    { image: picture("a"), video: "" },
    { image: picture("b"), video: "" },
  ]);
  const [first, second] = chooseMedia({ images, videos: ["https://itch.io/embed/1", "https://www.youtube.com/embed/osJkXuMBsJ0"], cover: "" });
  assert.deepEqual([first, second], [{ image: "https://i.ytimg.com/vi/osJkXuMBsJ0/hqdefault.jpg", video: "youtube/osJkXuMBsJ0" }, { image: picture("a"), video: "" }]);
  assert.equal(chooseMedia({ images: [], videos: ["https://player.vimeo.com/video/76979871"], cover: picture("cover") })[0]?.image, picture("cover"));
  assert.equal(chooseMedia({ images: Array.from({ length: 30 }, (_, i) => picture(String(i))), videos: [], cover: "" }).length, 8);
});
