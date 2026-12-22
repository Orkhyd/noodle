import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createApp } from "../src/app.ts";
import type { Visit } from "../src/browser.ts";
import { type Device, openStore } from "../src/db.ts";
import type { Delivery, Message } from "../src/push.ts";

const MINUTE = 60_000;

function setup() {
  const shotsDir = mkdtempSync(join(tmpdir(), "noodle-"));
  const store = openStore(":memory:");
  after(() => {
    stop();
    store.close();
    // A preview may still be being written: the folder is then not empty at the first try.
    rmSync(shotsDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  });
  const clock = { now: Date.parse("2026-12-22T10:00:00+01:00") };
  const web: { reply: Visit | null | Promise<Visit | null> } = { reply: { title: "Titre lu", description: "Phrase lue", image: Buffer.from("jpeg") } };
  const phone: { sent: (Message & { to: string })[]; answers: Delivery[] } = { sent: [], answers: [] };
  const options = {
    store,
    visit: async () => web.reply,
    push: async ({ endpoint }: Device, message: Message) => {
      const answer = phone.answers.shift() ?? "sent";
      if (answer === "sent") phone.sent.push({ ...message, to: endpoint.split("/").at(-1) ?? "" });
      return answer;
    },
    pushKey: "cle-publique",
    retryAfter: [5],
    now: () => clock.now,
    config: { siteName: "Noodle", className: "", classCode: "sesame", adminCode: "patron", trustProxy: true, shotsDir },
  };
  const { app, stop } = createApp(options);

  /** A visitor with their own cookies. */
  const visitor = () => {
    const jar = new Map<string, string>();
    const send = async (path: string, form?: Record<string, string>, headers: Record<string, string> = {}) => {
      const reply = await app.request(path, {
        method: form ? "POST" : "GET",
        body: form ? new URLSearchParams(form) : undefined,
        headers: { host: "localhost", cookie: [...jar].map(([key, value]) => `${key}=${value}`).join("; "), ...headers },
      });
      for (const line of reply.headers.getSetCookie()) {
        const [, key = "", value = ""] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
        if (value) jar.set(key, value);
        else jar.delete(key);
      }
      return { status: reply.status, location: reply.headers.get("location"), body: await reply.text() };
    };
    return { send, jar, join: (nom: string, code = "sesame") => send("/rejoindre", { nom, code }) };
  };
  return { store, clock, web, phone, visitor, shotsDir, stop, restart: () => createApp(options).resume() };
}

const settle = () => new Promise((done) => setTimeout(done, 30));

test("adding needs the class code; browsing does not", async () => {
  const { visitor, store } = setup();
  const someone = visitor();
  assert.equal((await someone.send("/")).status, 200);
  assert.equal((await someone.send("/ajouter")).location, "/rejoindre?suite=/ajouter");
  await someone.send("/ajouter", { url: "a.fr", title: "A" });
  assert.equal((await someone.send("/lire", { url: "a.fr" })).status, 403);
  assert.equal((await someone.join("Zoé", "faux")).status, 403);
  assert.equal((await someone.send("/ajouter")).location, "/rejoindre?suite=/ajouter");
  assert.equal(store.projects().length, 0);
});

test("a project added by one person is shown to everybody, with its preview", async () => {
  const { visitor, store } = setup();
  const zoe = visitor();
  await zoe.join("Zoé");
  const added = await zoe.send("/ajouter", { url: "mon-jeu.vercel.app", title: "Mon jeu", madeWith: "Cursor" });
  assert.equal(added.location, "/?fait=ajoute#projet-1");
  await settle();
  assert.equal(store.project(1)?.shotPending, 0);

  const page = (await visitor().send("/")).body;
  assert.match(page, />1 projet</);
  assert.match(page, /href="https:\/\/mon-jeu\.vercel\.app"/);
  assert.match(page, /src="\/apercus\/1\?v=\d+"/);
  assert.doesNotMatch(page, /\/modifier/);
  assert.equal((await visitor().send("/apercus/1")).body, "jpeg");
});

test("a site that cannot be captured is listed anyway", async () => {
  const { visitor, store, web } = setup();
  web.reply = null;
  const zoe = visitor();
  await zoe.join("Zoé");
  await zoe.send("/ajouter", { url: "https://claude.ai/public/artifacts/abc", title: "Mon artefact" });
  await settle();
  assert.deepEqual([store.project(1)?.shotPending, store.project(1)?.shotAt], [0, null]);
  assert.match((await zoe.send("/")).body, /Mon artefact/);
});

test("a preview interrupted by a shutdown is taken again at the next start", async () => {
  const { visitor, store, web, stop } = setup();
  let interrupt = (_: null) => {};
  web.reply = new Promise((done) => (interrupt = done));
  const zoe = visitor();
  await zoe.join("Zoé");
  await zoe.send("/ajouter", { url: "a.fr", title: "A" });
  stop();
  interrupt(null);
  await settle();
  assert.deepEqual(store.pendingShots().map((project) => project.id), [1]);
});

test("form errors are explained and nothing typed is lost", async () => {
  const { visitor, store } = setup();
  const zoe = visitor();
  await zoe.join("Zoé");
  const local = await zoe.send("/ajouter", { url: "localhost:3000", title: "Mon jeu", description: "Un jeu" });
  assert.equal(local.status, 400);
  assert.match(local.body, /que sur ton ordinateur/);
  assert.match(local.body, /value="Mon jeu"/);
  assert.match(local.body, />Un jeu<\/textarea>/);

  await zoe.send("/ajouter", { url: "a.fr", title: "Premier" });
  assert.match((await zoe.send("/ajouter", { url: "https://a.fr/", title: "Doublon" })).body, /Déjà ajouté : « Premier », par Zoé/);
  assert.equal((await zoe.send("/lire", { url: "a.fr" })).status, 409);
  assert.equal((await zoe.send("/lire", { url: "a.fr", projet: "1" })).status, 200);
  assert.equal(store.projects().length, 1);
});

test("only the author or the admin can change or remove a project", async () => {
  const { visitor, store, shotsDir } = setup();
  const [zoe, tom, admin] = [visitor(), visitor(), visitor()];
  await zoe.join("Zoé");
  await tom.join("Tom");
  await admin.join("Prof", "patron");
  await zoe.send("/ajouter", { url: "a.fr", title: "A" });
  await settle();

  for (const outsider of [tom, visitor()]) {
    assert.equal((await outsider.send("/projet/1/modifier")).status, 404);
    assert.equal((await outsider.send("/projet/1/modifier", { url: "a.fr", title: "Piraté" })).status, 404);
    assert.equal((await outsider.send("/projet/1/apercu", {})).status, 404);
    assert.equal((await outsider.send("/projet/1/retirer", {})).status, 404);
  }
  await zoe.send("/projet/1/modifier", { url: "a.fr", title: "B" });
  assert.equal(store.project(1)?.title, "B");
  assert.equal(existsSync(join(shotsDir, "1.jpg")), true);
  await admin.send("/projet/1/retirer", {});
  assert.equal(store.projects().length, 0);
  assert.equal(existsSync(join(shotsDir, "1.jpg")), false);
});

test("typing the same name again finds the same person", async () => {
  const { visitor, store } = setup();
  const [laptop, phone] = [visitor(), visitor()];
  await laptop.join("Zoé");
  await laptop.send("/ajouter", { url: "a.fr", title: "A" });
  await phone.join("  zoe ");
  assert.equal((await phone.send("/projet/1/modifier")).status, 200);
  assert.equal(store.project(1)?.author, "Zoé");
});

test("what is new is counted from the previous visit", async () => {
  const { visitor, clock } = setup();
  const [zoe, tom] = [visitor(), visitor()];
  await zoe.join("Zoé");
  await zoe.send("/ajouter", { url: "a.fr", title: "A" });
  assert.doesNotMatch((await tom.send("/")).body, /nouveau/i, "nothing is marked on a first visit");

  clock.now += 24 * 60 * MINUTE;
  await zoe.send("/ajouter", { url: "b.fr", title: "B" });
  clock.now += 24 * 60 * MINUTE;
  const back = (await tom.send("/")).body;
  assert.match(back, /2 projets, dont <mark>1 nouveau<\/mark> depuis le 22 décembre/);
  assert.equal(back.match(/class="sticker"/g)?.length, 1);

  clock.now += 5 * MINUTE;
  assert.match((await tom.send("/")).body, /1 nouveau/, "still marked after a reload");
  clock.now += 24 * 60 * MINUTE;
  assert.doesNotMatch((await tom.send("/")).body, /nouveau/i, "seen by the next visit");
  await zoe.send("/");
  clock.now += 24 * 60 * MINUTE;
  await zoe.send("/ajouter", { url: "c.fr", title: "C" });
  assert.doesNotMatch((await zoe.send("/")).body, /class="sticker"/, "your own additions are not news to you");
});

test("forged sessions, foreign forms and code guessing are refused", async () => {
  const { visitor, store } = setup();
  const forged = visitor();
  forged.jar.set("session", "1.admin");
  assert.equal((await forged.send("/ajouter")).status, 302);

  const zoe = visitor();
  await zoe.join("Zoé");
  assert.equal((await zoe.send("/ajouter", { url: "a.fr", title: "A" }, { origin: "https://ailleurs.fr" })).status, 403);
  assert.equal((await zoe.send("/ajouter", { url: "a.fr", title: "A" }, { "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal(store.projects().length, 0);

  const from = (address: string, code: string) =>
    visitor().send("/rejoindre", { nom: "X", code }, { "x-forwarded-for": `9.9.9.9, ${address}` });
  for (let i = 0; i < 10; i++) assert.equal((await from("1.2.3.4", "non")).status, 403);
  assert.equal((await from("1.2.3.4", "sesame")).status, 429);
  assert.equal((await from("1.2.3.5", "sesame")).status, 303);
});

test("text typed by classmates is shown as text", async () => {
  const { visitor } = setup();
  const zoe = visitor();
  const nasty = `"><script>alert(1)</script>`;
  await zoe.join(nasty.slice(0, 40));
  await zoe.send("/ajouter", { url: "a.fr/?x=%22%3E<script>", title: nasty, description: nasty, madeWith: nasty, partners: nasty });
  await zoe.send("/projet/1/version", { name: nasty, changes: nasty });
  for (const path of ["/", "/projet/1/modifier", "/projet/1/version"]) assert.doesNotMatch((await zoe.send(path)).body, /<script>/, path);
});

// --- Versions and notifications -----------------------------------------------------------------------

/** What a browser called `name` sends to follow a project. */
const browser = (name: string) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
  p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, name)]).toString("base64url"),
  auth: Buffer.alloc(16, name).toString("base64url"),
});

