import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { serveStatic } from "@hono/node-server/serve-static";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { compress } from "hono/compress";
import { deleteCookie, getCookie, getSignedCookie, setCookie, setSignedCookie } from "hono/cookie";
import { etag } from "hono/etag";
import { secureHeaders } from "hono/secure-headers";
import type { Converter, Photographer, Shrinker, Visit, Visitor } from "./browser.ts";
import { type Device, type Member, madeBy, type Project, type ProjectInput, type Store, type VersionInput } from "./db.ts";
import { newAttempt, type SignIn } from "./google.ts";
import { createLimit } from "./limits.ts";
import { domainOf, MAX_LINK, parseLink } from "./links.ts";
import { type Actions, createMcp } from "./mcp.ts";
import { imageType, MAX_PICTURES, type MediaInfo } from "./media.ts";
import { createOAuth, isApp } from "./oauth.ts";
import { type Message, type Push, readDevice } from "./push.ts";
import { countTags, readTags } from "./tags.ts";
import { accountPage, aiPage, consentPage, decisionPage, type FieldErrors, gallery, layout, messagePage, peoplePage, NEW_IMAGE, projectForm, type Session, signInPage, slidesOf, type Team, themeOf, versionForm, versionLabel } from "./views.ts";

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
const THREE = "0.180.0";
const MAX_BODY = 32 * 1024;
const MAX_IMAGE = 8 * 1024 * 1024;
const MAX_SENT = 24 * 1024 * 1024;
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
const MAX_UPLOADING = 160 * 1024 * 1024;
const MAX_DETAILS = 2000;
const TOO_MANY_VISITS = "Tu as demandé beaucoup d'aperçus d'un coup. Réessaie dans dix minutes.";
const OTHER_KEYS = "Ce navigateur s'est déjà abonné avec d'autres clés. Recharge la page et réessaie.";
const TOO_MANY_BROWSERS = "Trop de navigateurs se sont abonnés depuis ton réseau. Réessaie dans une heure.";

const NOTICES = new Map(Object.entries({
  ajoute: "Ton projet est ajouté.",
  modifie: "Projet modifié.",
  retire: "Projet retiré.",
  apercu: "L'aperçu va être refait.",
  version: "Nouvelle version annoncée.",
  rejoint: "Tu fais maintenant partie du projet.",
  quitte: "C'est noté, tu ne fais pas partie de ce projet.",
  nom: "Ton prénom est changé.",
  "sans-image": "Ton projet est enregistré, mais pas tes images : on n'a pas pu les garder. Modifie ton projet pour les renvoyer.",
}));

const EMPTY: ProjectInput = { url: "", title: "", description: "", details: "", madeWith: "", partners: "", codeUrl: "", tags: [] };

