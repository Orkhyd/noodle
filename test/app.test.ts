import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createApp } from "../src/app.ts";
import type { Visit } from "../src/browser.ts";
import { type Device, openStore } from "../src/db.ts";
import type { SignIn } from "../src/google.ts";
import type { Delivery, Message } from "../src/push.ts";

const MINUTE = 60_000;
const ADMIN = "patron@exemple.fr";

const pretendGoogle: SignIn = {
  address: ({ state }) => `https://google.test/?state=${state}`,
  identify: async ({ code }) => {
    if (code === "faux") return null;
    const [name = "", familyName = "", email = `${encodeURIComponent(name).toLowerCase()}@exemple.fr`] = code.split("|");
    return { googleId: `google-${email}`, email, name, familyName };
  },
};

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
  const web: { visits: number; known: Set<string>; repo?: boolean | null; reply: Visit | null | Promise<Visit | null>; full?: boolean; hold?: Promise<void>; converting?: () => void } = { visits: 0, known: new Set(), reply: { title: "Titre lu", description: "Phrase lue", image: Buffer.from("jpeg"), media: [] } };
  const phone: { sent: (Message & { to: string })[]; answers: Delivery[]; failing?: () => void } = { sent: [], answers: [] };
  const options = {
    store,
    isKnown: (url: string) => web.known.has(url),
    visit: async (_url: string, { starting }: { starting?: () => void } = {}) => {
      if (!web.full) starting?.();
      web.visits++;
      return web.reply;
    },
    opens: async () => (web.repo === undefined ? (await web.reply) !== null : web.repo),
    photograph: async () => null,
    convert: async (image: Buffer) => {
      web.converting?.();
      await web.hold;
      return image.includes("casse") ? null : Buffer.from(`converti ${image.subarray(8)}`);
    },
    shrink: async (image: Buffer) => Buffer.from(`petite ${image}`),
    signIn: pretendGoogle,
    push: async ({ endpoint }: Device, message: Message) => {
      const answer = phone.answers.shift() ?? "sent";
      if (answer === "failed") phone.failing?.();
      if (answer === "sent") phone.sent.push({ ...message, to: endpoint.split("/").at(-1) ?? "" });
      return answer;
    },
    pushKey: "cle-publique",
    retryAfter: [5],
    now: () => clock.now,
    config: { siteName: "Noodle", className: "", siteUrl: "https://noodle.test", adminEmail: ADMIN, shotsDir },
  };
  const { app, stop } = createApp(options);

  /** A visitor with their own cookies. */
  const visitor = () => {
    const jar = new Map<string, string>();
    const send = async (path: string, form?: Form, headers: Record<string, string> = {}) => {
      const reply = await app.request(path, {
        method: form ? "POST" : "GET",
        body: form ? bodyOf(form) : undefined,
        headers: { host: "localhost", cookie: [...jar].map(([key, value]) => `${key}=${value}`).join("; "), ...headers },
      });
      for (const line of reply.headers.getSetCookie()) {
        const [, key = "", value = ""] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
        if (value) jar.set(key, value);
        else jar.delete(key);
      }
      return { status: reply.status, location: reply.headers.get("location"), body: await reply.text(), headers: reply.headers };
    };
    const signIn = async (code: string, next = "/") => {
      const google = new URL((await send(`/connexion/google?suite=${next}`)).location ?? "");
      return send(`/connexion/retour?${new URLSearchParams({ code, state: google.searchParams.get("state") ?? "" })}`);
    };
    const join = async (code: string) => {
      await signIn(code);
      const member = store.member(Number(jar.get("session")?.split(".")[0]));
      assert.ok(member);
      store.decide(member.id, "accepted");
    };
    return { send, jar, signIn, join };
  };
  return { store, clock, web, phone, visitor, shotsDir, stop, restart: () => createApp(options).resume() };
}

type Form = Record<string, string | File | (string | File)[]>;
const bodyOf = (form: Form) => {
  const files = Object.values(form).flat().some((value) => value instanceof File);
  const body = files ? new FormData() : new URLSearchParams();
  for (const [name, value] of Object.entries(form)) for (const one of [value].flat()) body.append(name, one as string);
  return body;
};
const PNG = "\x89PNG\r\n\x1a\n";
const picture = (content: string, start = PNG) => new File([Buffer.from(start + content, "latin1")], "capture.png", { type: "image/png" });

const addressesOf = (store: ReturnType<typeof openStore>, id = 1) => store.project(id)?.ownImages.map((name) => `/apercus/${id}/${name}`) ?? [];

const picturesIn = (folder: string) => readdirSync(folder).filter((name) => !name.endsWith(".petite.jpg"));

const settle = () => new Promise((done) => setTimeout(done, 30));

