import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getConnInfo } from "@hono/node-server/conninfo";
import { serveStatic } from "@hono/node-server/serve-static";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, getSignedCookie, setCookie, setSignedCookie } from "hono/cookie";
import { secureHeaders } from "hono/secure-headers";
import type { Visitor } from "./browser.ts";
import type { Device, Project, ProjectInput, Store } from "./db.ts";
import { domainOf, parseLink } from "./links.ts";
import { type Push, readDevice } from "./push.ts";
import { type FieldErrors, gallery, joinPage, layout, messagePage, projectForm, type Session, versionForm, versionLabel } from "./views.ts";

export type Config = {
  siteName: string;
  className: string;
  classCode: string;
  adminCode: string;
  /** Behind a reverse proxy, the visitor's address is the last one in X-Forwarded-For. */
  trustProxy: boolean;
  shotsDir: string;
};

type Env = { Variables: { session: Session | null } };

const YEAR = 365 * 24 * 3600;
/** A visit ends after half an hour without opening the gallery. */
const VISIT_GAP = 30 * 60_000;
const MAX_FAILURES = 10;
const FAILURE_WINDOW = 10 * 60_000;
/** Notifications sent at the same time. */
const PUSH_BATCH = 20;

const NOTICES: Record<string, string> = {
  ajoute: "Ton projet est ajouté.",
  modifie: "Projet modifié.",
  retire: "Projet retiré.",
  apercu: "L'aperçu va être refait.",
  version: "Nouvelle version annoncée.",
};

const EMPTY: ProjectInput = { url: "", title: "", description: "", madeWith: "", partners: "", codeUrl: "" };

const digest = (value: string) => createHash("sha256").update(value).digest();
const sameCode = (given: string, expected: string) => expected !== "" && timingSafeEqual(digest(given), digest(expected));