async function withProject() {
  const site = setup();
  const zoe = site.visitor();
  await zoe.join("Zoé");
  await zoe.send("/ajouter", { url: "a.fr", title: "Mon jeu" });
  await settle();
  const follow = async (name: string, suivre = "oui", projet = "1") =>
    JSON.parse((await site.visitor().send("/abonnements", { ...browser(name), projet, suivre })).body);
  const announce = (name: string, changes = "Un mode sombre") => zoe.send("/projet/1/version", { name, changes });
  return { ...site, zoe, follow, announce };
}

test("whoever follows a project is notified of a new version, and nobody else", async () => {
  const { zoe, follow, announce, phone, visitor, store } = await withProject();
  await zoe.send("/ajouter", { url: "b.fr", title: "Autre" });
  assert.deepEqual(await follow("tom"), { projets: [1] });
  assert.deepEqual(await follow("tom"), { projets: [1] }, "following twice changes nothing");
  await follow("ines");
  await follow("lea", "oui", "2");
  assert.match((await zoe.send("/projet/1/version")).body, /2 personnes qui suivent ce projet recevront/);

  assert.equal((await announce("v2.0", "Un mode sombre\r\n\r\n  Des   scores ")).location, "/?fait=version#projet-1");
  await settle();
  assert.deepEqual(phone.sent.map(({ to }) => to).sort(), ["ines", "tom"]);
  const { to, ...message } = phone.sent[0]!;
  assert.deepEqual(message, { title: "Mon jeu : Version 2.0", body: "Un mode sombre\nDes scores", url: "/?version=1#projet-1", tag: "version-1" });
  assert.match((await visitor().send("/")).body, /<strong>Version 2\.0<\/strong>/);

  assert.deepEqual(await follow("tom", "non"), { projets: [] });
  await announce("3");
  await settle();
  assert.deepEqual(phone.sent.slice(2).map(({ to }) => to), ["ines"]);
  assert.deepEqual(JSON.parse((await visitor().send("/abonnements/liste", { endpoint: browser("lea").endpoint })).body), { projets: [2] });

  await zoe.send("/projet/1/retirer", {});
  assert.deepEqual([store.versions().length, store.followedBy(browser("ines").endpoint).length], [0, 0]);
});