test("adding needs an accepted account; browsing does not", async () => {
  const { visitor, store } = setup();
  const someone = visitor();
  assert.equal((await someone.send("/")).status, 200);
  const cannotAdd = async () => {
    assert.equal((await someone.send("/ajouter")).location, "/connexion?suite=/ajouter");
    assert.equal((await someone.send("/ajouter", { url: "a.fr", title: "A" })).location, "/connexion?suite=/ajouter");
    assert.equal((await someone.send("/lire", { url: "a.fr" })).status, 403);
    assert.equal(store.projects().length, 0);
  };
  await cannotAdd();
  assert.equal((await someone.signIn("faux")).status, 400);
  await cannotAdd();
  assert.equal((await someone.signIn("Zoé", "/ajouter")).location, "/connexion");
  assert.match((await someone.send("/connexion")).body, /Ta demande est envoyée/);
  await cannotAdd();
  store.decide(1, "refused");
  assert.match((await someone.send("/connexion")).body, /n&#39;a pas été acceptée|n'a pas été acceptée/);
  await cannotAdd();
  store.decide(1, "accepted");
  assert.equal((await someone.send("/connexion?suite=/ajouter")).location, "/ajouter");
  assert.equal((await someone.send("/ajouter", { url: "a.fr", title: "A" })).location, "/?fait=ajoute#projet-1");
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
  assert.match(page, /data-full="\/apercus\/1\?v=\d+"/);
  assert.doesNotMatch(page, /\/modifier/);
  assert.equal((await visitor().send("/apercus/1")).body, "jpeg");
});

test("the pictures and the video of a game are kept with it, replaced with it and removed with it", async () => {
  const { visitor, store, web, shotsDir } = setup();
  const zoe = visitor();
  await zoe.join("Zoé");
  const page = { title: "Jeu", description: "", image: Buffer.from("page") };
  web.reply = { ...page, media: [{ image: Buffer.from("poster"), type: "jpg", video: "youtube/abc123def45" }, { image: Buffer.from("GIF8"), type: "gif", video: "" }] };
  await zoe.send("/ajouter", { url: "zoe.itch.io/jeu", title: "Jeu" });
  await zoe.send("/ajouter", { url: "zoe.itch.io/autre", title: "Autre" });
  await settle();
  assert.deepEqual(picturesIn(shotsDir).sort(), ["1-0.jpg", "1-1.gif", "1.jpg", "2-0.jpg", "2-1.gif", "2.jpg"]);

  const at = store.project(1)?.shotAt;
  const slides = [{ src: `/apercus/1/0?v=${at}`, video: "youtube/abc123def45" }, { src: `/apercus/1/1?v=${at}`, video: "" }];
  assert.deepEqual(JSON.parse((await visitor().send("/projet/1/etat")).body).media, slides);
  const home = (await visitor().send("/")).body;
  assert.ok(home.includes(`data-kind="game"`) && home.includes(JSON.stringify(slides).replaceAll('"', "&quot;")));
  assert.equal((await visitor().send("/apercus/1/1")).body, "GIF8");
  for (const missing of ["/apercus/1/2", "/apercus/9/0"]) assert.equal((await visitor().send(missing)).status, 404);

  web.reply = null;
  await zoe.send("/projet/1/apercu", {});
  await settle();
  assert.equal(store.project(1)?.media.length, 2, "a failed capture keeps what was there");
  web.reply = { ...page, media: [{ image: Buffer.from("new"), type: "jpg", video: "" }] };
  await zoe.send("/projet/1/apercu", {});
  await settle();
  assert.deepEqual(picturesIn(shotsDir).filter((name) => name.startsWith("1")).sort(), ["1-0.jpg", "1.jpg"]);
  await zoe.send("/projet/1/retirer", {});
  assert.deepEqual(picturesIn(shotsDir).sort(), ["2-0.jpg", "2-1.gif", "2.jpg"]);
});

test("a project can come with its own picture, which stays until its author takes it away", async () => {
  const { visitor, store, web, shotsDir } = setup();
  const [zoe, tom] = [visitor(), visitor()];
  await zoe.join("Zoé");
  await tom.join("Tom");
  web.reply = null;
  assert.equal((await zoe.send("/ajouter", { url: "chromewebstore.google.com/detail/a", title: "Extension" })).location, "/?fait=ajoute#projet-1");
  await settle();
  assert.match((await zoe.send("/")).body, /href="\/projet\/1\/modifier#image">Ajouter des images/);
  assert.doesNotMatch((await tom.send("/")).body, /Ajouter des images/);

  const values = { url: "chromewebstore.google.com/detail/a", title: "Extension" };
  assert.equal((await zoe.send("/projet/1/modifier", { ...values, image: picture("un") })).status, 303);
  const own = addressesOf(store)[0] ?? "";
  const home = (await visitor().send("/")).body;
  assert.ok(home.includes(`src="${own}/petite" data-full="${own}"`) && home.includes("data-own") && home.includes('data-media="[]"'));
  assert.doesNotMatch((await zoe.send("/")).body, /Ajouter des images/);
  assert.equal((await visitor().send(own)).body, "converti un");

  web.reply = { title: "", description: "", image: Buffer.from("site"), media: [] };
  await zoe.send("/projet/1/version", { name: "2", changes: "Mieux" });
  await zoe.send("/projet/1/modifier", { ...values, title: "Mon extension", image: new File([], "") });
  await settle();
  assert.equal(store.project(1)?.title, "Mon extension");
  assert.equal((await visitor().send(own)).body, "converti un", "neither a version nor an edit replaces it");

  assert.doesNotMatch((await zoe.send("/projet/1/modifier")).body, /Refaire l'aperçu/);
  await zoe.send("/projet/1/modifier", { ...values, "vues[]": store.project(1)?.ownImages ?? [], "ordre[]": "" });
  assert.equal((await visitor().send(own)).status, 404);
  assert.match((await zoe.send("/projet/1/modifier")).body, /Refaire l'aperçu/);
  assert.match((await visitor().send("/")).body, /src="\/apercus\/1\/petite\?v=\d+" data-full="\/apercus\/1\?v=\d+"/, "the automatic preview is back");
  assert.deepEqual(picturesIn(shotsDir), ["1.jpg"]);

  await zoe.send("/ajouter", { url: "zoe.fr/appli", title: "Appli", image: picture("deux") });
  await settle();
  assert.equal((await visitor().send(addressesOf(store, 2)[0] ?? "")).body, "converti deux");
  await zoe.send("/projet/2/retirer", {});
  assert.deepEqual(picturesIn(shotsDir), ["1.jpg"]);
});

test("the list shows a small copy of each cover, which lives and dies with it", async () => {
  const { visitor, store, shotsDir, restart } = setup();
  const zoe = visitor();
  await zoe.join("Zoé");
  const small = () => readdirSync(shotsDir).filter((name) => name.endsWith(".petite.jpg"));
  const shown = async () => {
    const [, address = ""] = /<img src="([^"]+)" data-full/.exec((await visitor().send("/")).body) ?? [];
    return visitor().send(address);
  };
  await zoe.send("/ajouter", { url: "a.fr", title: "A" });
  await settle();
  assert.deepEqual(small(), ["1.petite.jpg"]);
  assert.equal((await shown()).body, "petite jpeg");
  assert.match((await shown()).headers.get("cache-control") ?? "", /immutable/);

  rmSync(join(shotsDir, "1.petite.jpg"), { maxRetries: 10 });
  assert.equal((await shown()).body, "jpeg", "the whole picture stands in for a missing copy");
  assert.equal((await shown()).headers.get("cache-control"), "no-cache");
  restart();
  await settle();
  assert.equal((await shown()).body, "petite jpeg", "a start makes the missing copies");

  await zoe.send("/projet/1/modifier", { url: "a.fr", title: "A", image: ["un", "deux"].map((content) => picture(content)) });
  await settle();
  assert.equal((await shown()).body, "petite converti un");
  const [un = "", deux = ""] = store.project(1)?.ownImages ?? [];
  await zoe.send("/projet/1/modifier", { url: "a.fr", title: "A", "vues[]": [un, deux], "ordre[]": [deux] });
  await settle();
  assert.equal((await shown()).body, "petite converti deux");
  assert.equal(small().some((name) => name.includes(un)), false);
  assert.equal((await visitor().send(`/apercus/1/${un}/petite`)).status, 404);
  await zoe.send("/projet/1/retirer", {});
  assert.deepEqual(readdirSync(shotsDir), []);
});

test("a project shows several pictures, in the order its author chose", async () => {
  const { visitor, store, shotsDir } = setup();
  const zoe = visitor();
  await zoe.join("Zoé");
  const values = { url: "a.fr", title: "A" };
  const names = () => store.project(1)?.ownImages ?? [];
  const shown = async () => Promise.all(addressesOf(store).map(async (address) => (await visitor().send(address)).body.replace("converti ", "")));
  await zoe.send("/ajouter", { ...values, image: ["un", "deux", "trois"].map((content) => picture(content)) });
  await settle();
  assert.deepEqual(await shown(), ["un", "deux", "trois"]);
  const slides = addressesOf(store).map((src) => ({ src, video: "" }));
  const home = (await visitor().send("/")).body;
  assert.ok(home.includes(` data-full="${slides[0]?.src}"`), "the first one is the cover");
  assert.ok(home.includes(`data-media="${JSON.stringify(slides).replaceAll('"', "&quot;")}"`));

  const [first = "", second = "", third = ""] = names();
  await zoe.send("/projet/1/modifier", { ...values, "vues[]": names(), "ordre[]": ["", third, "nouvelle", first, "../1", first], image: picture("quatre") });
  assert.deepEqual(await shown(), ["trois", "quatre", "un"]);
  assert.equal((await visitor().send(`/apercus/1/${second}`)).status, 404);
  assert.equal(picturesIn(shotsDir).filter((name) => name.includes("image")).length, 3, "the one taken away is deleted");

  const form = names();
  await zoe.send("/projet/1/modifier", { ...values, image: picture("cinq") });
  await zoe.send("/projet/1/modifier", { ...values, "vues[]": form, "ordre[]": ["", ...form.slice(1)] });
  assert.deepEqual(await shown(), ["quatre", "un", "cinq"], "a picture added while the form was open is not lost");

  const wrong = await zoe.send("/projet/1/modifier", { ...values, title: "", "vues[]": names(), "ordre[]": ["", names()[2] ?? "", names()[0] ?? ""] });
  assert.equal(wrong.status, 400);
  assert.deepEqual([...wrong.body.matchAll(/value="(image-[-\w]+)" checked/g)].map(([, name]) => name), [names()[2], names()[0]], "a mistake elsewhere does not undo the order");
  assert.equal(names().length, 3);

  const many = await zoe.send("/projet/1/modifier", { ...values, image: ["a", "b", "c", "d"].map((content) => picture(content)) });
  assert.match(many.body, /6 images au plus/);
  assert.equal(names().length, 3);
});

test("the details of a project are shown as lines and lists", async () => {
  const { visitor, store } = setup();
  const zoe = visitor();
  await zoe.join("Zoé");
  await zoe.send("/ajouter", { url: "a.fr", title: "A", details: "Un jeu de cartes.\r\n\r\n- Deux joueurs\r\n•  Un  classement\r\n-5 points\r\n- <b>Sons</b>" });
  assert.equal(store.project(1)?.details, "Un jeu de cartes.\n- Deux joueurs\n• Un classement\n-5 points\n- <b>Sons</b>");
  const home = (await visitor().send("/")).body;
  assert.ok(home.includes('<div class="details"><p>Un jeu de cartes.</p><ul><li>Deux joueurs</li><li>Un classement</li></ul><p>-5 points</p><ul><li>&lt;b&gt;Sons&lt;/b&gt;</li></ul></div>'));
  assert.match(home, /data-words="[^"]*classement/, "the search finds them");
  assert.match((await zoe.send("/projet/1/modifier")).body, />Un jeu de cartes\.\n- Deux joueurs/);
  await zoe.send("/projet/1/modifier", { url: "a.fr", title: "A", details: "x".repeat(3000) });
  assert.equal(store.project(1)?.details.length, 2000);
});

