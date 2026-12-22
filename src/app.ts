import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, getSignedCookie, setCookie, setSignedCookie } from "hono/cookie";
import { etag } from "hono/etag";
import { secureHeaders } from "hono/secure-headers";
import type { Converter, Visit, Visitor } from "./browser.ts";
import { type Device, type Member, madeBy, type Project, type ProjectInput, type Store, type VersionInput } from "./db.ts";
import { newAttempt, type SignIn } from "./google.ts";
import { createLimit } from "./limits.ts";
import { domainOf, MAX_LINK, parseLink } from "./links.ts";
import { type Actions, createMcp } from "./mcp.ts";
import { imageType, type MediaInfo } from "./media.ts";
import { createOAuth, isApp } from "./oauth.ts";
import { type Message, type Push, readDevice } from "./push.ts";
import { countTags, readTags } from "./tags.ts";
import { accountPage, aiPage, consentPage, decisionPage, type FieldErrors, gallery, layout, messagePage, peoplePage, projectForm, type Session, signInPage, slidesOf, type Team, themeOf, versionForm, versionLabel } from "./views.ts";

export type Config = {
  siteName: string;
  className: string;
  siteUrl: string;
  adminEmail: string;
  shotsDir: string;
};

type Env = { Variables: { ticket: string; person: Member | null; session: Session | null; leadsTo: string | undefined } };

const YEAR = 365 * 24 * 3600;
/** A visit ends after half an hour without opening the gallery. */
const VISIT_GAP = 30 * 60_000;
const TEN_MINUTES = 600;
const MAX_NEXT = 2700;
const MAX_BODY = 32 * 1024;
const MAX_IMAGE = 8 * 1024 * 1024;
const TAKES_IMAGE = /^\/(ajouter|projet\/\d+\/modifier)$/;
const MAX_WAITING = 200;
/** Notifications sent at the same time. */
const PUSH_BATCH = 20;
const HOUR = 3_600_000;
const MAX_VISITS = 40;
const MAX_ANNOUNCED = 5;
const MAX_BROWSERS = 100;
const MAX_UPLOADS = 30;
const MAX_PROJECTS = 100;
const MAX_UPLOADING = 20;
const TOO_MANY_VISITS = "Tu as demandé beaucoup d'aperçus d'un coup. Réessaie dans dix minutes.";
const OTHER_KEYS = "Ce navigateur s'est déjà abonné avec d'autres clés. Recharge la page et réessaie.";
const TOO_MANY_BROWSERS = "Trop de navigateurs se sont abonnés depuis ton réseau. Réessaie dans une heure.";

const NOTICES = new Map(Object.entries({
  ajoute: "Ton projet est ajouté.",
  modifie: "Projet modifié.",
  retire: "Projet retiré.",
  apercu: "L'aperçu va être refait.",
  image: "Ton image est retirée.",
  version: "Nouvelle version annoncée.",
  rejoint: "Tu fais maintenant partie du projet.",
  quitte: "C'est noté, tu ne fais pas partie de ce projet.",
  nom: "Ton prénom est changé.",
  "sans-image": "Ton projet est enregistré, mais pas ton image : on n'a pas pu la garder. Modifie ton projet pour la renvoyer.",
}));

const EMPTY: ProjectInput = { url: "", title: "", description: "", madeWith: "", partners: "", codeUrl: "", tags: [] };