test("a version needs a new name and a description, and only its author can announce it", async () => {
  const { zoe, visitor, announce, store, phone, follow } = await withProject();
  await follow("tom");
  const tom = visitor();
  await tom.join("Tom");
  for (const outsider of [tom, visitor()]) {
    assert.equal((await outsider.send("/projet/1/version")).status, 404);
    assert.equal((await outsider.send("/projet/1/version", { name: "9", changes: "Piraté" })).status, 404);
  }
  const empty = await announce("", "");
  assert.equal(empty.status, 400);
  assert.match(empty.body, /Donne un numéro ou un nom/);
  assert.match(empty.body, /Dis en quelques mots/);
  await announce("Noël");
  assert.match((await announce("noël", "Bis")).body, /« noël » est déjà annoncée[\s\S]*>Bis<\/textarea>/, "sending the form twice notifies once");
  await settle();
  assert.deepEqual(phone.sent.map(({ title }) => title), ["Mon jeu : Noël"]);

  assert.equal((await tom.send("/projet/1/version/1/retirer", {})).status, 404);
  await zoe.send("/projet/1/version/1/retirer", {});
  assert.equal(store.versions().length, 0);
});

test("a browser that is gone is forgotten; one that cannot be reached is tried again", async () => {
  const { follow, announce, phone, store } = await withProject();
  await follow("parti");
  await follow("occupe");
  phone.answers = ["gone", "failed"];
  await announce("2");
  await settle();
  assert.deepEqual(phone.sent.map(({ to }) => to), ["occupe"]);
  assert.deepEqual(store.followers(1).map(({ endpoint }) => endpoint), [browser("occupe").endpoint]);
  assert.equal(store.versionsToNotify().length, 0);
});