test("tags say what a project is, and everybody can filter with them", async () => {
  const { visitor, store } = setup();
  const [zoe, tom] = [visitor(), visitor()];
  await zoe.join("Zoé");
  await tom.join("Tom");
  await zoe.send("/ajouter", { url: "a.fr", title: "A", tags: "Jeux, Quiz" });
  await tom.send("/ajouter", { url: "tom.itch.io/b", title: "B" });
  await tom.send("/ajouter", { url: "c.fr", title: "C", tags: "quiz" });
  assert.deepEqual(store.projects().map(({ tags }) => tags), [["quiz"], [], ["jeu", "quiz"]]);

  const home = (await visitor().send("/")).body;
  assert.match(home, /data-tag-filter="jeu" aria-pressed="false">jeu <span>2</);
  assert.match(home, /data-tag-filter="quiz" aria-pressed="false">quiz <span>2</);
  assert.ok(home.includes('data-tags="[&quot;jeu&quot;,&quot;quiz&quot;]"') && home.includes('href="/?tag=jeu" data-tag="jeu"'));

  const form = (await zoe.send("/projet/1/modifier")).body;
  assert.ok(form.includes('value="jeu, quiz"') && form.includes('data-suggest="quiz"') && form.includes('data-suggest="CV"'));
  await zoe.send("/projet/1/modifier", { url: "a.fr", title: "A2" });
  assert.deepEqual(store.project(1)?.tags, ["jeu", "quiz"], "a form opened before tags existed does not erase them");
  const tooMany = await zoe.send("/projet/1/modifier", { url: "a.fr", title: "A2", tags: "a,b,c,d,e,f" });
  assert.equal(tooMany.status, 400);
  assert.ok(tooMany.body.includes("Cinq tags au plus") && tooMany.body.includes('value="a, b, c, d, e, f"'));
  await zoe.send("/projet/1/modifier", { url: "a.fr", title: "A2", tags: "" });
  assert.deepEqual(store.project(1)?.tags, []);
});

test("co-authors share a project once they accept", async () => {
  const { visitor, store } = setup();
  const [zoe, tom, lea, max] = [visitor(), visitor(), visitor(), visitor()];
  await zoe.join("Zoé");
  await tom.join("Tom");
  await lea.join("Léa");
  await max.signIn("Max");
  const values = { url: "a.fr", title: "Jeu" };
  assert.match((await zoe.send("/ajouter")).body, /value="3" *> Léa[\s\S]*value="2" *> Tom/);
  assert.doesNotMatch((await zoe.send("/ajouter")).body, / Max/, "only accepted people can be invited");
  await zoe.send("/ajouter", { ...values, "coauteurs[]": ["", "2", "3", "4", "1", "99", "x"] });
  assert.deepEqual(store.teamOf(1), [{ id: 2, joined: false }, { id: 3, joined: false }]);

  assert.doesNotMatch((await visitor().send("/")).body, /<\/a> avec |t'invite|t&#39;invite/, "nobody is shown before they accept");
  assert.equal((await tom.send("/projet/1/modifier")).status, 404);
  assert.match((await tom.send("/")).body, /<strong>Zoé<\/strong> t'invite[\s\S]*action="\/projet\/1\/rejoindre"/);
  assert.equal((await max.send("/projet/1/rejoindre", {})).status, 404);
  assert.equal((await tom.send("/projet/1/rejoindre", {})).location, "/?fait=rejoint#projet-1");
  assert.equal((await lea.send("/projet/1/quitter", {})).location, "/?fait=quitte#projet-1");
  assert.deepEqual(store.teamOf(1), [{ id: 2, joined: true }]);
  assert.equal((await lea.send("/projet/1/rejoindre", {})).status, 404, "a refused invitation is gone");

  const home = (await visitor().send("/")).body;
  assert.match(home, /data-search="Zoé">Zoé<\/a> avec <a [^>]*data-search="Tom">Tom<\/a>,/);
  const form = (await tom.send("/projet/1/modifier")).body;
  assert.ok(form.includes("Quitter le projet") && !form.includes("Retirer le projet") && !form.includes("coauteurs[]"));
  await tom.send("/projet/1/modifier", { ...values, title: "Notre jeu", partners: "Ines", "coauteurs[]": ["", "3"] });
  assert.equal(store.project(1)?.title, "Notre jeu");
  assert.match((await visitor().send("/")).body, />Tom<\/a>, Ines,/);
  assert.deepEqual(store.teamOf(1), [{ id: 2, joined: true }], "co-authors do not choose the team");
  assert.equal((await tom.send("/projet/1/version", { name: "2", changes: "Mieux" })).status, 303);
  assert.equal((await tom.send("/projet/1/retirer", {})).status, 404, "only the person who added it removes it");

  await zoe.send("/projet/1/modifier", values);
  assert.equal(store.teamOf(1).length, 1, "a form opened before teams existed does not empty them");
  store.decide(2, "refused");
  assert.equal((await tom.send("/projet/1/modifier")).status, 404);
  await zoe.send("/projet/1/modifier", { ...values, "coauteurs[]": ["", "2"] });
  assert.deepEqual(store.teamOf(1), [{ id: 2, joined: true }], "someone whose access ended stays named");
  await zoe.send("/projet/1/modifier", { ...values, "coauteurs[]": "" });
  assert.deepEqual(store.teamOf(1), []);
  await zoe.send("/projet/1/modifier", { ...values, "coauteurs[]": ["", "3"] });
  await lea.send("/projet/1/rejoindre", {});
  assert.equal((await lea.send("/projet/1/quitter", {})).status, 303);
  assert.equal((await lea.send("/projet/1/modifier")).status, 404);
  assert.equal((await zoe.send("/projet/1/retirer", {})).location, "/?fait=retire");
});

test("a typing mistake in the form keeps the chosen team", async () => {
  const { visitor, store } = setup();
  const [zoe, tom] = [visitor(), visitor()];
  await zoe.join("Zoé");
  await tom.join("Tom");
  const reply = await zoe.send("/ajouter", { url: "a.fr", title: "", "coauteurs[]": ["", "2"] });
  assert.equal(reply.status, 400);
  assert.match(reply.body, /value="2" checked> Tom/);
  assert.equal(store.projects().length, 0);
});

test("the pages to sign in and to wait do not name the admin", async () => {
  const { visitor, store } = setup();
  const [admin, tom] = [visitor(), visitor()];
  await admin.signIn(`Marius|Roy|${ADMIN}`);
  await tom.signIn("Tom");
  const pages = [(await visitor().send("/connexion")).body, (await tom.send("/connexion")).body];
  store.decide(2, "refused");
  pages.push((await tom.send("/connexion")).body);
  for (const [index, words] of ["doit accepter ta demande", "Ta demande est envoyée", "pas été acceptée"].entries()) {
    assert.ok(pages[index]?.includes(words), words);
    assert.doesNotMatch(pages[index] ?? "", /Marius/);
  }
});

test("people and the admin can change the name that is shown", async () => {
  const { visitor, store } = setup();
  const [admin, tom, zoe] = [visitor(), visitor(), visitor()];
  await admin.signIn(`Marius|Roy|${ADMIN}`);
  await tom.join("xXDarkXx|Petit|tom@exemple.fr");
  await zoe.join("Zoé|Martin|zoe@exemple.fr");
  assert.equal((await visitor().send("/moi")).location, "/connexion?suite=/moi");
  assert.match((await tom.send("/moi")).body, /value="xXDarkXx"/);

  assert.equal((await tom.send("/moi", { name: "  Tom\u200b  " })).location, "/moi?fait=nom");
  assert.equal(store.member(2)?.name, "Tom");
  for (const wrong of ["", "  ", "123", "\u200b"]) assert.equal((await tom.send("/moi", { name: wrong })).status, 400);
  assert.equal(store.member(2)?.name, "Tom");
  await tom.signIn("xXDarkXx|Petit|tom@exemple.fr");
  assert.equal(store.member(2)?.name, "Tom", "signing in again keeps it");

  await tom.send("/moi", { name: "Marius" });
  assert.deepEqual([store.member(1)?.name, store.member(2)?.name], ["Marius R.", "Marius P."], "nobody can pass for someone else");
  assert.match((await tom.send("/moi")).body, /value="Marius"[\s\S]*Marius P\./);

  assert.equal((await zoe.send("/personnes/2/nom", { name: "Thomas" })).status, 404);
  assert.equal((await admin.send("/personnes/2/nom", { name: "Thomas" })).location, "/personnes");
  assert.deepEqual([store.member(1)?.name, store.member(2)?.name], ["Marius", "Thomas"]);
  assert.match((await admin.send("/personnes")).body, /<strong>xXDarkXx Petit<\/strong> <span>affiché «\u00a0Thomas\u00a0»/);
});

test("the menu says where one is, and signing out is on the page of the account", async () => {
  const { visitor } = setup();
  const [admin, tom, lea] = [visitor(), visitor(), visitor()];
  await admin.signIn(`Prof||${ADMIN}`);
  await tom.join("Tom|Petit|tom@exemple.fr");
  await lea.signIn("Léa");
  const signOut = /<form method="post" action="\/quitter">/;
  const header = (body: string) => body.slice(body.indexOf("<header"), body.indexOf("</header>"));
  const current = (body: string) => [...header(body).matchAll(/href="([^"]+)"[^>]* aria-current="page"/g)].map(([, path]) => path);

  for (const path of ["/ia", "/personnes", "/moi", "/ajouter"]) assert.deepEqual(current((await admin.send(path)).body), [path]);
  assert.deepEqual(current((await tom.send("/")).body), []);
  assert.deepEqual(current((await tom.send("/moi", { name: "" })).body), ["/moi"]);
  assert.deepEqual(current((await lea.send("/connexion")).body), ["/connexion"]);

  assert.doesNotMatch((await tom.send("/")).body, signOut);
  assert.match((await tom.send("/moi")).body, signOut);
  assert.match((await lea.send("/connexion")).body, signOut, "whoever waits can leave too");
  await tom.send("/quitter", {});
  assert.match(header((await tom.send("/")).body), /Se connecter/);
});

test("after an update, nobody keeps the old style or the old scripts", async () => {
  const { visitor } = setup();
  for (const path of ["/style.css", "/style.css?v=2", "/app.js", "/gl.js", "/favicon.svg", "/icon-192.png"]) {
    const first = await visitor().send(path);
    assert.equal(first.headers.get("cache-control"), "no-cache", path);
    const known = first.headers.get("etag") ?? "";
    assert.match(known, /^"\w+"$/, path);
    const again = await visitor().send(path, undefined, { "if-none-match": known });
    assert.deepEqual([again.status, again.body, again.headers.get("cache-control")], [304, "", "no-cache"], path);
    assert.equal((await visitor().send(path, undefined, { "if-none-match": '"old"' })).status, 200, path);
  }
});

test("every page says where to contribute", async () => {
  const { visitor } = setup();
  for (const path of ["/", "/connexion", "/nulle-part"]) assert.match((await visitor().send(path)).body, /<footer[^>]*><span>Des trucs à changer\u00a0\? <a href="https:\/\/github\.com\/Orkhyd\/noodle"/, path);
});

test("anyone can choose the theme, and every page keeps it", async () => {
  const { visitor } = setup();
  const lea = visitor();
  const worn = async (path = "/") => /<html lang="fr" data-theme="([^"]*)">/.exec((await lea.send(path)).body)?.[1];
  assert.equal(await worn(), "auto");
  for (const theme of ["dark", "light", "auto"]) {
    assert.equal((await lea.send("/theme", { theme })).status, 303);
    for (const path of ["/", "/connexion", "/nulle-part"]) assert.equal(await worn(path), theme, path);
  }
  await lea.join("Léa");
  const pressed = async (form?: Record<string, string>) => [...(await lea.send("/moi", form)).body.matchAll(/value="(\w+)" aria-pressed="true"/g)].map(([, theme]) => theme);
  assert.deepEqual(await pressed(), ["auto"]);
  await lea.send("/theme", { theme: "dark" });
  assert.deepEqual(await pressed(), ["dark"]);
  assert.deepEqual(await pressed({ name: "" }), ["dark"]);
  await lea.send("/theme", { theme: '"><script>' });
  assert.equal(await worn(), "auto");
  lea.jar.set("theme", "%22%3E%3Cscript%3E");
  assert.equal(await worn(), "auto");

  const back = async (referer: string) => (await lea.send("/theme", { theme: "dark" }, { referer })).location;
  assert.equal(await back("http://localhost/ia?a=1"), "http://localhost/ia?a=1");
  for (const other of ["https://pirate.fr/", "http://localhost.pirate.fr/", "https://localhost/", "ftp://localhost/", "//pirate.fr", ""]) assert.equal(await back(other), "/", other);
});