function sameText(given: string, expected: string): boolean {
  const [a, b] = [Buffer.from(given), Buffer.from(expected)];
  return b.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export function createApp(options: {
  store: Store;
  visit: Visitor;
  isKnown: (url: string) => boolean;
  opens: (url: string, by?: number) => Promise<boolean | null>;
  photograph: Photographer;
  convert: Converter;
  shrink: Shrinker;
  signIn: SignIn;
  push: Push;
  /** Public half of the key that signs the notifications. */
  pushKey: string;
  config: Config;
  now?: () => number;
  /** Waits before trying again to reach a push service that did not answer. */
  retryAfter?: number[];
}) {
  const { store, visit, isKnown, opens, photograph, convert, shrink, signIn, push, pushKey, config, now = Date.now, retryAfter = [10_000, 120_000] } = options;
  mkdirSync(config.shotsDir, { recursive: true });

  const cookieKey = createHmac("sha256", store.secret()).update("google").digest("hex");
  const isAdmin = (member: Member) => config.adminEmail !== "" && member.googleId !== null && member.email === config.adminEmail;
  const adminMember = () => store.members().find(isAdmin);
  const shotPath = (id: number) => join(config.shotsDir, `${id}.jpg`);
  const imagePath = (id: number, name: string) => join(config.shotsDir, `${id}-${name}.jpg`);
  const mediaPath = (id: number, index: number, type: MediaInfo["type"]) => join(config.shotsDir, `${id}-${index}.${type}`);
  const smallOf = (path: string) => path.replace(/\.jpg$/, ".petite.jpg");
  const coverPath = (id: number) => {
    const pictures = store.picturesOf(id);
    const [own] = pictures?.ownImages ?? [];
    if (own) return imagePath(id, own);
    return pictures?.shotAt ? shotPath(id) : null;
  };
  let lastSmall: Promise<void> = Promise.resolve();
  async function makeSmall(id: number): Promise<void> {
    const path = stopped ? null : coverPath(id);
    if (!path || existsSync(smallOf(path))) return;
    const draft = join(config.shotsDir, `.${randomUUID()}`);
    try {
      const { mtimeMs } = await stat(path);
      const image = await shrink(await readFile(path));
      if (!image || stopped) return;
      await writeFile(draft, image);
      if (!stopped && coverPath(id) === path && statSync(path, { throwIfNoEntry: false })?.mtimeMs === mtimeMs) renameSync(draft, smallOf(path));
    } finally {
      await rm(draft, { force: true });
    }
  }
  const startSmall = (id: number) => {
    lastSmall = lastSmall.then(() => makeSmall(id)).catch((error) => {
      if (!stopped) console.warn(`The small picture of project ${id} could not be made: ${(error as Error).message}`);
    });
  };
  async function removePictures(id: number, keep: string[] = []) {
    const names = (await readdir(config.shotsDir)).filter((name) => /^\d+/.exec(name)?.[0] === String(id));
    if (stopped) return;
    const chosen = store.picturesOf(id)?.ownImages.flatMap((name) => [imagePath(id, name), smallOf(imagePath(id, name))]) ?? [];
    const paths = names.map((name) => join(config.shotsDir, name)).filter((path) => ![...keep, ...chosen].includes(path));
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
    if (!result && !project.shotAt) await removePictures(id);
    if (result) {
      const files = result.media.map(({ image, type }, index) => ({ path: mediaPath(id, index, type), image }));
      await Promise.all([{ path: shotPath(id), image: result.image }, ...files].map(({ path, image }) => writeFile(path, image)));
      await removePictures(id, [shotPath(id), ...files.map(({ path }) => path)]);
    }
    if (stopped) return;
    if (!store.project(id)) return removePictures(id);
    store.shotDone(id, result ? now() : null, result?.media);
    startSmall(id);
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
      details: lines(input.details, MAX_DETAILS),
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
    async photograph(project, { url, phone }, memberId) {
      if (project.ownImages.length >= MAX_PICTURES) return { error: `This project already has ${MAX_PICTURES} pictures. Take one away with arrange_pictures first.` };
      const link = parseLink(url);
      if (!link.ok) return { error: link.error };
      if (!mayVisit(memberId)) return { error: "Too many pictures were asked for. Try again in ten minutes." };
      const image = await photograph(link.url, { phone, by: memberId }).catch(() => null);
      if (!image) return { error: "This page did not open: it may be down, or turn automated browsers away, as claude.ai does. Check the address, or send a picture taken another way." };
      if (!sharedWith(project.id, memberId)) return { error: "This person can no longer change this project." };
      const [id] = (await arrangeImages(project.id, [image], (before, added) => [...before, ...added])) ?? [];
      return id ? { id, image } : { error: "The picture could not be kept. Try again later." };
    },
    async arrange(project, names) {
      return (await arrangeImages(project.id, [], (before) => names.filter((name) => before.includes(name)))) !== null;
    },
    addressFor: (project, connectionId) => `${config.siteUrl}/images/${oauth.passFor(connectionId, project.id)}`,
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
  function sharedWith(id: number, memberId: number): Project | undefined {
    const project = store.project(id);
    return project && mayUse(memberId) && madeBy(project, memberId) ? project : undefined;
  }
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
  const isClassic = (c: Context) => getCookie(c, "allure") === "ancienne";
  const wornBy = (c: Context) => themeOf(getCookie(c, "theme"));
  const page = (c: Context<Env>, title: string, body: Parameters<typeof layout>[2]["body"], status: 200 | 400 | 404 | 413 | 429 | 503 = 200) => {
    c.header("Cache-Control", "no-store");
    return c.html(
      layout(
        { name: config.siteName, className: config.className, url: config.siteUrl },
        { person: c.get("person"), session: c.get("session"), waiting: c.get("session")?.admin ? store.countWaiting() : 0 },
        { title, path: c.req.path, theme: wornBy(c), classic: isClassic(c), body },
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

  app.get("/:file{.+\\.(css|js|svg)}", compress());
  app.get("/", compress());
  app.get("/:file{.+\\.(css|js|png|svg)}", etag());
  app.get("*", serveStatic({ root: "./public", onFound: (path, c) => c.header("Cache-Control", path.endsWith(".woff2") ? "public, max-age=604800" : "no-cache") }));
  app.get(
    `/three/${THREE}/:file{three\\.(module|core)\\.min\\.js}`,
    compress(),
    serveStatic({
      root: "./node_modules/three/build",
      rewriteRequestPath: (path) => path.slice(path.lastIndexOf("/")),
      onFound: (_path, c) => c.header("Cache-Control", "public, max-age=31536000, immutable"),
    }),
  );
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
        background_color: "#271d17",
        theme_color: "#271d17",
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

  let uploading = 0;
  function receiving(refuse: (c: Context<Env>, reason: "busy" | "heavy") => Response | Promise<Response>): MiddlewareHandler<Env> {
    const limited = bodyLimit({ maxSize: MAX_SENT + MAX_BODY, onError: (c) => refuse(c, "heavy") });
    return async (c, next) => {
      const size = Math.min(Number(c.req.header("content-length")) || Infinity, MAX_SENT + MAX_BODY);
      if (uploading + size > MAX_UPLOADING) return refuse(c, "busy");
      uploading += size;
      try {
        return await limited(c, next);
      } finally {
        uploading -= size;
      }
    };
  }

  const openedBy = (c: Context<Env>) => {
    const pass = oauth.readPass(c.req.param("pass") ?? "");
    const project = pass && sharedWith(pass.projectId, pass.memberId);
    return project ? { project, memberId: pass.memberId } : null;
  };
  const CLOSED = "This address is wrong or too old. Call get_upload_address again.\n";
  app.post(
    "/images/:pass",
    async (c, next) => (openedBy(c) ? next() : c.text(CLOSED, 404)),
    receiving((c, reason) => (reason === "busy" ? c.text("Many pictures are arriving at once. Try again in a minute.\n", 503) : c.text("Too heavy: 24 MB at most in one go, and 8 MB for each picture.\n", 413))),
    async (c) => {
      const files = filesIn((await c.req.parseBody({ all: true })).image);
      const before = openedBy(c);
      if (!before) return c.text(CLOSED, 404);
      if (!files.length) return c.text("No picture arrived. Send each one as a form field called image: curl -F image=@screen.png <address>\n", 400);
      const room = MAX_PICTURES - before.project.ownImages.length;
      if (files.length > room) return c.text(`${MAX_PICTURES} pictures at most, and there is room for ${room}. Take some away with arrange_pictures first.\n`, 409);
      const { images, error } = await readImages(files, before.memberId);
      if (error) return c.text(`${error}\n`, 400);
      if (!openedBy(c)) return c.text(CLOSED, 404);
      const added = await arrangeImages(before.project.id, images, (current, sent) => [...current, ...sent]);
      if (!added) return c.text("The pictures could not be kept. Try again later.\n", 500);
      const { id } = before.project;
      const addresses = added.map((name) => `${name}: ${config.siteUrl}/apercus/${id}/${name}\n`).join("");
      return c.text(`Added to the project:\n${addresses}See them on ${config.siteUrl}/#projet-${id}\n`);
    },
  );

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
  const withImages = receiving((c, reason) =>
    reason === "busy"
      ? page(c, "Trop d'images", messagePage("Beaucoup d'images arrivent en même temps.", "Reviens en arrière et réessaie dans une minute."), 503)
      : page(c, "Images trop lourdes", messagePage("Ces images sont trop lourdes.", "Ensemble, elles ne doivent pas dépasser 24\u00a0Mo. Reviens en arrière pour en choisir moins, ou de plus légères."), 413),
  );
  app.use(async (c, next) => {
    const isUpload = c.req.method === "POST" && TAKES_IMAGE.test(c.req.path) && Number(c.req.header("content-length") ?? Infinity) > MAX_BODY;
    return c.get("session") && isUpload ? withImages(c, next) : textOnly(c, next);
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
        classic: isClassic(c),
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

  const goBack = (c: Context) => {
    const from = c.req.header("referer") ?? "";
    return c.redirect(URL.canParse(from) && new URL(from).origin === originOf(c) ? from : "/", 303);
  };

  app.post("/theme", async (c) => {
    const { theme } = await c.req.parseBody();
    setCookie(c, "theme", themeOf(theme), { ...cookieOptions(c), httpOnly: false });
    return goBack(c);
  });

  app.post("/allure", async (c) => {
    const { allure } = await c.req.parseBody();
    if (allure === "ancienne") setCookie(c, "allure", allure, cookieOptions(c));
    else deleteCookie(c, "allure", { path: "/", secure: isHttps(c) });
    return goBack(c);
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

  async function readImages(files: File[], memberId: number): Promise<{ images: Buffer[]; error?: string }> {
    const images: Buffer[] = [];
    for (const file of files) {
      const name = `«\u00a0${text(file.name, 60)}\u00a0»`;
      if (file.size > MAX_IMAGE) return { images, error: `${name} dépasse 8\u00a0Mo. Choisis une image plus légère.` };
      const original = Buffer.from(await file.arrayBuffer());
      const type = imageType(original);
      if (!type) return { images, error: `${name} n'a pas un format accepté. Choisis une image PNG, JPEG ou WebP.` };
      if (!mayUpload(memberId)) return { images, error: "Tu as envoyé beaucoup d'images d'un coup. Réessaie dans dix minutes." };
      const image = await convert(original, type);
      if (!image) return { images, error: `${name} n'a pas pu être lue. Essaie avec une autre image.` };
      images.push(image);
    }
    return { images };
  }

  async function arrangeImages(id: number, images: Buffer[], place: (before: string[], added: string[]) => string[]): Promise<string[] | null> {
    const files = images.map((image) => ({ image, name: `image-${randomUUID()}`, draft: join(config.shotsDir, `.${randomUUID()}`) }));
    try {
      await Promise.all(files.map(({ draft, image }) => writeFile(draft, image)));
      const before = store.picturesOf(id)?.ownImages;
      if (!before) return [];
      const added = files.map(({ name }) => name);
      const after = place(before, added).slice(0, MAX_PICTURES);
      for (const { draft, name } of files) renameSync(draft, imagePath(id, name));
      store.setOwnImages(id, after);
      const dropped = [...before, ...added].filter((name) => !after.includes(name));
      await Promise.all(dropped.flatMap((name) => [imagePath(id, name), smallOf(imagePath(id, name))]).map((path) => rm(path, { force: true }).catch(() => {})));
      startSmall(id);
      return added.filter((name) => after.includes(name));
    } catch (error) {
      console.error(`The pictures of project ${id} could not be saved`, error);
      return null;
    } finally {
      await Promise.all(files.map(({ draft }) => rm(draft, { force: true }).catch(() => {})));
    }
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

  const form = (c: Context<Env>, options: { values: ProjectInput; errors: FieldErrors; project?: Project; team?: number[]; images: string[] }) =>
    projectForm({
      ...options,
      usedTags: usedTags(),
      team: teamFor(c, options.project, options.team),
      canLeave: !!options.project?.coauthors.some(({ id }) => id === c.get("session")?.id),
    });

  async function readForm(c: Context<Env>, project?: Project) {
    const body = await c.req.parseBody({ all: true });
    const files = filesIn(body.image);
    const order = body["ordre[]"] === undefined ? null : [body["ordre[]"]].flat().map(String);
    const seen = [body["vues[]"] ?? []].flat().map(String);
    const place = (before: string[], added: string[]) => {
      if (!order) return [...before, ...added];
      const waiting = [...added];
      const placed = order.flatMap((name) => (name === NEW_IMAGE ? waiting.splice(0, 1) : before.filter((one) => one === name)));
      const addedMeanwhile = before.filter((name) => !seen.includes(name));
      return [...new Set([...placed, ...waiting, ...addedMeanwhile])];
    };
    const kept = place(project?.ownImages ?? [], []);
    const sent = { body, files, kept, place, changes: !!order || files.length > 0 };
    if (kept.length + files.length > MAX_PICTURES) return { ...sent, images: [], error: `${MAX_PICTURES} images au plus par projet. Choisis-en moins.` };
    return { ...sent, ...(await readImages(files, c.get("session")?.id ?? 0)) };
  }
  type Sent = Awaited<ReturnType<typeof readForm>>;

  function checkForm(c: Context<Env>, { body, files, error }: Sent, self?: Project): { values: ProjectInput; errors: FieldErrors; team?: number[] } {
    const invited = body["coauteurs[]"] === undefined ? undefined : [body["coauteurs[]"]].flat().map(Number);
    const team = invited && teamFor(c, self)?.people.map(({ id }) => id).filter((id) => invited.includes(id));
    const { values, errors } = checkProject(body as Partial<Record<keyof ProjectInput, unknown>>, c.get("session")?.id ?? 0, self);
    if (Object.keys(errors).length) {
      return { values, team, errors: files.length ? { ...errors, image: error ?? "Les nouvelles images ne sont pas gardées quand il y a une erreur. Choisis-les à nouveau." } : errors };
    }
    return { values, team, errors: error ? { image: error } : {} };
  }

  const keepImages = async (id: number, { images, place, changes }: Sent) => !changes || (await arrangeImages(id, images, place)) !== null;

  app.get("/ajouter", (c) => {
    if (!c.get("session")) return c.redirect("/connexion?suite=/ajouter");
    return page(c, "Ajouter un projet", form(c, { values: EMPTY, errors: {}, images: [] }));
  });

  app.post("/ajouter", async (c) => {
    const session = c.get("session");
    if (!session) return c.redirect("/connexion?suite=/ajouter", 303);
    const sent = await readForm(c);
    if (!isStillIn(c)) return c.redirect("/connexion", 303);
    const { values, errors, team } = checkForm(c, sent);
    if (Object.keys(errors).length) return page(c, "Ajouter un projet", form(c, { values, errors, team, images: [] }), 400);
    const id = actions.add(values, session.id);
    if (team) store.setTeam(id, team);
    const kept = await keepImages(id, sent);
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

  async function sendPicture(c: Context<Env>, path: string, type: "image/jpeg" | "image/gif", cache: string) {
    const image = await readFile(path).catch(() => null);
    if (!image) return c.notFound();
    return c.body(new Uint8Array(image), 200, { "Content-Type": type, "Cache-Control": cache });
  }
  function sendShot(c: Context<Env>, path: string, type: "image/jpeg" | "image/gif", version: number | null | undefined) {
    if (!version) return c.notFound();
    return sendPicture(c, path, type, c.req.query("v") === String(version) ? "public, max-age=31536000, immutable" : "no-cache");
  }
  app.get("/apercus/:id{[0-9]+}", (c) => {
    const id = Number(c.req.param("id"));
    return sendShot(c, shotPath(id), "image/jpeg", store.picturesOf(id)?.shotAt);
  });
  async function sendSmall(c: Context<Env>, path: string, lasting: boolean) {
    const small = smallOf(path);
    return existsSync(small) ? sendPicture(c, small, "image/jpeg", lasting ? "public, max-age=31536000, immutable" : "no-cache") : sendPicture(c, path, "image/jpeg", "no-cache");
  }
  app.get("/apercus/:id{[0-9]+}/petite", (c) => {
    const id = Number(c.req.param("id"));
    const version = store.picturesOf(id)?.shotAt;
    return version ? sendSmall(c, shotPath(id), c.req.query("v") === String(version)) : c.notFound();
  });
  app.get("/apercus/:id{[0-9]+}/:name{image[-0-9a-f]*}/petite", (c) => {
    const [id, name] = [Number(c.req.param("id")), c.req.param("name")];
    return store.picturesOf(id)?.ownImages.includes(name) ? sendSmall(c, imagePath(id, name), true) : c.notFound();
  });
  app.get("/apercus/:id{[0-9]+}/:name{image[-0-9a-f]*}", (c) => {
    const id = Number(c.req.param("id"));
    const name = c.req.param("name");
    if (!store.picturesOf(id)?.ownImages.includes(name)) return c.notFound();
    return sendPicture(c, imagePath(id, name), "image/jpeg", "public, max-age=31536000, immutable");
  });
  app.get("/apercus/:id{[0-9]+}/:index{[0-9]+}", (c) => {
    const [id, index] = [Number(c.req.param("id")), Number(c.req.param("index"))];
    const pictures = store.picturesOf(id);
    const media = pictures?.media[index];
    if (!media) return c.notFound();
    return sendShot(c, mediaPath(id, index, media.type), media.type === "gif" ? "image/gif" : "image/jpeg", pictures.shotAt);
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
    return page(c, `Modifier ${project.title}`, form(c, { values: project, errors: {}, project, images: project.ownImages }));
  });

  app.post("/projet/:id{[0-9]+}/modifier", async (c) => {
    const before = owned(c);
    if (!before) return notFound(c);
    const sent = await readForm(c, before);
    const project = owned(c);
    if (!project || !isStillIn(c)) return notFound(c);
    const { values, errors, team } = checkForm(c, sent, project);
    if (Object.keys(errors).length) {
      return page(c, `Modifier ${project.title}`, form(c, { values, errors, project, team, images: sent.kept }), 400);
    }
    actions.change(project, values);
    if (team) store.setTeam(project.id, team);
    const kept = await keepImages(project.id, sent);
    return c.redirect(`/?fait=${kept ? "modifie" : "sans-image"}#projet-${project.id}`, 303);
  });

  app.post("/projet/:id{[0-9]+}/apercu", (c) => {
    const project = owned(c);
    if (!project) return notFound(c);
    if (!actions.refresh(project, c.get("session")?.id ?? 0)) return page(c, "Aperçu", messagePage("Trop d'aperçus d'un coup.", TOO_MANY_VISITS), 429);
    return c.redirect(`/?fait=apercu#projet-${project.id}`, 303);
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
      for (const { id } of store.projects()) startSmall(id);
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

const filesIn = (value: unknown) => [value].flat().filter((file): file is File => file instanceof File && file.size > 0);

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