test("notifications interrupted by a shutdown are sent at the next start", async () => {
  const { follow, announce, phone, store, stop, restart } = await withProject();
  await follow("tom");
  phone.answers = ["failed"];
  await announce("2");
  stop();
  await settle();
  assert.deepEqual([phone.sent.length, store.versionsToNotify().length], [0, 1]);
  restart();
  await settle();
  assert.deepEqual([phone.sent.length, store.versionsToNotify().length], [1, 0]);
});

test("notifications are only sent to the push services of browsers", async () => {
  const { visitor, store } = await withProject();
  const good = browser("tom");
  for (const bad of [
    { endpoint: "https://192.168.1.1/admin" },
    { endpoint: "http://fcm.googleapis.com/x" },
    { endpoint: "https://fcm.googleapis.com:8443/x" },
    { endpoint: "https://fcm.googleapis.com.pirate.fr/x" },
    { endpoint: "https://pirate.fr/?fcm.googleapis.com" },
    { endpoint: "https://moi@fcm.googleapis.com/x" },
    { p256dh: "trop-court" },
    { auth: "" },
  ]) {
    assert.equal((await visitor().send("/abonnements", { ...good, ...bad, projet: "1", suivre: "oui" })).status, 400, JSON.stringify(bad));
  }
  for (const endpoint of ["https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-par02p.notify.windows.com/w/?token=x", "https://web.push.apple.com/x"]) {
    assert.equal((await visitor().send("/abonnements", { ...good, endpoint, projet: "1", suivre: "oui" })).status, 200, endpoint);
  }
  assert.equal((await visitor().send("/abonnements", { ...good, projet: "99", suivre: "oui" })).status, 404);
  assert.equal(store.followers(1).length, 3);
});

test("a project updated since the previous visit is marked with its version", async () => {
  const { visitor, clock, announce, zoe } = await withProject();
  const tom = visitor();
  await tom.send("/");
  clock.now += 24 * 60 * MINUTE;
  await announce("2.0");
  clock.now += 24 * 60 * MINUTE;
  const page = (await tom.send("/")).body;
  assert.match(page, /1 projet, dont <mark>1 mis à jour<\/mark> depuis le 22 décembre/);
  assert.match(page, /class="sticker">Version 2\.0</);
  await zoe.send("/ajouter", { url: "b.fr", title: "B" });
  assert.match((await tom.send("/")).body, /dont <mark>1 nouveau<\/mark> et <mark>1 mis à jour<\/mark>/);
  assert.doesNotMatch((await visitor().send("/")).body, /class="sticker"/, "nothing is marked on a first visit");
});