test("anyone can go back to the old design and return", async () => {
  const { visitor } = setup();
  const lea = visitor();
  const wears = async (path: string) => /href="(\/classic)?\/style\.css/.exec((await lea.send(path)).body)?.[1] ?? "new";
  assert.equal(await wears("/"), "new");
  assert.equal((await lea.send("/allure", { allure: "ancienne" }, { referer: "http://localhost/ia" })).location, "http://localhost/ia");
  for (const path of ["/", "/connexion", "/nulle-part"]) assert.equal(await wears(path), "/classic", path);
  assert.match((await lea.send("/")).body, /Nouveau thème/);
  await lea.send("/allure", { allure: "nouille" });
  assert.equal(await wears("/"), "new");
  await lea.send("/allure", { allure: '"><script>' });
  assert.equal(await wears("/"), "new");
});

test("a picture that cannot be used is explained, and nothing is added", async () => {
  const { visitor, store } = setup();
  const zoe = visitor();
  await zoe.join("Zoé");
  const add = (image: File, title = "Appli") => zoe.send("/ajouter", { url: "zoe.fr", title, image });
  for (const [image, reason] of [
    [picture("<svg onload=alert(1)>", ""), /Choisis une image PNG, JPEG ou WebP/],
    [picture("casse"), /n&#39;a pas pu être lue|n'a pas pu être lue/],
    [picture("x".repeat(8 * 1024 * 1024)), /dépasse 8\sMo/],
  ] as const) {
    const reply = await add(image);
    assert.equal(reply.status, 400);
    assert.match(reply.body, reason);
    assert.match(reply.body, /value="Appli"/);
  }
  assert.match((await add(picture("un"), "")).body, /Choisis-les à nouveau/);
  assert.equal((await add(picture("x".repeat(25 * 1024 * 1024)))).status, 413);
  assert.equal((await visitor().send("/ajouter", { url: "a.fr", title: "A", image: picture("x".repeat(100_000)) })).status, 413, "only accepted people may send pictures");
  assert.equal(store.projects().length, 0);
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
  await admin.signIn(`Prof||${ADMIN}`);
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

test("the same Google account is the same person everywhere; the same first name is not", async () => {
  const { visitor, store } = setup();
  const [laptop, phone, namesake] = [visitor(), visitor(), visitor()];
  await laptop.join("Zoé|Martin|zoe@exemple.fr");
  await laptop.send("/ajouter", { url: "a.fr", title: "A" });
  assert.equal((await phone.signIn("Zoé|Martin|zoe@exemple.fr", "/ajouter")).location, "/ajouter");
  assert.equal((await phone.send("/projet/1/modifier")).status, 200);

  await namesake.join("zoe|Durand|autre@exemple.fr");
  assert.equal((await namesake.send("/projet/1/modifier")).status, 404);
  assert.equal((await namesake.send("/projet/1/retirer", {})).status, 404);
  assert.equal((await namesake.send("/projet/1/version", { name: "9", changes: "Faux" })).status, 404);
  await visitor().join("Zoé|Dupont|encore@exemple.fr");
  assert.deepEqual(store.members().map(({ name }) => name).reverse(), ["Zoé M.", "zoe Dur.", "Zoé Dup."]);
});

test("two people with the same first name are told apart everywhere, but only once both are accepted", async () => {
  const { visitor, store } = setup();
  const [zoe, namesake, admin] = [visitor(), visitor(), visitor()];
  await admin.signIn(`Prof||${ADMIN}`);
  await zoe.join("Zoé|Martin|zoe@exemple.fr");
  await zoe.send("/ajouter", { url: "a.fr", title: "A" });
  await namesake.signIn("Zoé|Durand|autre@exemple.fr");
  assert.equal(store.project(1)?.author, "Zoé", "a request changes nothing for the class");
  assert.match((await admin.send("/personnes")).body, /<strong>Zoé Durand<\/strong> <span>affiché «\u00a0Zoé D\.\u00a0»/);

  await admin.send("/personnes/3/accepter", {});
  await namesake.send("/ajouter", { url: "b.fr", title: "B" });
  assert.deepEqual(store.projects().map(({ author }) => author).sort(), ["Zoé D.", "Zoé M."]);
  const home = (await zoe.send("/")).body;
  assert.match(home, /<a class="me" href="\/moi" aria-label="Zoé M\., ton compte">Zoé M\.<\/a>/);
  assert.match(home, /data-search="Zoé D\."/);
  assert.doesNotMatch(home, /Martin|Durand/);
  assert.match((await zoe.send("/ajouter", { url: "b.fr", title: "C" })).body, /Déjà ajouté : « B », par Zoé D\./);

  await admin.send("/personnes/3/refuser", {});
  assert.equal(store.project(1)?.author, "Zoé M.", "the projects of the other one are still there");
  await admin.send("/projet/2/retirer", {});
  assert.equal(store.project(1)?.author, "Zoé");
});

test("the admin accepts, refuses and removes people; nobody else can", async () => {
  const { visitor, store } = setup();
  const [admin, tom, lea] = [visitor(), visitor(), visitor()];
  assert.equal((await admin.signIn(`Prof||${ADMIN}`, "/ajouter")).location, "/ajouter", "the admin waits for nobody");
  await tom.signIn("Tom|Petit|tom@exemple.fr");
  await lea.signIn("Léa");
  const [prof, tomId, leaId] = [1, 2, 3];

  for (const outsider of [tom, visitor()]) {
    assert.equal((await outsider.send("/personnes")).status, 404);
    assert.equal((await outsider.send(`/personnes/${tomId}/accepter`, {})).status, 404);
  }
  assert.doesNotMatch((await visitor().send("/")).body, /tom@exemple\.fr|Petit/);

  const page = (await admin.send("/personnes")).body;
  assert.match(page, /<strong>Tom Petit<\/strong>/);
  assert.match(page, /tom@exemple\.fr/);
  assert.match(page, /<mark aria-label="2 demandes">2<\/mark>/);

  await admin.send(`/personnes/${tomId}/accepter`, {});
  await admin.send(`/personnes/${leaId}/refuser`, {});
  assert.equal((await tom.send("/ajouter", { url: "tom.fr", title: "De Tom" })).location, "/?fait=ajoute#projet-1");
  assert.equal((await lea.send("/ajouter")).status, 302);
  assert.equal((await lea.signIn("Léa")).location, "/connexion", "signing in again is not a new request");
  assert.equal(store.countWaiting(), 0);
  assert.equal((await tom.send("/personnes")).status, 404, "being accepted does not make an admin");

  await admin.send(`/personnes/${tomId}/refuser`, {});
  assert.equal((await tom.send("/projet/1/modifier")).status, 404, "removing someone takes effect at once");
  assert.match((await visitor().send("/")).body, /De Tom/);

  assert.equal((await admin.send(`/personnes/${prof}/refuser`, {})).status, 404, "the admin cannot lock themselves out");
  assert.equal((await admin.send("/personnes")).status, 200);
});

test("the admin is told about each request once, on the browsers they chose", async () => {
  const { visitor, phone, store } = setup();
  const [admin, tom] = [visitor(), visitor()];
  await admin.signIn(`Prof||${ADMIN}`);
  await tom.join("Tom");
  assert.equal((await tom.send("/personnes/alertes", { ...browser("tom"), suivre: "oui" })).status, 404);
  assert.deepEqual(JSON.parse((await admin.send("/personnes/alertes", { ...browser("prof"), suivre: "oui" })).body), { projets: [], alertes: true });

  const lea = visitor();
  await lea.signIn("Léa|Blanc|lea@exemple.fr");
  await lea.signIn("Léa|Blanc|lea@exemple.fr");
  await admin.signIn(`Prof||${ADMIN}`);
  await settle();
  assert.deepEqual(phone.sent, [{ to: "prof", title: "Léa Blanc veut rejoindre Noodle", body: "lea@exemple.fr", url: "/personnes", tag: "demande-3" }]);

  assert.deepEqual(JSON.parse((await admin.send("/personnes/alertes", { ...browser("prof"), suivre: "non" })).body), { projets: [], alertes: false });
  await visitor().signIn("Max");
  await settle();
  assert.equal(phone.sent.length, 1);
  assert.equal(store.alertDevices(1).length, 0);
});

test("whoever waits can be told once that they are accepted", async () => {
  const { visitor, phone, store, stop, restart } = setup();
  const [admin, lea, max, ines] = [visitor(), visitor(), visitor(), visitor()];
  await admin.signIn(`Prof||${ADMIN}`);
  await admin.send("/personnes/alertes", { ...browser("prof"), suivre: "oui" });
  assert.equal((await visitor().send("/connexion/alertes", { ...browser("x"), suivre: "oui" })).status, 403);
  await lea.signIn("Léa");
  await max.signIn("Max");
  await ines.signIn("Inès");
  await settle();
  phone.sent.length = 0;
  for (const [person, name] of [[lea, "lea"], [max, "max"], [ines, "ines"]] as const) {
    assert.deepEqual(JSON.parse((await person.send("/connexion/alertes", { ...browser(name), suivre: "oui" })).body), { projets: [], alertes: true });
  }

  await admin.send("/personnes/3/refuser", {});
  await admin.send("/personnes/2/accepter", {});
  await settle();
  assert.deepEqual(phone.sent, [{ to: "lea", title: "Noodle : ta demande est acceptée", body: "Tu peux maintenant ajouter ton projet.", url: "/ajouter", tag: "acceptee-2" }]);
  assert.equal(store.alertDevices(2).length, 0, "nothing is kept once they know");
  assert.equal((await lea.send("/connexion/alertes", { ...browser("lea"), suivre: "oui" })).status, 409);
  assert.equal((await max.send("/connexion/alertes", { ...browser("max"), suivre: "oui" })).status, 403);

  await admin.send("/personnes/2/refuser", {});
  await admin.send("/personnes/2/accepter", {});
  await settle();
  assert.equal(phone.sent.length, 1);

  phone.answers = ["failed"];
  await admin.send("/personnes/4/accepter", {});
  stop();
  await settle();
  assert.equal(phone.sent.length, 1);
  restart();
  await settle();
  assert.deepEqual(phone.sent.map(({ to }) => to), ["lea", "ines"], "a restart does not lose it, and does not alert the admin");
  assert.equal(store.alertDevices(1).length, 1);
});

test("the code of a project is offered to everybody, and its author is told when others cannot open it", async () => {
  const { visitor, store, web } = setup();
  const [zoe, admin] = [visitor(), visitor()];
  await zoe.join("Zoé");
  await admin.signIn(`Prof||${ADMIN}`);
  assert.deepEqual(JSON.parse((await zoe.send("/depot", { url: "github.com/zoe/jeu" })).body), { ouvert: true });
  web.reply = null;
  assert.deepEqual(JSON.parse((await zoe.send("/depot", { url: "github.com/zoe/jeu" })).body), { ouvert: false });
  web.repo = null;
  assert.deepEqual(JSON.parse((await zoe.send("/depot", { url: "github.com/zoe/jeu" })).body), { ouvert: null }, "nothing is said against a repository that was not opened");
  assert.equal((await zoe.send("/depot", { url: "localhost:3000" })).status, 400);
  assert.equal((await visitor().send("/depot", { url: "github.com/zoe/jeu" })).status, 403);

  await zoe.send("/ajouter", { url: "demo.fr", title: "Jeu" });
  assert.match((await zoe.send("/")).body, /href="\/projet\/1\/modifier#codeUrl">Ajouter le dépôt/);
  for (const other of [admin, visitor()]) assert.doesNotMatch((await other.send("/")).body, /Ajouter le dépôt/);
  await zoe.send("/projet/1/modifier", { url: "demo.fr", title: "Jeu", codeUrl: "github.com/zoe/jeu" });
  assert.equal(store.project(1)?.codeUrl, "https://github.com/zoe/jeu");
  assert.match((await visitor().send("/")).body, /class="code" data-forge="github" href="https:\/\/github\.com\/zoe\/jeu"/);
  assert.doesNotMatch((await zoe.send("/")).body, /Ajouter le dépôt/);
});

test("a sign-in only counts in the browser that started it", async () => {
  const { visitor, store } = setup();
  const [tom, pirate] = [visitor(), visitor()];
  const started = new URL((await pirate.send("/connexion/google")).location ?? "").searchParams.get("state");
  const back = `/connexion/retour?${new URLSearchParams({ code: "Pirate", state: started ?? "" })}`;
  assert.equal((await tom.send(back)).status, 400, "a link prepared by someone else signs nobody in");
  await tom.send("/connexion/google");
  assert.equal((await tom.send(back)).status, 400);
  assert.equal((await tom.send("/connexion/retour?code=Tom")).status, 400);
  assert.equal(store.members().length, 0);

  await tom.send("/connexion/google");
  const cancelled = new URL((await tom.send("/connexion/google")).location ?? "").searchParams.get("state");
  assert.match((await tom.send(`/connexion/retour?error=access_denied&state=${cancelled}`)).body, /a été annulée/);

  assert.equal((await pirate.send(back)).location, "/connexion");
  assert.equal((await pirate.send(back)).location, "/connexion", "going back to a used address is harmless");
  assert.equal((await visitor().send("/connexion/google?suite=https://pirate.fr")).status, 302);
  assert.equal((await tom.signIn("Tom", "https://pirate.fr")).location, "/connexion");
  store.decide(2, "accepted");
  assert.equal((await tom.signIn("Tom", "https://pirate.fr")).location, "/");
});

test("requests cannot fill the disk", async () => {
  const { visitor, store } = setup();
  for (let i = 0; i < 200; i++) store.signIn({ googleId: `g${i}`, email: `${i}@exemple.fr`, name: `N${i}`, familyName: "" }, false, 0);
  assert.equal((await visitor().signIn("Tom")).status, 503);
  assert.equal((await visitor().signIn(`Prof||${ADMIN}`)).location, "/");
});

test("one network cannot take the place of every browser", async () => {
  const { visitor, store, clock } = await withProject();
  const from = (address: string) => ({ "x-forwarded-for": `1.2.3.4, ${address}` });
  const follow = (name: string, address: string, suivre = "oui") => visitor().send("/abonnements", { ...browser(name), projet: "1", suivre }, from(address));
  for (let i = 0; i < 100; i++) assert.equal((await follow(`n${i}`, "9.9.9.9")).status, 200);
  assert.equal((await follow("un-de-trop", "9.9.9.9")).status, 429);
  assert.equal((await follow("n1", "9.9.9.9")).status, 200, "a browser that is already there is not a new one");
  assert.equal((await follow("n1", "9.9.9.9", "non")).status, 200);
  assert.equal((await follow("ailleurs", "8.8.8.8")).status, 200);
  assert.equal(store.followers(1).length, 100);
  clock.now += 61 * MINUTE;
  assert.equal((await follow("un-de-trop", "9.9.9.9")).status, 200);
});

test("knowing the address of a browser is not enough to change its notifications", async () => {
  const { visitor, store } = await withProject();
  const mine = browser("lea");
  const stolen = { ...mine, auth: Buffer.alloc(16, "x").toString("base64url") };
  const prof = visitor();
  await prof.signIn(`Prof||${ADMIN}`);
  await visitor().send("/abonnements", { ...mine, projet: "1", suivre: "oui" });
  await prof.send("/personnes/alertes", { ...mine, suivre: "oui" });
  const ines = visitor();
  await ines.signIn("Inès");
  for (const suivre of ["oui", "non"]) {
    assert.equal((await visitor().send("/abonnements", { ...stolen, projet: "1", suivre })).status, 403);
    assert.equal((await ines.send("/connexion/alertes", { ...stolen, suivre })).status, 403);
  }
  for (const form of [stolen, { endpoint: mine.endpoint }]) assert.deepEqual(JSON.parse((await visitor().send("/abonnements/liste", form)).body), { projets: [], alertes: false });
  assert.deepEqual(store.followers(1).map(({ auth }) => auth), [mine.auth]);
  assert.equal(store.alerted(mine.endpoint), true);
});

test("the admin can still be told about requests when every other place is taken", async () => {
  const { visitor, store } = await withProject();
  for (let i = 0; i < 5000; i++) store.follow({ ...browser(`n${i}`) }, 1, 0);
  assert.equal((await visitor().send("/abonnements", { ...browser("lea"), projet: "1", suivre: "oui" })).status, 503);
  const prof = visitor();
  await prof.signIn(`Prof||${ADMIN}`);
  assert.equal((await prof.send("/personnes/alertes", { ...browser("prof"), suivre: "oui" })).status, 200);
});

function pauseIn(web: ReturnType<typeof setup>["web"]) {
  let resume = () => {};
  web.hold = new Promise((done) => (resume = done));
  return { started: new Promise<void>((done) => (web.converting = done)), resume };
}

test("while a picture is being read, what others change is not lost", async () => {
  const { visitor, store, web, clock } = setup();
  const [zoe, tom] = [visitor(), visitor()];
  await zoe.join("Zoé");
  await tom.join("Tom");
  for (let i = 1; i < 100; i++) store.add({ url: `https://${i}.fr/`, title: `${i}`, description: "", madeWith: "", partners: "", details: "", codeUrl: "", tags: ["avant"] }, 1, clock.now);
  const slow = pauseIn(web);
  const adding = zoe.send("/ajouter", { url: "lent.fr", title: "Lent", image: picture("un") });
  await slow.started;
  assert.equal((await zoe.send("/ajouter", { url: "rapide.fr", title: "Rapide" })).status, 303);
  slow.resume();
  assert.match((await adding).body, /Tu as déjà 100 projets ici/);
  assert.equal(store.countProjectsOf(1), 100);

  store.setTeam(1, [2]);
  store.joinTeam(1, 2);
  const edit = pauseIn(web);
  const editing = tom.send("/projet/1/modifier", { url: "1.fr", title: "De Tom", image: picture("deux") });
  await edit.started;
  await zoe.send("/projet/1/modifier", { url: "1.fr", title: "De Zoé", tags: "après" });
  store.leaveTeam(1, 2);
  edit.resume();
  assert.equal((await editing).status, 404, "whoever left the team meanwhile changes nothing");
  assert.deepEqual([store.project(1)?.title, store.project(1)?.tags], ["De Zoé", ["après"]]);

  const own = pauseIn(web);
  const saving = zoe.send("/projet/1/modifier", { url: "1.fr", title: "Encore", image: picture("trois") });
  await own.started;
  await zoe.send("/projet/1/modifier", { url: "1.fr", title: "Entre-temps", tags: "gardé" });
  own.resume();
  assert.equal((await saving).status, 303);
  assert.deepEqual([store.project(1)?.title, store.project(1)?.tags], ["Encore", ["gardé"]]);
});

test("pictures sent all at once cannot fill the memory", async () => {
  const { visitor, web } = setup();
  const people = [visitor(), visitor()];
  await people[0]?.join("Zoé");
  await people[1]?.join("Tom");
  const all = pauseIn(web);
  const large = () => picture("x".repeat(40_000));
  const sending = Array.from({ length: 6 }, (_, i) => people[i % 2]?.send("/ajouter", { url: `${i}.fr`, title: "A", image: large() }));
  await all.started;
  await settle();
  const extra = await people[0]?.send("/ajouter", { url: "trop.fr", title: "A", image: large() });
  assert.equal(extra?.status, 503);
  assert.match(extra?.body ?? "", /réessaie dans une minute/);
  assert.equal((await people[0]?.send("/ajouter", { url: "sans-image.fr", title: "A" }, { "content-length": "27" }))?.status, 303, "text still goes through");
  all.resume();
  for (const one of await Promise.all(sending)) assert.equal(one?.status, 303);
  assert.equal((await people[0]?.send("/ajouter", { url: "ensuite.fr", title: "A", image: large() }))?.status, 303);
  for (let i = 4; i < 30; i++) await people[0]?.send("/ajouter", { url: `n${i}.fr`, title: "", image: large() });
  assert.match((await people[0]?.send("/ajouter", { url: "encore.fr", title: "A", image: large() }))?.body ?? "", /beaucoup d(&#39;|')images d(&#39;|')un coup/);
});

test("a picture sent while its project is being removed is not kept online", async () => {
  const { visitor, store, web, shotsDir } = setup();
  const zoe = visitor();
  await zoe.join("Zoé");
  await zoe.send("/ajouter", { url: "a.fr", title: "A", image: picture("un") });
  await settle();
  const [own = ""] = addressesOf(store);
  assert.equal((await zoe.send(own)).headers.get("cache-control"), "public, max-age=31536000, immutable");
  const kept: Record<string, string | null> = {};
  const current = `?v=${store.project(1)?.shotAt}`;
  for (const version of ["", "?v=1", current]) kept[version] = (await zoe.send(`/apercus/1${version}`)).headers.get("cache-control");
  const removed = pauseIn(web);
  const sending = zoe.send("/projet/1/modifier", { url: "a.fr", title: "A", image: picture("deux") });
  await removed.started;
  await zoe.send("/projet/1/retirer", {});
  removed.resume();
  assert.equal((await sending).status, 404);
  assert.deepEqual(readdirSync(shotsDir), []);
  const left = pauseIn(web);
  const adding = zoe.send("/ajouter", { url: "b.fr", title: "B", image: picture("trois") });
  await left.started;
  await zoe.send("/quitter", {});
  left.resume();
  assert.equal((await adding).location, "/connexion", "signing out also stops what is still being sent");
  assert.equal(store.projects().length, 0);
  for (const [version, cache] of [["", "no-cache"], ["?v=1", "no-cache"], [current, "public, max-age=31536000, immutable"]]) assert.equal(kept[version ?? ""], cache);
  for (const path of ["/apercus/1", own]) assert.equal((await zoe.send(path)).status, 404);
});

test("a strange cookie does not break the page", async () => {
  const { visitor } = await withProject();
  for (const visites of ["1.-1e20", "1e300.1e300", "x", "NaN.NaN", "-5.5"]) {
    const someone = visitor();
    someone.jar.set("visites", visites);
    assert.equal((await someone.send("/")).status, 200, visites);
  }
});

test("online, the session only belongs to this address, and forms come from it over https", async () => {
  const { visitor, store } = setup();
  const online = { "x-forwarded-proto": "https" };
  const zoe = visitor();
  const google = new URL((await zoe.send("/connexion/google", undefined, online)).location ?? "");
  assert.deepEqual([...zoe.jar.keys()], ["__Host-connexion"]);
  const back = await zoe.send(`/connexion/retour?${new URLSearchParams({ code: "Zoé", state: google.searchParams.get("state") ?? "" })}`, undefined, online);
  store.decide(1, "accepted");
  assert.deepEqual([zoe.jar.has("__Host-session"), zoe.jar.has("session")], [true, false]);
  const [line = ""] = back.headers.getSetCookie().filter((cookie) => cookie.startsWith("__Host-session="));
  for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) assert.ok(line.split("; ").includes(flag), flag);
  assert.equal((await zoe.send("/moi", undefined, online)).status, 200);
  assert.equal((await zoe.send("/moi", { name: "Zo" }, { ...online, origin: "http://localhost" })).status, 403);
  assert.equal((await zoe.send("/moi", { name: "Zo" }, { ...online, origin: "https://localhost" })).status, 303);
  await zoe.send("/quitter", {}, online);
  assert.equal(zoe.jar.has("__Host-session"), false);
});

test("one person cannot keep the preview browser for themselves", async () => {
  const { visitor, store, clock, web } = setup();
  const [zoe, tom] = [visitor(), visitor()];
  await zoe.join("Zoé");
  await tom.join("Tom");
  await zoe.send("/ajouter", { url: "a.fr", title: "A" });
  for (let i = 0; i < 39; i++) assert.equal((await zoe.send("/lire", { url: `${i}.fr` })).status, 200);
  assert.equal((await zoe.send("/lire", { url: "trop.fr" })).status, 429);
  assert.equal((await zoe.send("/depot", { url: "github.com/zoe/a" })).status, 429);
  assert.equal((await zoe.send("/projet/1/apercu", {})).status, 429);
  assert.match((await zoe.send("/ajouter", { url: "trop.fr", title: "Trop" })).body, /beaucoup d&#39;aperçus/);
  assert.equal(store.projects().length, 1);
  assert.equal((await zoe.send("/projet/1/modifier", { url: "a.fr", title: "Autre titre" })).status, 303, "a change that opens nothing is not counted");
  const visits = web.visits;
  assert.equal((await zoe.send("/projet/1/version", { name: "2", changes: "Mieux" })).status, 303);
  assert.equal(web.visits, visits, "a version is announced all the same, without a new picture");
  assert.equal((await zoe.send("/projet/1/modifier", { url: "a.fr", title: "A", codeUrl: "github.com/zoe/a" })).status, 303, "nor is the address of its code");
  web.known.add("https://vu.fr");
  assert.equal((await zoe.send("/lire", { url: "vu.fr" })).status, 200, "nor a site already seen");
  assert.equal((await zoe.send("/ajouter", { url: "vu.fr", title: "Vu" })).status, 303);
  assert.equal((await tom.send("/lire", { url: "tom.fr" })).status, 200);
  clock.now += 11 * MINUTE;
  assert.equal((await zoe.send("/lire", { url: "trop.fr" })).status, 200);
});

test("signing out ends the session, even for someone who copied its cookie", async () => {
  const { visitor, clock } = setup();
  const [zoe, thief, phone] = [visitor(), visitor(), visitor()];
  await zoe.join("Zoé");
  await phone.signIn("Zoé");
  thief.jar.set("session", zoe.jar.get("session") ?? "");
  assert.equal((await thief.send("/moi")).status, 200);
  await zoe.send("/quitter", {});
  assert.equal((await thief.send("/moi")).location, "/connexion?suite=/moi");
  assert.equal((await phone.send("/moi")).status, 200, "the other devices stay signed in");
  clock.now += 366 * 24 * 60 * MINUTE;
  assert.equal((await phone.send("/moi")).location, "/connexion?suite=/moi");
});

test("a preview that stops the site is given up after a few starts", async () => {
  const { visitor, store, web, restart } = setup();
  web.reply = new Promise(() => {});
  const zoe = visitor();
  await zoe.join("Zoé");
  await zoe.send("/ajouter", { url: "a.fr", title: "A" });
  for (let i = 0; i < 2; i++) restart();
  assert.equal(store.pendingShots().length, 1);
  for (let i = 0; i < 2; i++) restart();
  assert.equal(store.pendingShots().length, 0);
});

test("a preview that waits for its turn is not counted as a try", async () => {
  const { visitor, store, web, restart } = setup();
  web.reply = new Promise(() => {});
  web.full = true;
  const zoe = visitor();
  await zoe.join("Zoé");
  await zoe.send("/ajouter", { url: "a.fr", title: "A" });
  for (let i = 0; i < 6; i++) restart();
  assert.equal(store.pendingShots().length, 1);
});

test("the newest preview wins, and one of another site is not kept", async () => {
  const { visitor, store, web, shotsDir } = setup();
  const zoe = visitor();
  await zoe.join("Zoé");
  const seen = (image: string, media: Visit["media"] = []) => ({ title: "", description: "", image: Buffer.from(image), media });
  web.reply = seen("premier", [{ image: Buffer.from("GIF8"), type: "gif", video: "" }]);
  await zoe.send("/ajouter", { url: "a.fr", title: "A", image: picture("mienne") });
  await settle();
  const ends: ((visit: Visit | null) => void)[] = [];
  const refresh = async () => {
    web.reply = new Promise((done) => ends.push(done));
    await zoe.send("/projet/1/apercu", {});
  };
  const shown = async () => (await zoe.send("/apercus/1")).body;
  await refresh();
  await refresh();
  ends[0]?.(seen("ancien"));
  await settle();
  assert.deepEqual([await shown(), store.pendingShots().length], ["premier", 1], "the newest is still being taken");
  ends[1]?.(seen("nouveau"));
  await settle();
  assert.deepEqual([await shown(), store.pendingShots().length], ["nouveau", 0]);
  await refresh();
  await refresh();
  ends[3]?.(seen("dernier"));
  await settle();
  ends[2]?.(seen("trop tard"));
  await settle();
  assert.equal(await shown(), "dernier");

  web.reply = null;
  await zoe.send("/projet/1/modifier", { url: "a.fr", title: "Titre" });
  assert.equal(await shown(), "dernier");
  await zoe.send("/projet/1/modifier", { url: "autre.fr", title: "Titre" });
  await settle();
  assert.deepEqual([store.project(1)?.shotAt, store.project(1)?.media, store.pendingShots().length], [null, [], 0]);
  assert.equal((await zoe.send("/apercus/1")).status, 404);
  assert.equal((await zoe.send(addressesOf(store)[0] ?? "")).body, "converti mienne", "the picture someone chose stays");
  assert.equal(picturesIn(shotsDir).length, 1);
});

test("a picture that cannot be written is said, and the project is kept", async () => {
  const { visitor, store, shotsDir } = setup();
  const zoe = visitor();
  await zoe.join("Zoé");
  await zoe.send("/ajouter", { url: "a.fr", title: "A", image: picture("un") });
  await settle();
  const before = store.project(1)?.ownImages;
  renameSync(shotsDir, `${shotsDir}-ailleurs`);
  const reply = await zoe.send("/projet/1/modifier", { url: "a.fr", title: "Changé", image: picture("deux") });
  renameSync(`${shotsDir}-ailleurs`, shotsDir);
  assert.equal(reply.location, "/?fait=sans-image#projet-1");
  assert.match((await zoe.send("/?fait=sans-image")).body, /Ton projet est enregistré, mais pas tes images/);
  assert.deepEqual([store.project(1)?.title, store.project(1)?.ownImages], ["Changé", before]);
  assert.equal((await zoe.send(addressesOf(store)[0] ?? "")).body, "converti un");
});

test("a link that is too long is refused, not cut", async () => {
  const { visitor, store } = setup();
  const zoe = visitor();
  await zoe.join("Zoé");
  const long = `a.fr/${"x".repeat(2500)}`;
  for (const link of [{ url: long, codeUrl: "" }, { url: "a.fr", codeUrl: long }]) assert.match((await zoe.send("/ajouter", { title: "A", ...link })).body, /trop longue/);
  assert.equal(store.projects().length, 0);
});

test("a notice is one of ours, and pages with a name are not kept by caches", async () => {
  const { visitor } = setup();
  const zoe = visitor();
  await zoe.join("Zoé");
  for (const fait of ["constructor", "__proto__", "toString", "<b>"]) assert.doesNotMatch((await zoe.send(`/moi?fait=${fait}`)).body, /class="notice"/, fait);
  assert.match((await zoe.send("/moi?fait=nom")).body, /class="notice"/);
  for (const path of ["/", "/moi", "/ia", "/ajouter", "/connexion", "/connexion/google", "/introuvable"]) assert.equal((await zoe.send(path)).headers.get("cache-control"), "no-store", path);
  assert.match((await zoe.send("/")).headers.get("strict-transport-security") ?? "", /^max-age=\d{8}$/);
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
  assert.match(back, /<mark>1 nouveau<\/mark> depuis le 22 décembre/);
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

test("forged sessions and foreign forms are refused", async () => {
  const { visitor, store } = setup();
  const forged = visitor();
  const zoe = visitor();
  await zoe.join("Zoé");
  for (const session of ["1", "1.admin", "1.membre"]) {
    forged.jar.set("session", session);
    assert.equal((await forged.send("/ajouter")).status, 302);
  }
  assert.equal((await zoe.send("/ajouter", { url: "a.fr", title: "A" }, { origin: "https://ailleurs.fr" })).status, 403);
  assert.equal((await zoe.send("/ajouter", { url: "a.fr", title: "A" }, { "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal(store.projects().length, 0);
});

test("text typed by classmates is shown as text", async () => {
  const { visitor } = setup();
  const zoe = visitor();
  const nasty = `"><script>alert(1)</script>`;
  const waiting = visitor();
  await waiting.signIn(`${nasty}|${nasty}|<script>@exemple.fr`);
  assert.doesNotMatch((await waiting.send("/connexion")).body, /<script>/);
  await zoe.signIn(`${nasty}|${nasty}|${ADMIN}`);
  await zoe.send("/ajouter", { url: "a.fr/?x=%22%3E<script>", title: nasty, description: nasty, details: `${nasty}\n- ${nasty}`, madeWith: nasty, partners: nasty });
  await zoe.send("/projet/1/version", { name: nasty, changes: nasty });
  for (const path of ["/", "/personnes", "/projet/1/modifier", "/projet/1/version"]) assert.doesNotMatch((await zoe.send(path)).body, /<script>/, path);
});

// --- Versions and notifications -----------------------------------------------------------------------

/** What a browser called `name` sends to follow a project. */
const phoneKeys = createECDH("prime256v1");
const phoneKey = phoneKeys.generateKeys("base64url");

const browser = (name: string) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${name}`,
  p256dh: phoneKey,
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
  assert.deepEqual(await follow("tom"), { projets: [1], alertes: false });
  assert.deepEqual(await follow("tom"), { projets: [1], alertes: false }, "following twice changes nothing");
  await follow("ines");
  await follow("lea", "oui", "2");
  assert.match((await zoe.send("/projet/1/version")).body, /2 personnes qui suivent ce projet recevront/);

  assert.equal((await announce("v2.0", "Un mode sombre\r\n\r\n  Des   scores ")).location, "/?fait=version#projet-1");
  await settle();
  assert.deepEqual(phone.sent.map(({ to }) => to).sort(), ["ines", "tom"]);
  const { to, ...message } = phone.sent[0]!;
  assert.deepEqual(message, { title: "Mon jeu : Version 2.0", body: "Un mode sombre\nDes scores", url: "/?version=1#projet-1", tag: "version-1" });
  assert.match((await visitor().send("/")).body, /<strong>Version 2\.0<\/strong>/);

  assert.deepEqual(await follow("tom", "non"), { projets: [], alertes: false });
  await announce("3");
  await settle();
  assert.deepEqual(phone.sent.slice(2).map(({ to }) => to), ["ines"]);
  assert.deepEqual(JSON.parse((await visitor().send("/abonnements/liste", browser("lea"))).body), { projets: [2], alertes: false });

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
  await follow("inconnu");
  await follow("absent");
  phone.answers = ["gone", "failed", "unknown", "unknown", "sent", "unknown", "sent"];
  await announce("2");
  await settle();
  assert.deepEqual(phone.sent.map(({ to }) => to), ["occupe", "absent"]);
  assert.deepEqual(store.followers(1).map(({ endpoint }) => endpoint), [browser("occupe").endpoint, browser("absent").endpoint], "an address that still does not exist at the last try is forgotten");
  assert.equal(store.versionsToNotify().length, 0);
});

test("whoever stops following while a notification is tried again does not get it", async () => {
  const { follow, announce, phone, store, clock } = await withProject();
  await follow("tom");
  await follow("ines");
  phone.answers = ["failed", "failed"];
  phone.failing = () => {
    store.unfollow(browser("tom").endpoint, 1);
    store.follow(browser("lea"), 1, clock.now);
  };
  await announce("2");
  await settle();
  assert.deepEqual(phone.sent.map(({ to }) => to), ["ines"]);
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
    { endpoint: "https://:secret@fcm.googleapis.com/x" },
    { endpoint: "https://inconnu.push.services.mozilla.com/wpush/v2/x" },
    { p256dh: "trop-court" },
    { p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64url") },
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
  assert.match(page, /<mark>1 mis à jour<\/mark> depuis le 22 décembre/);
  assert.match(page, /class="sticker">Version 2\.0</);
  await zoe.send("/ajouter", { url: "b.fr", title: "B" });
  assert.match((await tom.send("/")).body, /<mark>1 nouveau<\/mark> et <mark>1 mis à jour<\/mark>/);
  assert.doesNotMatch((await visitor().send("/")).body, /class="sticker"/, "nothing is marked on a first visit");
});