function sameText(given: string, expected: string): boolean {
  const [a, b] = [Buffer.from(given), Buffer.from(expected)];
  return b.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export function createApp(options: {
  store: Store;
  visit: Visitor;
  isKnown: (url: string) => boolean;
  opens: (url: string, by?: number) => Promise<boolean | null>;
  convert: Converter;
  signIn: SignIn;
  push: Push;
  /** Public half of the key that signs the notifications. */
  pushKey: string;
  config: Config;
  now?: () => number;
  /** Waits before trying again to reach a push service that did not answer. */
  retryAfter?: number[];
}) {
  const { store, visit, isKnown, opens, convert, signIn, push, pushKey, config, now = Date.now, retryAfter = [10_000, 120_000] } = options;
  mkdirSync(config.shotsDir, { recursive: true });

  const cookieKey = createHmac("sha256", store.secret()).update("google").digest("hex");
  const isAdmin = (member: Member) => config.adminEmail !== "" && member.googleId !== null && member.email === config.adminEmail;
  const adminMember = () => store.members().find(isAdmin);
  const shotPath = (id: number) => join(config.shotsDir, `${id}.jpg`);
  const ownPath = (id: number) => join(config.shotsDir, `${id}-image.jpg`);
  const mediaPath = (id: number, index: number, type: MediaInfo["type"]) => join(config.shotsDir, `${id}-${index}.${type}`);
  async function removePictures(id: number, keep: string[] = []) {
    const names = (await readdir(config.shotsDir)).filter((name) => /^\d+/.exec(name)?.[0] === String(id));
    const paths = names.map((name) => join(config.shotsDir, name)).filter((path) => !keep.includes(path));
    await Promise.all(paths.map((path) => rm(path, { force: true })));
  }
  let stopped = false;
  const mayVisit = createLimit(MAX_VISITS, 10 * 60_000, now);
  const mayOpen = (url: string, memberId: number) => isKnown(url) || mayVisit(memberId);
  const mayAnnounce = createLimit(MAX_ANNOUNCED, 24 * HOUR, now);
  const mayAddBrowser = createLimit(MAX_BROWSERS, HOUR, now);
  const mayUpload = createLimit(MAX_UPLOADS, 10 * 60_000, now);
  const isItself = ({ endpoint, p256dh, auth }: Device) => {
    const known = store.device(endpoint);
    return !known || (sameText(p256dh, known.p256dh) && sameText(auth, known.auth));
  };
  const hasRoom = (c: Context, device: Device) => {
    const from = c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim();
    return !from || !!store.device(device.endpoint) || mayAddBrowser(from);
  };

  const newestShot = new Map<number, symbol>();
  let lastSave: Promise<void> = Promise.resolve();
  async function takeShot(id: number, fresh: boolean): Promise<void> {
    const project = store.project(id);
    if (!project) return;
    const shot = Symbol();
    newestShot.set(id, shot);
    store.shotWanted(id);
    const starting = () => {
      if (!stopped) store.shotStarted(id);
    };
    const result = await visit(project.url, { fresh, by: project.memberId, patient: true, starting }).catch(() => null);
    const saved = lastSave.then(() => (newestShot.get(id) === shot ? saveShot(id, result) : undefined));
    lastSave = saved.catch(() => {}).then(() => {
      if (newestShot.get(id) === shot) newestShot.delete(id);
    });
    return saved;
  }
  async function saveShot(id: number, result: Visit | null): Promise<void> {
    // Interrupted by a shutdown: it stays pending, and is taken again at the next start.
    if (stopped) return;
    const project = store.project(id);
    if (!project) return;
    if (!result && !project.shotAt) await removePictures(id, [ownPath(id)]);
    if (result) {
      const files = result.media.map(({ image, type }, index) => ({ path: mediaPath(id, index, type), image }));
      await Promise.all([{ path: shotPath(id), image: result.image }, ...files].map(({ path, image }) => writeFile(path, image)));
      await removePictures(id, [shotPath(id), ownPath(id), ...files.map(({ path }) => path)]);
    }
    if (stopped) return;
    if (!store.project(id)) return removePictures(id);
    store.shotDone(id, result ? now() : null, result?.media);
  }
  const startShot = (id: number, fresh = false) =>
    void takeShot(id, fresh).catch((error) => {
      console.error(`Preview of project ${id} could not be saved`, error);
      if (!stopped) store.shotDone(id, null);
    });

  async function deliver(recipients: () => Device[] | null, message: Message): Promise<boolean> {
    let waiting = recipients() ?? [];
    for (const delay of [0, ...retryAfter]) {
      if (delay) await new Promise((done) => setTimeout(done, delay).unref());
      const failed: Device[] = [];
      for (let i = 0; i < waiting.length; i += PUSH_BATCH) {
        // Interrupted by a shutdown: it is sent again at the next start. Or announced by mistake, and removed.
        if (stopped) return false;
        const still = recipients()?.map(({ endpoint }) => endpoint);
        if (!still) return false;
        const batch = waiting.slice(i, i + PUSH_BATCH).filter(({ endpoint }) => still.includes(endpoint));
        const results = await Promise.all(batch.map((device) => push(device, message)));
        if (stopped) return false;
        batch.forEach((device, index) => {
          const result = results[index];
          if (result === "gone" || (result === "unknown" && delay === retryAfter.at(-1))) store.forgetDevice(device.endpoint);
          else if (result === "failed" || result === "unknown") failed.push(device);
        });
      }
      waiting = failed;
      if (waiting.length === 0) break;
    }
    return !stopped;
  }

  /** Tells everybody who follows the project. */
  async function notify(versionId: number): Promise<void> {
    const version = store.version(versionId);
    const project = version && store.project(version.projectId);
    if (!project) return;
    const message = {
      title: `${project.title} : ${versionLabel(version.name)}`,
      body: version.changes,
      // The number makes it a new address, so an open tab reloads and shows the version.
      url: `/?version=${version.id}#projet-${project.id}`,
      // If a restart sends it twice, the second one replaces the first.
      tag: `version-${version.id}`,
    };
    if (await deliver(() => (store.version(versionId) ? store.followers(project.id) : null), message)) store.versionNotified(versionId);
  }
  const startNotifying = (versionId: number) =>
    void notify(versionId).catch((error) => console.error(`Notifications for version ${versionId} were not all sent`, error));

  const announceRequest = (member: Member) =>
    void deliver(
      () => (store.member(member.id)?.status === "waiting" ? store.alertDevices(adminMember()?.id ?? 0) : null),
      { title: `${member.fullName} veut rejoindre ${config.siteName}`, body: member.email, url: "/personnes", tag: `demande-${member.id}` },
    ).catch((error) => console.error(`The admin was not told about request ${member.id}`, error));

  const announceAcceptance = (id: number) =>
    void deliver(
      () => (store.member(id)?.status === "accepted" ? store.alertDevices(id) : null),
      { title: `${config.siteName} : ta demande est acceptée`, body: "Tu peux maintenant ajouter ton projet.", url: "/ajouter", tag: `acceptee-${id}` },
    )
      .then((done) => done && store.stopAlertsOf(id))
      .catch((error) => console.error(`Person ${id} was not told about being accepted`, error));

  async function switchAlerts(c: Context<Env>, memberId: number) {
    const body = await c.req.parseBody();
    const device = readDevice(body);
    if (!device) return c.json({ error: "Ce navigateur ne gère pas les notifications. Essaie avec un autre navigateur." }, 400);
    if (!isItself(device)) return c.json({ error: OTHER_KEYS }, 403);
    if (body.suivre !== "oui") store.stopAlerts(device.endpoint);
    else if (!hasRoom(c, device)) return c.json({ error: TOO_MANY_BROWSERS }, 429);
    else if (!store.alert(device, memberId, now())) return c.json({ error: "Trop de navigateurs sont déjà abonnés. Réessaie plus tard ou préviens l'admin." }, 503);
    return c.json({ projets: store.followedBy(device.endpoint), alertes: store.alerted(device.endpoint) });
  }

  const alreadyThere = (project: Project) => `Déjà ajouté : « ${project.title} », par ${project.author}.`;

  const usedTags = () => countTags(store.projects().map(({ tags }) => tags)).map(([tag]) => tag);

  /** Validates the form; `self` is the project being edited, if any. */
  function checkProject(input: Partial<Record<keyof ProjectInput, unknown>>, memberId: number, self?: Project, takenBy = alreadyThere): { values: ProjectInput; errors: FieldErrors } {
    const { tags, error } = input.tags === undefined && self ? { tags: self.tags } : readTags(input.tags, usedTags());
    const values: ProjectInput = {
      url: text(input.url, MAX_LINK + 1),
      title: text(input.title, 80),
      description: text(input.description, 240),
      madeWith: text(input.madeWith, 40),
      partners: text(input.partners, 120),
      codeUrl: text(input.codeUrl, MAX_LINK + 1),
      tags,
    };
    const errors: FieldErrors = error ? { tags: error } : {};
    const link = parseLink(values.url);
    if (link.ok) {
      values.url = link.url;
      const taken = store.projectByUrl(link.url);
      if (taken && taken.id !== self?.id) errors.url = takenBy(taken);
    } else {
      errors.url = link.error;
    }
    if (!values.title) errors.title = "Donne un titre à ton projet.";
    if (values.codeUrl) {
      const code = parseLink(values.codeUrl);
      if (code.ok) values.codeUrl = code.url;
      else errors.codeUrl = code.error;
    }
    if (!self && store.countProjectsOf(memberId) >= MAX_PROJECTS) errors.url = `Tu as déjà ${MAX_PROJECTS} projets ici. Retires-en un pour en ajouter un autre.`;
    if (values.url !== self?.url && !Object.keys(errors).length && !mayOpen(values.url, memberId)) errors.url = TOO_MANY_VISITS;
    return { values, errors };
  }

  function checkVersion(project: Project, input: Partial<Record<keyof VersionInput, unknown>>) {
    // "v2", "Version 2" and "2" are the same version.
    const values = { name: text(input.name, 30).replace(/^v(ersion)?[ .]*(?=\d)/i, ""), changes: lines(input.changes, 400) };
    const errors: Parameters<typeof versionForm>[0]["errors"] = {};
    const same = (name: string) => name.toLowerCase() === values.name.toLowerCase();
    if (!values.name) errors.name = "Donne un numéro ou un nom à cette version.";
    else if (store.versionsOf(project.id).some(({ name }) => same(name))) errors.name = `« ${values.name} » est déjà annoncée.`;
    if (!values.changes) errors.changes = "Dis en quelques mots ce qui change.";
    if (!Object.keys(errors).length && !mayAnnounce(project.id)) errors.name = `${MAX_ANNOUNCED} versions par jour au plus, pour ne pas lasser les personnes qui suivent ton projet.`;
    return { values, errors };
  }

  const actions: Actions = {
    projectsOf: (memberId) =>
      store.projects().filter((project) => madeBy(project, memberId)).map((project) => ({ project, versions: store.versionsOf(project.id) })),
    check: (input, memberId, self) => checkProject(input, memberId, self, () => "Someone already added this address. The person can look for it on the page."),
    add(values, memberId) {
      const id = store.add(values, memberId, now());
      startShot(id);
      return id;
    },
    change(project, values) {
      store.update(project.id, values);
      if (values.url !== project.url) startShot(project.id);
    },
    checkVersion,
    announce(project, values, memberId) {
      const id = store.announce(project.id, values, now());
      startNotifying(id);
      // The site has changed: so has its picture.
      if (mayVisit(memberId)) startShot(project.id, true);
      return id;
    },
    removeVersion: (project, versionId) => store.removeVersion(versionId, project.id),
    refresh(project, memberId) {
      if (!mayVisit(memberId)) return false;
      startShot(project.id, true);
      return true;
    },
    async remove(project) {
      store.remove(project.id);
      await removePictures(project.id);
    },
    opens: async (url, memberId) => (mayVisit(memberId) ? opens(url, memberId) : null),
  };

  const mayUse = (memberId: number) => {
    const member = store.member(memberId);
    return !!member && (member.status === "accepted" || isAdmin(member));
  };
  const oauth = createOAuth({ store, siteUrl: config.siteUrl, mayUse, now });
  const mcp = createMcp({ actions, siteName: config.siteName, siteUrl: config.siteUrl });

  const app = new Hono<Env>();
  const isHttps = (c: Context) =>
    c.req.header("x-forwarded-proto")?.split(",")[0] === "https" || c.req.url.startsWith("https:");
  const cookieOptions = (c: Context) =>
    ({ path: "/", httpOnly: true, sameSite: "Lax", secure: isHttps(c), maxAge: YEAR }) as const;
  const hashOf = (session: string) => createHash("sha256").update(session).digest("hex");
  const originOf = (c: Context) => `${isHttps(c) ? "https" : "http"}://${c.req.header("host")}`;
  const onlyHere = (c: Context) => (isHttps(c) ? "host" : undefined);
  const sessionOf = async (c: Context) => hashOf((await getSignedCookie(c, cookieKey, "session", onlyHere(c))) || "");
  const holderOf = (c: Context<Env>) => store.memberOfSession(c.get("ticket"), now() - YEAR * 1000);
  const isStillIn = (c: Context<Env>) => mayUse(holderOf(c)?.id ?? 0);
  const wornBy = (c: Context) => themeOf(getCookie(c, "theme"));
  const page = (c: Context<Env>, title: string, body: Parameters<typeof layout>[2]["body"], status: 200 | 400 | 404 | 413 | 429 | 503 = 200) => {
    c.header("Cache-Control", "no-store");
    return c.html(
      layout(
        { name: config.siteName, className: config.className, url: config.siteUrl },
        { person: c.get("person"), session: c.get("session"), waiting: c.get("session")?.admin ? store.countWaiting() : 0 },
        { title, path: c.req.path, theme: wornBy(c), body },
      ),
      status,
    );
  };
  const notFound = (c: Context<Env>) =>
    page(c, "Introuvable", messagePage("Cette page n'existe pas.", "Le projet a peut-être été retiré."), 404);

  app.use(async (c, next) => {
    await next();
    if (/^\/(autoriser|connexion)/.test(c.req.path)) {
      c.res.headers.delete("Cross-Origin-Opener-Policy");
      c.res.headers.set("Cache-Control", "no-store");
    }
    const policy = c.res.headers.get("Content-Security-Policy");
    if (c.get("leadsTo") && policy) c.res.headers.set("Content-Security-Policy", policy.replace("form-action 'self'", `form-action 'self' ${c.get("leadsTo")}`));
  });
  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        frameSrc: ["https://www.youtube-nocookie.com", "https://player.vimeo.com"],
      },
      referrerPolicy: "strict-origin-when-cross-origin",
      strictTransportSecurity: "max-age=31536000",
    }),
  );

  app.get("/:file{.+\\.(css|js|png|svg)}", etag());
  app.get("*", serveStatic({ root: "./public", onFound: (_path, c) => c.header("Cache-Control", "no-cache") }));
  app.get(
    "/fonts/archivo.woff2",
    serveStatic({
      path: "./node_modules/@fontsource-variable/archivo/files/archivo-latin-standard-normal.woff2",
      onFound: (_path, c) => c.header("Cache-Control", "public, max-age=604800"),
    }),
  );
  app.get("/sante", (c) => c.text("ok"));
  // Lets phones install the site. iPhones only accept notifications from an installed site.
  app.get("/manifest.webmanifest", (c) =>
    c.body(
      JSON.stringify({
        name: config.siteName,
        short_name: config.siteName,
        lang: "fr",
        start_url: "/",
        display: "standalone",
        background_color: "#121214",
        theme_color: "#121214",
        icons: [
          { src: "/icon-192.png?v=3", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png?v=3", sizes: "512x512", type: "image/png" },
          { src: "/icon-maskable.png?v=3", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      }),
      200,
      { "Content-Type": "application/manifest+json" },
    ),
  );

  for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) app.get(path, (c) => c.json(oauth.aboutResource));
  app.get("/.well-known/oauth-authorization-server", (c) => c.json(oauth.aboutServer));

  app.post("/oauth/inscription", bodyLimit({ maxSize: MAX_BODY }), async (c) => {
    const { status, body } = oauth.register(await c.req.json().catch(() => null));
    return c.json(body, status, { "Cache-Control": "no-store" });
  });

  app.post("/oauth/jeton", bodyLimit({ maxSize: MAX_BODY }), async (c) => {
    const { status, body } = oauth.exchange(textsOf(await c.req.parseBody()));
    return c.json(body, status, { "Cache-Control": "no-store" });
  });

  app.on(["GET", "POST", "DELETE"], "/mcp", (c) => {
    const access = oauth.authenticate(c.req.header("authorization"));
    if (access) return mcp.answer(c.req.raw, access);
    return c.json({ error: "invalid_token", error_description: "Sign in to use this server." }, 401, { "WWW-Authenticate": oauth.challenge });
  });

  // Forms are only accepted from this site's own pages.
  app.use(async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const site = c.req.header("sec-fetch-site");
      const origin = c.req.header("origin");
      const own = site
        ? site === "same-origin" || site === "none"
        : !origin || origin === originOf(c);
      if (!own) return c.text("Requête refusée", 403);
    }
    await next();
  });
  app.use(async (c, next) => {
    c.set("ticket", await sessionOf(c));
    const person = holderOf(c) ?? null;
    const admin = !!person && isAdmin(person);
    c.set("person", person);
    c.set("session", person && (admin || person.status === "accepted") ? { id: person.id, name: person.name, admin } : null);
    await next();
  });

  const textOnly = bodyLimit({ maxSize: MAX_BODY });
  const withImage = bodyLimit({
    maxSize: MAX_IMAGE + MAX_BODY,
    onError: (c) => page(c, "Image trop lourde", messagePage("Cette image est trop lourde.", "Elle ne doit pas dépasser 8\u00a0Mo. Reviens en arrière pour en choisir une plus légère."), 413),
  });
  let uploading = 0;
  app.use(async (c, next) => {
    const isUpload = c.req.method === "POST" && TAKES_IMAGE.test(c.req.path) && Number(c.req.header("content-length") ?? Infinity) > MAX_BODY;
    if (!c.get("session") || !isUpload) return textOnly(c, next);
    if (uploading >= MAX_UPLOADING) return page(c, "Trop d'images", messagePage("Beaucoup d'images arrivent en même temps.", "Reviens en arrière et réessaie dans une minute."), 503);
    uploading++;
    try {
      return await withImage(c, next);
    } finally {
      uploading--;
    }
  });

  app.get("/", (c) => {
    const at = now();
    // "previous.latest": what is new is measured against the previous visit, not the previous page load.
    const [previous, latest] = (getCookie(c, "visites") ?? "").split(".").map(Number).map((time) => (time > 0 && time <= at ? time : 0));
    const lastVisit = latest ? (at - latest > VISIT_GAP ? latest : previous || null) : null;
    setCookie(c, "visites", `${lastVisit ?? 0}.${at}`, cookieOptions(c));
    c.header("Cache-Control", "no-store");
    return page(
      c,
      "",
      gallery({
        projects: store.projects(),
        versions: store.versions(),
        pushKey,
        session: c.get("session"),
        now: at,
        lastVisit,
        invitations: store.invitationsOf(c.get("session")?.id ?? 0),
        notice: NOTICES.get(c.req.query("fait") ?? ""),
      }),
    );
  });

  app.post("/theme", async (c) => {
    const { theme } = await c.req.parseBody();
    const from = c.req.header("referer") ?? "";
    setCookie(c, "theme", themeOf(theme), { ...cookieOptions(c), httpOnly: false });
    return c.redirect(URL.canParse(from) && new URL(from).origin === originOf(c) ? from : "/", 303);
  });

  // --- Joining -----------------------------------------------------------------------------------

  function nextPage(value: unknown): string {
    if (value === "/ajouter" || value === "/ia" || value === "/moi") return value;
    if (typeof value !== "string" || !value.startsWith("/autoriser?") || value.length > MAX_NEXT) return "/";
    const { pathname, search } = new URL(value, config.siteUrl);
    return pathname + search;
  }

  app.get("/connexion", (c) => {
    c.header("Cache-Control", "no-store");
    const next = nextPage(c.req.query("suite"));
    if (c.get("session")) return c.redirect(next);
    const person = c.get("person");
    if (person) return page(c, "Ta demande", decisionPage({ person, pushKey }));
    return page(c, "Se connecter", signInPage({ next }));
  });

  app.get("/connexion/google", async (c) => {
    const attempt = newAttempt();
    const value = [attempt.state, attempt.verifier, Buffer.from(nextPage(c.req.query("suite"))).toString("base64url")].join(".");
    await setSignedCookie(c, "connexion", value, cookieKey, { ...cookieOptions(c), maxAge: TEN_MINUTES, prefix: onlyHere(c) });
    return c.redirect(signIn.address(attempt));
  });

  app.get("/connexion/retour", async (c) => {
    const attempt = await getSignedCookie(c, cookieKey, "connexion", onlyHere(c));
    deleteCookie(c, "connexion", { path: "/", secure: isHttps(c), prefix: onlyHere(c) });
    if (!attempt && c.get("person")) return c.redirect("/connexion");
    const [state = "", verifier = "", coded = ""] = attempt ? attempt.split(".") : [];
    const next = Buffer.from(coded, "base64url").toString();
    const refuse = (error: string, status: 400 | 503 = 400) =>
      page(c, "Se connecter", signInPage({ next: nextPage(next), error }), status);

    if (!sameText(c.req.query("state") ?? "", state)) return refuse("Cette connexion a expiré. Recommence.");
    if (c.req.query("error")) return refuse("La connexion Google a été annulée. Clique ci-dessous si tu veux réessayer.");
    const identity = await signIn.identify({ code: c.req.query("code") ?? "", verifier }).catch((error) => {
      console.error("Google could not be asked who is signing in", error);
      return null;
    });
    if (!identity) return refuse("Impossible de vérifier ton compte Google. Réessaie dans un instant.");

    const admin = config.adminEmail !== "" && identity.email === config.adminEmail;
    const known = store.memberByGoogleId(identity.googleId);
    if (!known && !admin && store.countWaiting() >= MAX_WAITING) return refuse("Trop de demandes sont en attente. Réessaie plus tard.", 503);
    const member = store.signIn(identity, admin, now());
    if (!known && !admin) announceRequest(member);
    store.closeSession(await sessionOf(c));
    const session = `${member.id}.${randomBytes(32).toString("base64url")}`;
    store.openSession(member.id, hashOf(session), now());
    await setSignedCookie(c, "session", session, cookieKey, { ...cookieOptions(c), prefix: onlyHere(c) });
    return c.redirect(member.status === "accepted" ? nextPage(next) : "/connexion");
  });

  app.post("/connexion/alertes", (c) => {
    const person = c.get("person");
    if (c.get("session")) return c.json({ error: "Ta demande est déjà acceptée. Recharge la page." }, 409);
    if (person?.status !== "waiting") return c.json({ error: "Reconnecte-toi, puis réessaie." }, 403);
    return switchAlerts(c, person.id);
  });

  app.post("/quitter", async (c) => {
    store.closeSession(await sessionOf(c));
    deleteCookie(c, "session", { path: "/", secure: isHttps(c), prefix: onlyHere(c) });
    return c.redirect("/", 303);
  });

  const goesTo = (redirect: string) => (isApp(redirect) ? new URL(redirect).protocol : new URL(redirect).origin);

  app.get("/autoriser", (c) => {
    c.header("Cache-Control", "no-store");
    const request = oauth.read(c.req.query());
    if (request.step === "stop") return page(c, "Connexion impossible", messagePage("Connexion impossible.", request.error), 400);
    const address = `/autoriser${new URL(c.req.url).search}`;
    const session = c.get("session");
    if (!session && address.length > MAX_NEXT) return page(c, "Connecte-toi d'abord", messagePage("Connecte-toi d'abord.", "La demande de ton IA est trop longue pour attendre ta connexion. Connecte-toi ici, puis recommence depuis ton IA."), 400);
    if (!session) return c.redirect(`/connexion?suite=${encodeURIComponent(address)}`);
    c.set("leadsTo", goesTo(request.asked.redirect));
    return page(c, "Connecter ton IA", consentPage({ siteName: config.siteName, address, client: request.asked.client.name, redirect: request.asked.redirect, name: session.name }));
  });

  app.post("/autoriser", async (c) => {
    const session = c.get("session");
    if (!session) return c.redirect("/connexion", 303);
    const request = oauth.read(c.req.query());
    if (request.step === "stop") return page(c, "Connexion impossible", messagePage("Connexion impossible.", request.error), 400);
    const { reponse } = await c.req.parseBody();
    return c.redirect(reponse === "oui" ? oauth.approve(request.asked, session.id) : oauth.deny(request.asked), 303);
  });

  app.get("/moi", (c) => {
    const person = c.get("session") && c.get("person");
    if (!person) return c.redirect("/connexion?suite=/moi");
    c.header("Cache-Control", "no-store");
    return page(c, "Ton compte", accountPage({ person, value: person.givenName, theme: wornBy(c), notice: NOTICES.get(c.req.query("fait") ?? "") }));
  });

  app.post("/moi", async (c) => {
    const person = c.get("session") && c.get("person");
    if (!person) return c.redirect("/connexion?suite=/moi", 303);
    const { name: typed } = await c.req.parseBody();
    const name = nameFrom(typed);
    if (!name) return page(c, "Ton compte", accountPage({ person, value: text(typed, 40), theme: wornBy(c), error: "Écris un prénom, avec au moins une lettre." }), 400);
    store.rename(person.id, name);
    return c.redirect("/moi?fait=nom", 303);
  });

  app.get("/ia", (c) => {
    const session = c.get("session");
    if (!session) return c.redirect("/connexion?suite=/ia");
    c.header("Cache-Control", "no-store");
    return page(c, "Connecter ton IA", aiPage({ siteName: config.siteName, address: oauth.resource, connections: oauth.connectionsOf(session.id), now: now() }));
  });

  app.post("/ia/:id{[0-9]+}/retirer", (c) => {
    const session = c.get("session");
    if (!session) return c.redirect("/connexion?suite=/ia", 303);
    store.disconnect(Number(c.req.param("id")), session.id);
    return c.redirect("/ia", 303);
  });

  // --- Adding ------------------------------------------------------------------------------------

  async function readImage(file: unknown, memberId: number): Promise<{ image?: Buffer; error?: string }> {
    if (!(file instanceof File) || !file.size) return {};
    if (file.size > MAX_IMAGE) return { error: "Cette image dépasse 8\u00a0Mo. Choisis-en une plus légère." };
    const original = Buffer.from(await file.arrayBuffer());
    const type = imageType(original);
    if (type && !mayUpload(memberId)) return { error: "Tu as envoyé beaucoup d'images d'un coup. Réessaie dans dix minutes." };
    if (!type) return { error: "Ce format n'est pas accepté. Choisis une image PNG, JPEG ou WebP." };
    const image = await convert(original, type);
    return image ? { image } : { error: "Cette image n'a pas pu être lue. Essaie avec une autre." };
  }

  const owns = (c: Context<Env>, project: Project) => !!c.get("session")?.admin || c.get("session")?.id === project.memberId;

  function teamFor(c: Context<Env>, project?: Project, chosen?: number[]): Team | null {
    if (project && !owns(c, project)) return null;
    const team = project ? store.teamOf(project.id) : [];
    const ownerId = project?.memberId ?? c.get("session")?.id;
    const people = store.members().filter(({ id, status }) => id !== ownerId && (status === "accepted" || team.some((one) => one.id === id)));
    return {
      people: people.map(({ id, name }) => ({ id, name, pending: team.some((one) => one.id === id && !one.joined) })).sort((a, b) => a.name.localeCompare(b.name, "fr")),
      chosen: chosen ?? team.map(({ id }) => id),
    };
  }

  const form = (c: Context<Env>, options: { values: ProjectInput; errors: FieldErrors; project?: Project; team?: number[] }) =>
    projectForm({
      ...options,
      usedTags: usedTags(),
      team: teamFor(c, options.project, options.team),
      canLeave: !!options.project?.coauthors.some(({ id }) => id === c.get("session")?.id),
    });

  async function readForm(c: Context<Env>) {
    const body = await c.req.parseBody();
    return { body, ...(await readImage(body.image, c.get("session")?.id ?? 0)) };
  }

  function checkForm(c: Context<Env>, { body, error }: Awaited<ReturnType<typeof readForm>>, self?: Project): { values: ProjectInput; errors: FieldErrors; team?: number[] } {
    const invited = body["coauteurs[]"] === undefined ? undefined : [body["coauteurs[]"]].flat().map(Number);
    const team = invited && teamFor(c, self)?.people.map(({ id }) => id).filter((id) => invited.includes(id));
    const { values, errors } = checkProject(body as Partial<Record<keyof ProjectInput, unknown>>, c.get("session")?.id ?? 0, self);
    if (Object.keys(errors).length) {
      const chosen = body.image instanceof File && body.image.size > 0;
      return { values, team, errors: chosen ? { ...errors, image: error ?? "L'image n'est pas gardée quand il y a une erreur. Choisis ton image à nouveau." } : errors };
    }
    return { values, team, errors: error ? { image: error } : {} };
  }

  async function keepImage(id: number, image: Buffer | undefined): Promise<boolean> {
    if (!image) return true;
    const draft = join(config.shotsDir, `.${randomUUID()}`);
    try {
      await writeFile(draft, image);
      await rename(draft, ownPath(id));
      store.setOwnImage(id, now());
      return true;
    } catch (error) {
      console.error(`The image of project ${id} could not be saved`, error);
      await rm(draft, { force: true }).catch(() => {});
      return false;
    }
  }

  app.get("/ajouter", (c) => {
    if (!c.get("session")) return c.redirect("/connexion?suite=/ajouter");
    return page(c, "Ajouter un projet", form(c, { values: EMPTY, errors: {} }));
  });

  app.post("/ajouter", async (c) => {
    const session = c.get("session");
    if (!session) return c.redirect("/connexion?suite=/ajouter", 303);
    const sent = await readForm(c);
    if (!isStillIn(c)) return c.redirect("/connexion", 303);
    const { values, errors, team } = checkForm(c, sent);
    if (Object.keys(errors).length) return page(c, "Ajouter un projet", form(c, { values, errors, team }), 400);
    const id = actions.add(values, session.id);
    if (team) store.setTeam(id, team);
    const kept = await keepImage(id, sent.image);
    return c.redirect(`/?fait=${kept ? "ajoute" : "sans-image"}#projet-${id}`, 303);
  });

  /** Called while the form is being filled in: visits the site and suggests a title and description. */
  app.post("/lire", async (c) => {
    const session = c.get("session");
    if (!session) return c.json({ error: "Reconnecte-toi pour ajouter un projet." }, 403);
    const body = await c.req.parseBody();
    const link = parseLink(String(body.url ?? ""));
    if (!link.ok) return c.json({ error: link.error }, 400);
    const taken = store.projectByUrl(link.url);
    if (taken && taken.id !== Number(body.projet)) return c.json({ error: alreadyThere(taken) }, 409);
    if (!mayOpen(link.url, session.id)) return c.json({ error: TOO_MANY_VISITS }, 429);
    const result = await visit(link.url, { by: session.id }).catch(() => null);
    return c.json({
      domain: domainOf(link.url),
      title: result?.title ?? "",
      description: result?.description ?? "",
      image: result ? `data:image/jpeg;base64,${result.image.toString("base64")}` : null,
    });
  });

  app.post("/depot", async (c) => {
    const session = c.get("session");
    if (!session) return c.json({ error: "Reconnecte-toi pour vérifier ce dépôt." }, 403);
    const link = parseLink(String((await c.req.parseBody()).url ?? ""));
    if (!link.ok) return c.json({ error: link.error }, 400);
    if (!mayVisit(session.id)) return c.json({ error: TOO_MANY_VISITS }, 429);
    return c.json({ ouvert: await opens(link.url, session.id).catch(() => null) });
  });

  // --- One project -------------------------------------------------------------------------------

  async function sendPicture(c: Context<Env>, path: string, type: "image/jpeg" | "image/gif", version: number | null | undefined) {
    if (!version) return c.notFound();
    const image = await readFile(path).catch(() => null);
    if (!image) return c.notFound();
    return c.body(new Uint8Array(image), 200, {
      "Content-Type": type,
      "Cache-Control": c.req.query("v") === String(version) ? "public, max-age=31536000, immutable" : "no-cache",
    });
  }
  app.get("/apercus/:id{[0-9]+}", (c) => {
    const id = Number(c.req.param("id"));
    return sendPicture(c, shotPath(id), "image/jpeg", store.picturesOf(id)?.shotAt);
  });
  app.get("/apercus/:id{[0-9]+}/image", (c) => {
    const id = Number(c.req.param("id"));
    return sendPicture(c, ownPath(id), "image/jpeg", store.picturesOf(id)?.ownImageAt);
  });
  app.get("/apercus/:id{[0-9]+}/:index{[0-9]+}", (c) => {
    const [id, index] = [Number(c.req.param("id")), Number(c.req.param("index"))];
    const pictures = store.picturesOf(id);
    const media = pictures?.media[index];
    if (!media) return c.notFound();
    return sendPicture(c, mediaPath(id, index, media.type), media.type === "gif" ? "image/gif" : "image/jpeg", pictures.shotAt);
  });

  app.get("/projet/:id{[0-9]+}/etat", (c) => {
    const project = store.project(Number(c.req.param("id")));
    c.header("Cache-Control", "no-store");
    return c.json({ pending: !!project?.shotPending, shotAt: project?.shotAt ?? null, media: project ? slidesOf(project) : [] });
  });

  const owned = (c: Context<Env>): Project | undefined => {
    const session = c.get("session");
    const project = store.project(Number(c.req.param("id")));
    return project && session && (session.admin || madeBy(project, session.id)) ? project : undefined;
  };

  app.get("/projet/:id{[0-9]+}/modifier", (c) => {
    const project = owned(c);
    if (!project) return notFound(c);
    return page(c, `Modifier ${project.title}`, form(c, { values: project, errors: {}, project }));
  });

  app.post("/projet/:id{[0-9]+}/modifier", async (c) => {
    if (!owned(c)) return notFound(c);
    const sent = await readForm(c);
    const project = owned(c);
    if (!project || !isStillIn(c)) return notFound(c);
    const { values, errors, team } = checkForm(c, sent, project);
    if (Object.keys(errors).length) {
      return page(c, `Modifier ${project.title}`, form(c, { values, errors, project, team }), 400);
    }
    actions.change(project, values);
    if (team) store.setTeam(project.id, team);
    const kept = await keepImage(project.id, sent.image);
    return c.redirect(`/?fait=${kept ? "modifie" : "sans-image"}#projet-${project.id}`, 303);
  });

  app.post("/projet/:id{[0-9]+}/apercu", (c) => {
    const project = owned(c);
    if (!project) return notFound(c);
    if (!actions.refresh(project, c.get("session")?.id ?? 0)) return page(c, "Aperçu", messagePage("Trop d'aperçus d'un coup.", TOO_MANY_VISITS), 429);
    return c.redirect(`/?fait=apercu#projet-${project.id}`, 303);
  });

  app.post("/projet/:id{[0-9]+}/image/retirer", async (c) => {
    const project = owned(c);
    if (!project) return notFound(c);
    store.setOwnImage(project.id, null);
    await rm(ownPath(project.id), { force: true });
    return c.redirect(`/?fait=image#projet-${project.id}`, 303);
  });

  for (const [action, change, notice] of [["rejoindre", store.joinTeam, "rejoint"], ["quitter", store.leaveTeam, "quitte"]] as const) {
    app.post(`/projet/:id{[0-9]+}/${action}`, (c) => {
      const id = Number(c.req.param("id"));
      const session = c.get("session");
      if (!session || !change(id, session.id)) return notFound(c);
      return c.redirect(`/?fait=${notice}#projet-${id}`, 303);
    });
  }

  app.post("/projet/:id{[0-9]+}/retirer", async (c) => {
    const project = owned(c);
    if (!project || !owns(c, project)) return notFound(c);
    await actions.remove(project);
    return c.redirect("/?fait=retire", 303);
  });

  // --- Versions ----------------------------------------------------------------------------------

  const versionPage = (c: Context<Env>, project: Project, form: Pick<Parameters<typeof versionForm>[0], "values" | "errors">, status?: 400) =>
    page(
      c,
      `Nouvelle version de ${project.title}`,
      versionForm({ ...form, project, versions: store.versionsOf(project.id), followers: store.followers(project.id).length, now: now() }),
      status,
    );

  app.get("/projet/:id{[0-9]+}/version", (c) => {
    const project = owned(c);
    if (!project) return notFound(c);
    return versionPage(c, project, { values: { name: "", changes: "" }, errors: {} });
  });

  app.post("/projet/:id{[0-9]+}/version", async (c) => {
    const project = owned(c);
    if (!project) return notFound(c);
    const body = await c.req.parseBody();
    const { values, errors } = checkVersion(project, body);
    if (Object.keys(errors).length) return versionPage(c, project, { values, errors }, 400);
    actions.announce(project, values, c.get("session")?.id ?? 0);
    return c.redirect(`/?fait=version#projet-${project.id}`, 303);
  });

  app.post("/projet/:id{[0-9]+}/version/:version{[0-9]+}/retirer", (c) => {
    const project = owned(c);
    if (!project) return notFound(c);
    actions.removeVersion(project, Number(c.req.param("version")));
    return c.redirect(`/projet/${project.id}/version`, 303);
  });

  // Following a project belongs to a browser, not to a person: no need to join.
  app.post("/abonnements", async (c) => {
    const body = await c.req.parseBody();
    const device = readDevice(body);
    const project = store.project(Number(body.projet));
    if (!device) return c.json({ error: "Ce navigateur ne gère pas les notifications. Essaie avec un autre navigateur." }, 400);
    if (!project) return c.json({ error: "Ce projet a été retiré. Recharge la page pour voir la liste à jour." }, 404);
    if (!isItself(device)) return c.json({ error: OTHER_KEYS }, 403);
    if (body.suivre !== "oui") store.unfollow(device.endpoint, project.id);
    else if (!hasRoom(c, device)) return c.json({ error: TOO_MANY_BROWSERS }, 429);
    else if (!store.follow(device, project.id, now())) return c.json({ error: "Trop de navigateurs sont déjà abonnés. Réessaie plus tard ou préviens l'admin." }, 503);
    return c.json({ projets: store.followedBy(device.endpoint), alertes: store.alerted(device.endpoint) });
  });

  app.post("/abonnements/liste", async (c) => {
    const device = readDevice(await c.req.parseBody());
    if (!device || !isItself(device)) return c.json({ projets: [], alertes: false });
    return c.json({ projets: store.followedBy(device.endpoint), alertes: store.alerted(device.endpoint) });
  });

  app.get("/personnes", (c) => {
    if (!c.get("session")?.admin) return notFound(c);
    c.header("Cache-Control", "no-store");
    const projects = Map.groupBy(store.projects(), (project) => project.memberId);
    const people = store.members().map((member) => ({ ...member, admin: isAdmin(member), projects: projects.get(member.id)?.length ?? 0 }));
    return page(c, "Personnes", peoplePage({ people, pushKey, now: now() }));
  });

  for (const [action, status] of [["accepter", "accepted"], ["refuser", "refused"]] as const) {
    app.post(`/personnes/:id{[0-9]+}/${action}`, (c) => {
      const member = c.get("session")?.admin ? store.member(Number(c.req.param("id"))) : undefined;
      if (!member || isAdmin(member)) return notFound(c);
      store.decide(member.id, status);
      if (status === "accepted") announceAcceptance(member.id);
      return c.redirect("/personnes", 303);
    });
  }

  app.post("/personnes/:id{[0-9]+}/nom", async (c) => {
    const member = c.get("session")?.admin ? store.member(Number(c.req.param("id"))) : undefined;
    if (!member) return notFound(c);
    const name = nameFrom((await c.req.parseBody()).name);
    if (name) store.rename(member.id, name);
    return c.redirect("/personnes", 303);
  });

  app.post("/personnes/alertes", (c) => {
    const session = c.get("session");
    return session?.admin ? switchAlerts(c, session.id) : notFound(c);
  });

  app.notFound((c) => notFound(c as Context<Env>));

  return {
    app,
    /** Previews and notifications that were interrupted by a restart. */
    resume: () => {
      store.abandonShots();
      for (const project of store.pendingShots()) startShot(project.id);
      for (const version of store.versionsToNotify()) startNotifying(version.id);
      for (const member of store.members()) {
        if (member.status === "accepted" && !isAdmin(member) && store.alertDevices(member.id).length) announceAcceptance(member.id);
      }
    },
    /** Call before closing the store. */
    stop: () => {
      stopped = true;
      void mcp.close();
    },
  };
}

const textsOf = (form: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(form).filter((entry): entry is [string, string] => typeof entry[1] === "string"));

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function nameFrom(value: unknown): string {
  const name = typeof value === "string" ? text(value.replace(/\p{Cf}/gu, ""), 40) : "";
  return /\p{L}/u.test(name) ? name : "";
}

/** Like `text`, but keeps the line breaks. */
function lines(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.split(/\r?\n/).map((line) => text(line, max)).filter(Boolean).join("\n").slice(0, max).trim();
}