export function createApp(options: {
  store: Store;
  visit: Visitor;
  push: Push;
  /** Public half of the key that signs the notifications. */
  pushKey: string;
  config: Config;
  now?: () => number;
  /** Waits before trying again to reach a push service that did not answer. */
  retryAfter?: number[];
}) {
  const { store, visit, push, pushKey, config, now = Date.now, retryAfter = [10_000, 120_000] } = options;
  mkdirSync(config.shotsDir, { recursive: true });

  // Changing either code signs everybody out.
  const cookieKey = createHmac("sha256", store.secret()).update(`${config.classCode}\n${config.adminCode}`).digest("hex");
  const failures = new Map<string, { count: number; since: number }>();
  const shotPath = (id: number) => join(config.shotsDir, `${id}.jpg`);
  let stopped = false;

  async function takeShot(id: number, fresh: boolean): Promise<void> {
    const project = store.project(id);
    if (!project) return;
    store.shotStarted(id);
    const result = await visit(project.url, { fresh }).catch(() => null);
    // Interrupted by a shutdown: it stays pending, and is taken again at the next start.
    if (stopped) return;
    const current = store.project(id);
    // Removed, or its address changed meanwhile: another capture is in charge.
    if (!current || current.url !== project.url) return;
    if (result) await writeFile(shotPath(id), result.image);
    if (stopped) return;
    store.shotDone(id, result ? now() : null);
  }
  const startShot = (id: number, fresh = false) =>
    void takeShot(id, fresh).catch((error) => {
      console.error(`Preview of project ${id} could not be saved`, error);
      if (!stopped) store.shotDone(id, null);
    });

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
    let waiting = store.followers(project.id);
    for (const delay of [0, ...retryAfter]) {
      if (delay) await new Promise((done) => setTimeout(done, delay).unref());
      const failed: Device[] = [];
      for (let i = 0; i < waiting.length; i += PUSH_BATCH) {
        // Interrupted by a shutdown: it is sent again at the next start. Or announced by mistake, and removed.
        if (stopped || !store.version(versionId)) return;
        const batch = waiting.slice(i, i + PUSH_BATCH);
        const results = await Promise.all(batch.map((device) => push(device, message)));
        if (stopped) return;
        batch.forEach((device, index) => {
          if (results[index] === "gone") store.forgetDevice(device.endpoint);
          if (results[index] === "failed") failed.push(device);
        });
      }
      waiting = failed;
      if (waiting.length === 0) break;
    }
    if (!stopped) store.versionNotified(versionId);
  }
  const startNotifying = (versionId: number) =>
    void notify(versionId).catch((error) => console.error(`Notifications for version ${versionId} were not all sent`, error));

  const app = new Hono<Env>();
  const isHttps = (c: Context) =>
    c.req.header("x-forwarded-proto")?.split(",")[0] === "https" || c.req.url.startsWith("https:");
  const cookieOptions = (c: Context) =>
    ({ path: "/", httpOnly: true, sameSite: "Lax", secure: isHttps(c), maxAge: YEAR }) as const;
  const page = (c: Context<Env>, title: string, body: Parameters<typeof layout>[2]["body"], status: 200 | 400 | 403 | 404 | 429 = 200) =>
    c.html(
      layout(
        { name: config.siteName, className: config.className },
        c.get("session"),
        { title, body },
      ),
      status,
    );
  const notFound = (c: Context<Env>) =>
    page(c, "Introuvable", messagePage("Cette page n'existe pas.", "Le projet a peut-être été retiré."), 404);

  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
      referrerPolicy: "strict-origin-when-cross-origin",
      strictTransportSecurity: false,
    }),
  );

  app.get("*", serveStatic({ root: "./public" }));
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
        background_color: "#ffffff",
        theme_color: "#ffffff",
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      }),
      200,
      { "Content-Type": "application/manifest+json" },
    ),
  );

  // Forms are only accepted from this site's own pages.
  app.use(async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD") {
      const site = c.req.header("sec-fetch-site");
      const origin = c.req.header("origin");
      const own = site
        ? site === "same-origin" || site === "none"
        : !origin || (URL.canParse(origin) && new URL(origin).host === c.req.header("host"));
      if (!own) return c.text("Requête refusée", 403);
    }
    await next();
  });
  app.use(bodyLimit({ maxSize: 32 * 1024 }));

  app.use(async (c, next) => {
    const value = await getSignedCookie(c, cookieKey, "session");
    const [id, role] = value ? value.split(".") : [];
    const member = id ? store.member(Number(id)) : undefined;
    c.set("session", member ? { ...member, admin: role === "admin" } : null);
    await next();
  });

  app.get("/", (c) => {
    const at = now();
    // "previous.latest": what is new is measured against the previous visit, not the previous page load.
    const [previous, latest] = (getCookie(c, "visites") ?? "").split(".").map(Number);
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
        notice: NOTICES[c.req.query("fait") ?? ""],
      }),
    );
  });

  // --- Joining -----------------------------------------------------------------------------------

  const nextPage = (value: unknown) => (value === "/ajouter" ? "/ajouter" : "/");

  app.get("/rejoindre", (c) => {
    if (c.get("session")) return c.redirect(nextPage(c.req.query("suite")));
    return page(c, "Se connecter", joinPage({ next: nextPage(c.req.query("suite")), className: config.className }));
  });

  app.post("/rejoindre", async (c) => {
    const body = await c.req.parseBody();
    const name = text(body.nom, 40);
    const code = String(body.code ?? "").trim();
    const next = nextPage(body.suite);
    const refuse = (error: string, status: 400 | 403 | 429) =>
      page(c, "Se connecter", joinPage({ name, next, error, className: config.className }), status);

    const forwarded = config.trustProxy ? c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim() : undefined;
    const address = forwarded || clientAddress(c);
    const at = now();
    for (const [key, entry] of failures) if (at - entry.since > FAILURE_WINDOW) failures.delete(key);
    const failed = failures.get(address);
    if (failed && failed.count >= MAX_FAILURES) return refuse("Trop d'essais. Réessaie dans dix minutes.", 429);

    if (!name) return refuse("Indique ton prénom.", 400);
    const admin = sameCode(code, config.adminCode);
    if (!admin && !sameCode(code, config.classCode)) {
      failures.set(address, { count: (failed?.count ?? 0) + 1, since: failed?.since ?? at });
      return refuse("Ce n'est pas le code de la classe. Vérifie-le et réessaie.", 403);
    }
    const member = store.joinAs(name, at);
    await setSignedCookie(c, "session", `${member.id}.${admin ? "admin" : "membre"}`, cookieKey, cookieOptions(c));
    return c.redirect(next, 303);
  });

  app.post("/quitter", (c) => {
    deleteCookie(c, "session", { path: "/" });
    return c.redirect("/", 303);
  });

  // --- Adding ------------------------------------------------------------------------------------

  /** Validates the form; `self` is the project being edited, if any. */
  async function readForm(c: Context, self?: Project): Promise<{ values: ProjectInput; errors: FieldErrors }> {
    const body = await c.req.parseBody();
    const values: ProjectInput = {
      url: text(body.url, 2000),
      title: text(body.title, 80),
      description: text(body.description, 240),
      madeWith: text(body.madeWith, 40),
      partners: text(body.partners, 120),
      codeUrl: text(body.codeUrl, 2000),
    };
    const errors: FieldErrors = {};
    const link = parseLink(values.url);
    if (link.ok) {
      values.url = link.url;
      const taken = store.projectByUrl(link.url);
      if (taken && taken.id !== self?.id) errors.url = alreadyThere(taken);
    } else {
      errors.url = link.error;
    }
    if (!values.title) errors.title = "Donne un titre à ton projet.";
    if (values.codeUrl) {
      const code = parseLink(values.codeUrl);
      if (code.ok) values.codeUrl = code.url;
      else errors.codeUrl = code.error;
    }
    return { values, errors };
  }
  const alreadyThere = (project: Project) => `Déjà ajouté : « ${project.title} », par ${project.author}.`;

  app.get("/ajouter", (c) => {
    if (!c.get("session")) return c.redirect("/rejoindre?suite=/ajouter");
    return page(c, "Ajouter un projet", projectForm({ values: EMPTY, errors: {} }));
  });

  app.post("/ajouter", async (c) => {
    const session = c.get("session");
    if (!session) return c.redirect("/rejoindre?suite=/ajouter", 303);
    const { values, errors } = await readForm(c);
    if (Object.keys(errors).length) return page(c, "Ajouter un projet", projectForm({ values, errors }), 400);
    const id = store.add(values, session.id, now());
    startShot(id);
    return c.redirect(`/?fait=ajoute#projet-${id}`, 303);
  });

  /** Called while the form is being filled in: visits the site and suggests a title and description. */
  app.post("/lire", async (c) => {
    if (!c.get("session")) return c.json({ error: "Reconnecte-toi pour ajouter un projet." }, 403);
    const body = await c.req.parseBody();
    const link = parseLink(String(body.url ?? ""));
    if (!link.ok) return c.json({ error: link.error }, 400);
    const taken = store.projectByUrl(link.url);
    if (taken && taken.id !== Number(body.projet)) return c.json({ error: alreadyThere(taken) }, 409);
    const result = await visit(link.url).catch(() => null);
    return c.json({
      domain: domainOf(link.url),
      title: result?.title ?? "",
      description: result?.description ?? "",
      image: result ? `data:image/jpeg;base64,${result.image.toString("base64")}` : null,
    });
  });

  // --- One project -------------------------------------------------------------------------------

  app.get("/apercus/:id{[0-9]+}", async (c) => {
    const image = await readFile(shotPath(Number(c.req.param("id")))).catch(() => null);
    if (!image) return c.notFound();
    return c.body(new Uint8Array(image), 200, {
      "Content-Type": "image/jpeg",
      "Cache-Control": "public, max-age=31536000, immutable",
    });
  });

  app.get("/projet/:id{[0-9]+}/etat", (c) => {
    const project = store.project(Number(c.req.param("id")));
    c.header("Cache-Control", "no-store");
    return c.json({ pending: !!project?.shotPending, shotAt: project?.shotAt ?? null });
  });

  const owned = (c: Context<Env>): Project | undefined => {
    const session = c.get("session");
    const project = store.project(Number(c.req.param("id")));
    return project && session && (session.admin || session.id === project.memberId) ? project : undefined;
  };

  app.get("/projet/:id{[0-9]+}/modifier", (c) => {
    const project = owned(c);
    if (!project) return notFound(c);
    return page(c, `Modifier ${project.title}`, projectForm({ values: project, errors: {}, project }));
  });

  app.post("/projet/:id{[0-9]+}/modifier", async (c) => {
    const project = owned(c);
    if (!project) return notFound(c);
    const { values, errors } = await readForm(c, project);
    if (Object.keys(errors).length) {
      return page(c, `Modifier ${project.title}`, projectForm({ values, errors, project }), 400);
    }
    store.update(project.id, values);
    if (values.url !== project.url) startShot(project.id);
    return c.redirect(`/?fait=modifie#projet-${project.id}`, 303);
  });

  app.post("/projet/:id{[0-9]+}/apercu", (c) => {
    const project = owned(c);
    if (!project) return notFound(c);
    startShot(project.id, true);
    return c.redirect(`/?fait=apercu#projet-${project.id}`, 303);
  });

  app.post("/projet/:id{[0-9]+}/retirer", async (c) => {
    const project = owned(c);
    if (!project) return notFound(c);
    store.remove(project.id);
    await rm(shotPath(project.id), { force: true });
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
    // "v2", "Version 2" and "2" are the same version.
    const values = { name: text(body.name, 30).replace(/^v(ersion)?[ .]*(?=\d)/i, ""), changes: lines(body.changes, 400) };
    const errors: Parameters<typeof versionForm>[0]["errors"] = {};
    const same = (name: string) => name.toLowerCase() === values.name.toLowerCase();
    if (!values.name) errors.name = "Donne un numéro ou un nom à cette version.";
    else if (store.versionsOf(project.id).some(({ name }) => same(name))) errors.name = `« ${values.name} » est déjà annoncée.`;
    if (!values.changes) errors.changes = "Dis en quelques mots ce qui change.";
    if (Object.keys(errors).length) return versionPage(c, project, { values, errors }, 400);
    startNotifying(store.announce(project.id, values, now()));
    // The site has changed: so has its picture.
    startShot(project.id, true);
    return c.redirect(`/?fait=version#projet-${project.id}`, 303);
  });

  app.post("/projet/:id{[0-9]+}/version/:version{[0-9]+}/retirer", (c) => {
    const project = owned(c);
    if (!project) return notFound(c);
    store.removeVersion(Number(c.req.param("version")), project.id);
    return c.redirect(`/projet/${project.id}/version`, 303);
  });

  // Following a project belongs to a browser, not to a person: no need to join.
  app.post("/abonnements", async (c) => {
    const body = await c.req.parseBody();
    const device = readDevice(body);
    const project = store.project(Number(body.projet));
    if (!device) return c.json({ error: "Les notifications de ce navigateur ne sont pas prises en charge." }, 400);
    if (!project) return c.json({ error: "Ce projet a été retiré." }, 404);
    if (body.suivre !== "oui") store.unfollow(device.endpoint, project.id);
    else if (!store.follow(device, project.id, now())) return c.json({ error: "Trop de navigateurs sont déjà abonnés." }, 503);
    return c.json({ projets: store.followedBy(device.endpoint) });
  });

  app.post("/abonnements/liste", async (c) => {
    const { endpoint } = await c.req.parseBody();
    return c.json({ projets: store.followedBy(String(endpoint)) });
  });

  app.notFound((c) => notFound(c as Context<Env>));

  return {
    app,
    /** Previews and notifications that were interrupted by a restart. */
    resume: () => {
      for (const project of store.pendingShots()) startShot(project.id);
      for (const version of store.versionsToNotify()) startNotifying(version.id);
    },
    /** Call before closing the store. */
    stop: () => {
      stopped = true;
    },
  };
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}

/** Like `text`, but keeps the line breaks. */
function lines(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.split(/\r?\n/).map((line) => text(line, max)).filter(Boolean).join("\n").slice(0, max).trim();
}

function clientAddress(c: Context): string {
  try {
    return getConnInfo(c).remote.address ?? "unknown";
  } catch {
    return "unknown";
  }
}
