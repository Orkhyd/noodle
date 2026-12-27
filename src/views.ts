import { readFileSync } from "node:fs";
import { html, raw } from "hono/html";
import { STRIPE } from "../public/bowl.js";
import { noodle } from "../public/noodle.js";
import { letters } from "../public/wordmark.js";
import { periodOf, shortDate, since } from "./dates.ts";
import { type Connection, type Member, madeBy, type Project, type ProjectInput, type Version, type VersionInput } from "./db.ts";
import { domainOf, forgeOf, kindOf } from "./links.ts";
import { MAX_PICTURES } from "./media.ts";
import { isApp, isLocal } from "./oauth.ts";
import { countTags, SUGGESTED, tagsOf } from "./tags.ts";

type Markup = ReturnType<typeof html>;
export type Session = Pick<Member, "id" | "name"> & { admin: boolean };
export type Viewer = { person: Member | null; session: Session | null; waiting: number };
export type Site = { name: string; className: string; url: string };
export type Theme = "auto" | "light" | "dark";
export type FieldErrors = Partial<Record<keyof ProjectInput | "image", string>>;

export const NEW_IMAGE = "nouvelle";
const PROPOSED_TAGS = 16;

const TOOLS = ["Claude Code", "Claude", "Cursor", "Lovable", "v0", "Bolt", "Replit", "Codex", "Windsurf", "GitHub Copilot"];

/** "Version 2.0", or the name itself when it is not a number. */
export const versionLabel = (name: string) => (/^\d/.test(name) ? `Version ${name}` : name);

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count > 1 ? many : one}`;

function menu({ person, session, waiting }: Viewer, here: (path: string) => Markup | string): Markup {
  if (!person) return html`<a class="sign-in" href="/connexion"${here("/connexion")}>Se connecter</a>`;
  if (!session) return html`<a href="/connexion"${here("/connexion")}>${person.status === "refused" ? "Demande refusée" : "Demande en attente"}</a>`;
  return html`<a href="/ia"${here("/ia")}>Mon IA</a>
        ${session.admin ? html`<a href="/personnes"${here("/personnes")}>Personnes${waiting ? html`<mark aria-label="${plural(waiting, "demande")}">${waiting}</mark>` : ""}</a>` : ""}
        <a class="me" href="/moi" aria-label="${session.name}, ton compte"${here("/moi")}>${session.name}</a>`;
}

const THEMES: [theme: Theme, name: string][] = [["auto", "automatique"], ["light", "clair"], ["dark", "sombre"]];

export const themeOf = (value: unknown): Theme => THEMES.find(([theme]) => theme === value)?.[0] ?? "auto";

const themeSwitch = () => html`<form class="theme" method="post" action="/theme">
        ${THEMES.map(([theme, name]) => html`<button name="theme" value="${theme}" aria-label="Passer au thème ${name}" title="Passer au thème ${name}"></button>`)}
      </form>`;

const icon = readFileSync(new URL("../public/favicon.svg", import.meta.url), "utf8");
const hat = html`<g class="hat">
  <path d="M37 73L14 62M61 49L47 28M90 39L90 16" stroke="currentColor" stroke-width="7" stroke-linecap="round"/>
  ${raw(icon.match(/<g id="(?:noodles|bowl)">.*?<\/g>/gs)?.join("") ?? "")}
  <path class="stripe" d="${STRIPE}"/>
</g>`;
const wordmark = html`<svg viewBox="10 -2 944 269" fill="currentColor" aria-hidden="true">
  ${letters.map(({ line, fill }, i) => html`<g>
    ${line ? html`<path class="outline" d="${line()}" stroke="currentColor" stroke-width="51" fill="none"/>` : ""}
    ${fill ? html`<path class="solid" d="${fill()}"/>` : ""}
    ${i === 0 ? hat : ""}
  </g>`)}
</svg>`;

function drawing(kind: "large" | "small"): Markup {
  const { width, height, pieces, tail, seamFrom, unlaid } = noodle(kind);
  const stroke = (name: string, d: string, from: number, part = "") => html`<path class="${name}" data-from="${from.toFixed(1)}" d="${d}"${part ? raw(` data-part="${part}"`) : ""}/>`;
  const { line, tip } = unlaid;
  const loose = (name: string) => html`${stroke(`${name} round`, tip, 0, "tip")}${stroke(name, line, seamFrom, "line")}`;
  const layers = [...pieces, tail].map((piece) => {
    const end = `${piece.round ? " round" : ""}${piece.ring ? " ring" : ""}`;
    return {
      ground: stroke(`ground-line${end}`, piece.line, piece.from),
      dough: html`<g mask="url(#dough-${kind})">${stroke(`shade${end}`, piece.shade, piece.shadeFrom)}</g>${stroke(`edge${end}`, piece.line, piece.from)}${stroke(`body${end}`, piece.line, piece.from)}${stroke(`shine${end}`, piece.shine, piece.shineFrom)}`,
    };
  });
  const box = `viewBox="0 0 ${width} ${height}" aria-hidden="true"`;
  return html`<svg class="noodle thread ${kind}" ${raw(box)}>
    <g class="ground">${loose("ground-line")}</g>
    ${loose("edge")}${loose("body")}${stroke("shine round", line, seamFrom, "line")}
  </svg>
  <svg class="noodle word ${kind}" ${raw(box)}>
    <mask id="dough-${kind}" maskUnits="userSpaceOnUse" x="-60" y="-20" width="${width + 80}" height="${height + 60}">${pieces.map((piece) => html`<path class="dough${piece.round ? " round" : ""}" d="${piece.line}"/>`)}</mask>
    <g class="ground">${layers.map(({ ground }) => ground)}</g>
    ${layers.map(({ dough }) => dough)}
  </svg>`;
}
const drawings = [drawing("large"), drawing("small")];

const hero = html`<div class="hero">
  ${drawings}
  <h1><span>Régale-toi avec</span> <span>ce qu’on a cook</span></h1>
  <svg class="sparks" viewBox="0 0 80 70" aria-hidden="true"><path d="M22 60L2 50M42 40L30 20M68 30L67 8"/></svg>
  <svg class="flat-bowl" viewBox="54 56 104 80" aria-hidden="true"><path d="M58.8 131C52.5 109.6 61.7 92 74.8 84L70.6 77.2L110.6 63.1L111.6 71C127 69.2 145 77 153.5 97.7C124 114.4 92.3 125.5 58.8 131Z"/><path class="stripe" d="${STRIPE}"/></svg>
  <canvas aria-hidden="true"></canvas>
  <button class="bowl" type="button" aria-label="Lancer le bol" hidden></button>
</div>`;

const classicFiles = (home: boolean) => html`<link rel="stylesheet" href="/classic/style.css?v=1">
  ${home ? html`<script type="module" src="/classic/hero.js?v=1"></script>` : ""}
  <script type="module" src="/classic/panel.js?v=1"></script>
  <script type="module" src="/classic/app.js?v=1"></script>`;

const lookSwitch = (classic: boolean) => html`<form class="look" method="post" action="/allure"><button name="allure" value="${classic ? "nouille" : "ancienne"}">${classic ? "Nouveau thème" : "Ancien thème"}</button></form>`;

export function layout(site: Site, viewer: Viewer, page: { title?: string; path: string; theme: Theme; classic?: boolean; body: Markup }): Markup {
  const home = page.path === "/";
  const { classic = false } = page;
  const [paper, night] = classic ? ["#ffffff", "#121214"] : ["#fff1d6", "#271d17"];
  const className = site.className ? html`<span class="class-name">${site.className}</span>` : "";
  const here = (path: string) => (path === page.path ? raw(' aria-current="page"') : "");
  const wornIn = (scheme: Theme) => (page.theme === "auto" ? `(prefers-color-scheme: ${scheme})` : page.theme === scheme ? "all" : "not all");
  return html`<!doctype html>
<html lang="fr" data-theme="${page.theme}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <meta name="color-scheme" content="${page.theme === "auto" ? "light dark" : page.theme}">
  <meta name="theme-color" media="${wornIn("light")}" content="${paper}">
  <meta name="theme-color" media="${wornIn("dark")}" content="${night}">
  <meta name="theme-color" content="#f58021">
  <meta property="og:site_name" content="${site.name}">
  <meta property="og:title" content="Pose ton projet, teste ceux de la classe">
  <meta property="og:description" content="Sites, jeux, applis ou extensions, tout se regarde et se suit sans compte. Pour ajouter le tien, colle son adresse ou laisse ton IA s'en charger.">
  <meta property="og:image" content="${site.url}/embed.png?v=3">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="Le logo de Noodle : le mot noodle en blanc sur fond orange, un bol de nouilles renversé sur le n.">
  <meta name="twitter:card" content="summary_large_image">
  <title>${page.title ? `${page.title} · ${site.name}` : site.name}</title>
  <link rel="icon" href="/favicon.svg?v=3" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/icon-192.png?v=3">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="preload" href="/fonts/archivo.woff2" as="font" type="font/woff2" crossorigin>
  ${classic ? classicFiles(home) : html`${home ? html`<link rel="preload" href="/cooper.woff2" as="font" type="font/woff2" crossorigin>` : ""}
  <link rel="stylesheet" href="/style.css?v=16">
  ${home ? html`<script type="module" src="/reveal.js"></script>
  <script type="module" src="/pour.js"></script>
  ${["gl", "strand", "noodle", "wordmark", "tint", "carousel", "follow", "keys", "shuffle"].map((name) => html`<link rel="modulepreload" href="/${name}.js">`)}
  <script type="module" src="/hero.js?v=9"></script>` : ""}
  <script type="module" src="/panel.js?v=13"></script>
  <script type="module" src="/app.js?v=7"></script>`}
  <script type="module" src="/theme.js"></script>
</head>
<body>
  <a class="skip" href="#main">Aller au contenu</a>
  <header class="top${home ? " masthead" : ""}">
    ${home ? "" : html`<a class="brand" href="/"><img src="/favicon.svg?v=3" alt="" width="34" height="34">${site.name}</a>${className}`}
    <div class="top-actions">
      ${home ? themeSwitch() : ""}
      <nav class="menu" aria-label="Menu">${menu(viewer, here)}</nav>
      ${home ? "" : themeSwitch()}
      <a class="button" href="/ajouter"${here("/ajouter")}>Ajouter<span> un projet</span></a>
    </div>
    ${home ? html`<a class="brand" href="/" aria-label="${site.name}">${wordmark}</a>${className}` : ""}
  </header>
  <main id="main">${page.body}</main>
  <footer class="foot"><span>Des trucs à changer\u00a0? <a href="https://github.com/Orkhyd/noodle" target="_blank" rel="noopener">Contribue sur GitHub</a></span>${lookSwitch(classic)}</footer>
</body>
</html>`;
}

type Pictured = Pick<Project, "id" | "title" | "shotAt" | "shotPending" | "ownImages">;

const isPending = (project: Pictured) => !project.ownImages.length && project.shotPending;

const ownPictures = ({ id, ownImages }: Pick<Project, "id" | "ownImages">) => ownImages.map((name) => `/apercus/${id}/${name}`);

function pictureOf(project: Pictured): string {
  const { id, shotAt } = project;
  const [cover] = ownPictures(project);
  if (cover) return cover;
  return shotAt ? `/apercus/${id}?v=${shotAt}` : "";
}

function shot(project: Pictured, classic = false): Markup {
  const picture = pictureOf(project);
  const small = picture.replace(/(?=\?|$)/, "/petite");
  const source = classic ? html`src="${picture}"` : html`src="${small}" data-full="${picture}"`;
  return html`<div class="shot tint-${project.id % 5}" ${isPending(project) ? raw(`data-pending="${project.id}"`) : ""}>
    <span class="cover" aria-hidden="true">${project.title}</span>
    ${isPending(project) ? html`<span class="shot-note">Aperçu en cours…</span>` : ""}
    ${picture ? html`<img ${source} alt="" loading="lazy" decoding="async">` : ""}
  </div>`;
}

export function slidesOf(project: Project): { src: string; video: string }[] {
  const own = ownPictures(project);
  if (own.length) return own.length > 1 ? own.map((src) => ({ src, video: "" })) : [];
  return project.media.map(({ video }, index) => ({ src: `/apercus/${project.id}/${index}?v=${project.shotAt}`, video }));
}

function detailsOf(text: string): Markup {
  const blocks: { listed: boolean; lines: string[] }[] = [];
  for (const line of text.split("\n")) {
    const item = /^[-–•*]\s+(.+)$/.exec(line)?.[1];
    const last = blocks.at(-1);
    if (item && last?.listed) last.lines.push(item);
    else blocks.push({ listed: !!item, lines: [item ?? line] });
  }
  return html`<div class="details">${blocks.map(({ listed, lines }) => (listed ? html`<ul>${lines.map((line) => html`<li>${line}</li>`)}</ul>` : html`<p>${lines[0]}</p>`))}</div>`;
}

function versionLine(version: Version, now: number): Markup {
  return html`<p><strong>${versionLabel(version.name)}</strong>, <time datetime="${new Date(version.createdAt).toISOString()}">${shortDate(version.createdAt, now)}</time></p>
    <p class="changes">${version.changes}</p>`;
}

const personLink = (name: string) => html`<a href="/?q=${encodeURIComponent(name)}" data-search="${name}">${name}</a>`;

function card(project: Project, now: number, options: { sticker: string; versions: Version[]; canEdit: boolean; mine: boolean; classic: boolean }): Markup {
  const [latest, ...older] = options.versions;
  const kind = kindOf(project.url);
  const bare = !pictureOf(project) && !isPending(project);
  const tags = tagsOf(project);
  const others = [...project.coauthors.map(({ name }) => personLink(name)), ...(project.partners ? [html`${project.partners}`] : [])];
  const words = [project.title, ...tags, project.description, project.details, project.author, ...project.coauthors.map(({ name }) => name), project.partners, project.madeWith, domainOf(project.url)];
  const meta = html`<p class="meta">
      ${personLink(project.author)}${others.length ? html` avec ${others.map((other, index) => html`${index ? ", " : ""}${other}`)}` : ""}, <time datetime="${new Date(project.createdAt).toISOString()}">${shortDate(project.createdAt, now)}</time>
    </p>`;
  return html`<li class="card" id="projet-${project.id}" data-kind="${kind}" data-tags="${JSON.stringify(tags)}" data-words="${words.join(" ")}" data-media="${JSON.stringify(slidesOf(project))}" ${project.ownImages.length ? "data-own" : ""}>
    ${shot(project, options.classic)}
    ${options.sticker ? html`<span class="sticker">${options.sticker}</span>` : ""}
    <h3><a class="visit" href="${project.url}" target="_blank" rel="noopener">${project.title}</a></h3>
    <p class="domain">${domainOf(project.url)}</p>
    ${options.classic ? "" : meta}
    ${project.description ? html`<p class="description">${project.description}</p>` : ""}
    ${project.details ? detailsOf(project.details) : ""}
    ${tags.length ? html`<p class="tags">${tags.map((tag) => html`<a href="/?tag=${encodeURIComponent(tag)}" data-tag="${tag}">${tag}</a>`)}</p>` : ""}
    ${options.classic ? meta : ""}
    ${
      project.madeWith || project.codeUrl || options.canEdit
        ? html`<p class="extras">
            ${project.madeWith ? html`<a href="/?q=${encodeURIComponent(project.madeWith)}" data-search="${project.madeWith}">${project.madeWith}</a>` : ""}
            ${project.codeUrl ? html`<a class="code" data-forge="${forgeOf(project.codeUrl)}" href="${project.codeUrl}" target="_blank" rel="noopener">Voir le code</a>` : ""}
            ${options.mine && !project.codeUrl && kind !== "code" ? html`<a href="/projet/${project.id}/modifier#codeUrl">Ajouter le dépôt</a>` : ""}
            ${options.mine && bare ? html`<a href="/projet/${project.id}/modifier#image">Ajouter des images</a>` : ""}
            ${
              options.canEdit
                ? html`<a href="/projet/${project.id}/version">Annoncer une version</a>
                  <a href="/projet/${project.id}/modifier" aria-label="Modifier ${project.title}">Modifier</a>`
                : ""
            }
          </p>`
        : ""
    }
    ${
      latest
        ? html`<div class="versions">
            ${versionLine(latest, now)}
            ${older.length ? html`<details><summary>Versions précédentes</summary>${older.map((version) => versionLine(version, now))}</details>` : ""}
          </div>`
        : ""
    }
  </li>`;
}

const waitingPanel = html`<div class="stage waiting" aria-hidden="true">
      <div class="head"><i class="bone title"></i><i class="bone action"></i></div>
      <div class="screen"><i class="bone"></i></div>
    </div>`;

export function gallery(options: {
  projects: Project[];
  /** Of all projects, newest first. */
  versions: Version[];
  pushKey: string;
  session: Session | null;
  now: number;
  /** End of the visitor's previous visit; null the first time. */
  lastVisit: number | null;
  invitations: Project[];
  notice?: string;
  classic?: boolean;
}): Markup {
  const { projects, versions, pushKey, session, now, lastVisit, invitations, notice, classic = false } = options;
  if (projects.length === 0) {
    return html`<section class="empty">
      <h1>Aucun projet pour l'instant.</h1>
      <p>Colle le lien d'un site, d'un jeu, d'un artefact Claude ou d'un dépôt : il s'affichera ici avec un aperçu, et toute la classe pourra l'ouvrir.</p>
      <a class="button" href="/ajouter">Ajouter le premier projet</a>
    </section>`;
  }

  const versionsOf = Map.groupBy(versions, (version) => version.projectId);

  // What happened since the previous visit, except what this person did.
  const unseen = (project: Project, at: number | undefined) =>
    lastVisit !== null && at !== undefined && at > lastVisit && !madeBy(project, session?.id);
  const isNew = (project: Project) => unseen(project, project.createdAt);
  const isUpdated = (project: Project) => !isNew(project) && unseen(project, versionsOf.get(project.id)?.[0]?.createdAt);
  const news = [
    [projects.filter(isNew).length, "nouveau", "nouveaux"] as const,
    [projects.filter(isUpdated).length, "mis à jour", "mis à jour"] as const,
  ].filter(([count]) => count > 0);

  const groups = new Map<string, Project[]>();
  for (const project of projects) {
    const period = periodOf(project.createdAt, now);
    groups.set(period, [...(groups.get(period) ?? []), project]);
  }

  const tags = countTags(projects.map(tagsOf));

  return html`
    ${classic ? "" : html`${hero}${raw('<div class="board"><div class="list">')}`}
    ${notice ? html`<p class="notice" role="status">${notice}</p>` : ""}
    ${invitations.map(
      (project) => html`<section class="invitation" aria-label="Invitation">
        <p><strong>${project.author}</strong> t'invite sur «\u00a0${project.title}\u00a0». Si tu acceptes, ton prénom s'affiche dessus et tu pourras modifier le projet.</p>
        <div class="choices">
          <form method="post" action="/projet/${project.id}/rejoindre"><button class="button">Accepter</button></form>
          <form method="post" action="/projet/${project.id}/quitter"><button class="button quiet">Refuser</button></form>
        </div>
      </section>`,
    )}
    ${raw(classic ? "<h1" : "<h2")} class="tally">
      <span class="gallery-title">Projets de la classe</span>
      <span role="status" aria-atomic="true">
        <span class="total">${projects.length}</span>
        <span class="results"></span>
      </span>
    ${raw(classic ? "</h1>" : "</h2>")}
    ${
      news.length > 0 && lastVisit !== null
        ? html`<p class="news">${news.map(([count, one, many], index) => html`${index ? " et " : ""}<mark>${plural(count, one, many)}</mark>`)} ${since(lastVisit, now)}</p>`
        : ""
    }

    <div class="filters" ${classic ? "hidden" : ""}>
      <input type="search" id="search" placeholder="Projet, prénom ou outil" aria-label="Chercher un projet, un prénom, un outil" autocomplete="off">
      ${classic ? "" : html`<kbd aria-hidden="true">/</kbd>`}
      ${
        tags.length
          ? html`<button type="button" class="filter-toggle" aria-label="Filtres" aria-controls="tags" aria-expanded="false">
              <svg width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" aria-hidden="true">
                <path d="M2 7h3m6 0h11m-20 10h11m6 0h3"/><circle cx="8" cy="7" r="3"/><circle cx="16" cy="17" r="3"/>
              </svg><span>Filtres</span>
            </button>
            <div class="tag-filters" id="tags" role="group" aria-label="Filtrer par tag">
              <button type="button" data-tag-filter="" aria-pressed="true">Tout</button>
              ${tags.map(([tag, count]) => html`<button type="button" data-tag-filter="${tag}" aria-pressed="false">${tag} <span>${count}</span></button>`)}
            </div>
            <button type="button" class="active-tag" hidden></button>`
          : ""
      }
    </div>
    <p class="no-match" role="status" hidden>Aucun projet ne correspond. <button type="button" class="link" id="clear">Tout réafficher</button></p>

    ${[...groups].map(
      ([period, items]) => html`<section class="period">
        <div class="period-label"><h2>${period}</h2><p>${plural(items.length, "projet")}</p></div>
        <ul class="cards">
          ${items.map((project) =>
            card(project, now, {
              classic,
              versions: versionsOf.get(project.id) ?? [],
              sticker: isNew(project) ? "Nouveau" : isUpdated(project) ? versionLabel(versionsOf.get(project.id)?.[0]?.name ?? "") : "",
              canEdit: !!session && (session.admin || madeBy(project, session.id)),
              mine: madeBy(project, session?.id),
            }),
          )}
        </ul>
      </section>`,
    )}
    ${classic ? "" : raw("</div>")}
    <aside id="panel" aria-label="Projet sélectionné" data-push-key="${pushKey}">${classic ? "" : waitingPanel}</aside>
    ${classic ? "" : raw("</div>")}`;
}

export function signInPage({ next, error }: { next: string; error?: string }): Markup {
  return html`<section class="narrow">
    <h1>Se connecter</h1>
    <p>Pas besoin de compte pour regarder ou suivre des projets. Connecte-toi seulement pour ajouter les tiens.</p>
    ${error ? html`<p class="error" role="alert">${error}</p>` : ""}
    <a class="google" href="/connexion/google?suite=${encodeURIComponent(next)}"><img src="/google.svg" alt="" width="20" height="20">Continuer avec Google</a>
    <p class="hint">La première fois, l'admin doit accepter ta demande.</p>
  </section>`;
}

const alertsButton = (pushKey: string, path: string, label: string, done: string) =>
  html`<div id="alerts" data-push-key="${pushKey}" data-path="${path}" data-label="${label}" data-done="${done}"></div>`;

const googleAccount = (person: Member) => html`<p class="hint">Compte Google : ${person.email}</p>
    <form method="post" action="/quitter"><button class="button quiet">Se déconnecter</button></form>`;

export function decisionPage({ person, pushKey }: { person: Member; pushKey: string }): Markup {
  return html`<section class="narrow">
    ${
      person.status === "refused"
        ? html`<h1>Ta demande n'a pas été acceptée</h1>
            <p>Tu peux toujours regarder et suivre les projets. Si c'est une erreur, parles-en à l'admin.</p>`
        : html`<h1>Ta demande est envoyée</h1>
            <p>Dès que l'admin l'aura acceptée, tu pourras ajouter ton projet ici, sans te reconnecter.</p>
            ${alertsButton(pushKey, "/connexion/alertes", "Me prévenir quand c'est accepté", "Tu recevras une notification ici dès que ta demande sera acceptée.")}`
    }
    <a class="button" href="/">Voir les projets</a>
    ${googleAccount(person)}
  </section>`;
}

const placeOf = (redirect: string) => (isLocal(redirect) ? "une application de ton ordinateur" : isApp(redirect) ? `l'application ${new URL(redirect).protocol.slice(0, -1)}` : new URL(redirect).host);

export function consentPage(options: { siteName: string; address: string; client: string; redirect: string; name: string }): Markup {
  const { siteName, address, client, redirect, name } = options;
  return html`<section class="narrow">
    <h1>Connecter ton IA</h1>
    <p>${name}, «\u00a0${client}\u00a0» demande à gérer tes projets sur ${siteName} à ta place.</p>
    <p>L'accès sera donné à <strong>${placeOf(redirect)}</strong>.</p>
    <ul class="rights">
      <li>Voir tes projets, en ajouter, les modifier et les retirer.</li>
      <li>Annoncer des versions aux personnes qui te suivent.</li>
      <li>Aucun accès aux projets des autres, sauf ceux que tu partages avec eux.</li>
    </ul>
    <form method="post" action="${address}" class="choices">
      <button class="button" name="reponse" value="oui">Autoriser</button>
      <button class="button quiet" name="reponse" value="non">Refuser</button>
    </form>
    <p class="hint">N'autorise que si tu viens de lancer cette connexion toi-même. Tu peux la couper à tout moment sur la page «\u00a0Mon IA\u00a0».</p>
  </section>`;
}

export function aiPage(options: { siteName: string; address: string; connections: Connection[]; now: number }): Markup {
  const { siteName, address, connections, now } = options;
  return html`<section class="narrow wide">
    <h1>Connecter ton IA</h1>
    <p>Demande-lui ensuite d'ajouter tes projets, de les mettre à jour ou d'annoncer une version, sans remplir de formulaire.</p>

    <h2>Claude, sur le web ou l'application</h2>
    <ol class="steps">
      <li>Ouvre <a href="https://claude.ai/customize/connectors" target="_blank" rel="noopener">les connecteurs de Claude</a>, puis «\u00a0Add\u00a0» et «\u00a0Add custom connector\u00a0».</li>
      <li>Colle cette adresse : <code class="copy">${address}</code></li>
      <li>Clique sur «\u00a0Connect\u00a0» et autorise l'accès ici.</li>
    </ol>

    <h2>Claude Code</h2>
    <ol class="steps">
      <li>Dans un terminal : <code class="copy">claude mcp add --transport http --scope user noodle ${address}</code></li>
      <li>Dans Claude Code, tape <code>/mcp</code>, choisis noodle et connecte-toi.</li>
    </ol>

    <h2>ChatGPT, Cursor et les autres</h2>
    <p>Ajoute un serveur MCP distant avec la même adresse. L'IA t'enverra ici pour autoriser l'accès : il n'y a pas de clé à copier.</p>

    <h2>Ce que tu peux lui dire</h2>
    <ul class="steps">
      <li>«\u00a0Ajoute ce projet sur ${siteName}.\u00a0»</li>
      <li>«\u00a0Fais 4 captures de mon projet et mets-les sur ${siteName}.\u00a0»</li>
      <li>«\u00a0Décris les fonctionnalités de mon projet sur ${siteName}.\u00a0»</li>
      <li>«\u00a0Mets à jour la description de mon jeu sur ${siteName}.\u00a0»</li>
      <li>«\u00a0Annonce la version 2 sur ${siteName}, avec ce qu'on vient de changer.\u00a0»</li>
    </ul>

    ${
      connections.length
        ? html`<h2>IA connectées</h2>
            <ul class="people">${connections.map(
              (connection) => html`<li>
                <div><p><strong>${connection.name}</strong></p><p>Accès donné à ${placeOf(connection.redirect)}, dernière activité : ${shortDate(connection.usedAt, now)}</p></div>
                <form method="post" action="/ia/${connection.id}/retirer"><button class="link" aria-label="Déconnecter ${connection.name}">Déconnecter</button></form>
              </li>`,
            )}</ul>`
        : ""
    }
  </section>`;
}

export function accountPage(options: { person: Member; value: string; theme: Theme; error?: string; notice?: string }): Markup {
  const { person, value, theme: worn, error, notice } = options;
  return html`<section class="narrow">
    ${notice ? html`<p class="notice" role="status">${notice}</p>` : ""}
    <h1>Ton compte</h1>
    <form method="post" action="/moi" class="fields" novalidate>
      ${field("name", "Prénom affiché", value, error, {
        attributes: 'maxlength="40" required autocomplete="given-name"',
        hint: `C'est «\u00a0${person.name}\u00a0» qui s'affiche pour la classe. Si quelqu'un a le même prénom, le début de ton nom s'ajoute tout seul.`,
      })}
      <button class="button">Enregistrer</button>
    </form>
    <div class="themes">
      <h2 id="themes">Thème</h2>
      <form class="choices" method="post" action="/theme" aria-labelledby="themes">
        ${THEMES.map(([theme, name]) => html`<button class="button quiet" name="theme" value="${theme}" aria-pressed="${String(theme === worn)}">${name[0]?.toUpperCase()}${name.slice(1)}</button>`)}
      </form>
    </div>
    ${googleAccount(person)}
  </section>`;
}

type Person = Member & { admin: boolean; projects: number };

export function peoplePage(options: { people: Person[]; pushKey: string; now: number }): Markup {
  const { people, pushKey, now } = options;
  const act = (person: Person, action: "accepter" | "refuser", label: string, look: string) =>
    html`<form method="post" action="/personnes/${person.id}/${action}"><button class="${look}" aria-label="${label} : ${person.fullName}">${label}</button></form>`;
  const line = (person: Person, actions: Markup | string) => html`<li>
      <div>
        <p><strong>${person.fullName}</strong>${person.name === person.fullName ? "" : html` <span>affiché «\u00a0${person.name}\u00a0»</span>`}</p>
        <p>${person.email || "Pas encore de compte Google"}${person.status === "waiting" ? `, ${shortDate(person.createdAt, now)}` : ""}${person.projects ? `, ${plural(person.projects, "projet")}` : ""}</p>
        <details>
          <summary>Changer le nom affiché</summary>
          <form method="post" action="/personnes/${person.id}/nom" class="choices">
            <input name="name" value="${person.givenName}" maxlength="40" required autocomplete="off" aria-label="Nom affiché de ${person.fullName}">
            <button class="button quiet">Enregistrer</button>
          </form>
        </details>
      </div>
      ${actions}
    </li>`;
  const group = (title: string, status: Member["status"], actions: (person: Person) => Markup | string, empty = "") => {
    const members = people.filter((person) => person.status === status);
    if (!members.length && !empty) return "";
    return html`<h2>${title}</h2>${members.length ? html`<ul class="people">${members.map((person) => line(person, actions(person)))}</ul>` : html`<p class="hint">${empty}</p>`}`;
  };
  return html`<section class="narrow wide">
    <h1>Personnes</h1>
    <p>Seules les personnes que tu acceptes peuvent ajouter des projets.</p>
    ${alertsButton(pushKey, "/personnes/alertes", "Me prévenir des demandes", "Tu recevras une notification ici à la prochaine demande.")}
    ${group("Demandes", "waiting", (person) => html`<div class="choices">${act(person, "accepter", "Accepter", "button")}${act(person, "refuser", "Refuser", "button quiet")}</div>`, "Aucune demande en attente.")}
    ${group("Acceptées", "accepted", (person) => (person.admin ? html`<span>Admin</span>` : act(person, "refuser", "Retirer l'accès", "link")))}
    ${group("Refusées", "refused", (person) => act(person, "accepter", "Accepter", "link"))}
    <p class="hint">Retirer l'accès à quelqu'un laisse ses projets en place : tu peux les retirer un par un depuis la liste.</p>
  </section>`;
}

type FieldOptions = { hint?: string; optional?: boolean; attributes?: string; textarea?: boolean; status?: boolean };

function field(name: string, label: string, value: string, error: string | undefined, options: FieldOptions): Markup {
  const describedBy = [error ? `${name}-erreur` : "", options.hint ? `${name}-aide` : ""].filter(Boolean).join(" ");
  const attributes = raw(
    `id="${name}" name="${name}" ${options.attributes ?? ""} ${describedBy ? `aria-describedby="${describedBy}"` : ""} ${error ? 'aria-invalid="true"' : ""}`,
  );
  return html`<div class="field">
      <label for="${name}">${label}${options.optional ? html` <span>facultatif</span>` : ""}</label>
      ${options.textarea ? html`<textarea ${attributes}>${value}</textarea>` : html`<input ${attributes} value="${value}">`}
      <p class="error" id="${name}-erreur" role="alert" ${error ? "" : "hidden"}>${error ?? ""}</p>
      ${options.hint ? html`<p class="hint" id="${name}-aide">${options.hint}</p>` : ""}
      ${options.status ? html`<p class="hint" id="${name}-etat" role="status"></p>` : ""}
    </div>`;
}

export type Team = { people: { id: number; name: string; pending: boolean }[]; chosen: number[] };

const teamField = ({ people, chosen }: Team) => html`<fieldset class="team">
    <legend>Avec qui <span>facultatif</span></legend>
    <input type="hidden" name="coauteurs[]" value="">
    <div>${people.map(({ id, name, pending }) => html`<label><input type="checkbox" name="coauteurs[]" value="${id}" ${chosen.includes(id) ? "checked" : ""}> ${name}${pending ? html` <span>invitation envoyée</span>` : ""}</label>`)}</div>
    <p class="hint">Chaque personne verra une invitation sur la page d'accueil. Si elle accepte, elle pourra modifier le projet et annoncer des versions.</p>
  </fieldset>`;

const imagesField = (options: { project?: Project | undefined; images: string[]; error: string | undefined }) => html`<div class="field">
    <label for="image">Images <span>facultatif</span></label>
    <input type="hidden" name="ordre[]" value="">
    ${options.project?.ownImages.map((name) => html`<input type="hidden" name="vues[]" value="${name}">`) ?? ""}
    <ul class="pictures" id="pictures" data-max="${MAX_PICTURES}">${options.images.map(
      (name, index) => html`<li><img src="/apercus/${options.project?.id}/${name}" alt="Image ${index + 1}"><label><input type="checkbox" name="ordre[]" value="${name}" checked> Garder</label></li>`,
    )}</ul>
    <input id="image" name="image" type="file" multiple accept="image/png,image/jpeg,image/webp" aria-describedby="image-erreur image-aide" ${options.error ? raw('aria-invalid="true"') : ""}>
    <p class="error" id="image-erreur" role="alert" ${options.error ? "" : "hidden"}>${options.error ?? ""}</p>
    <p class="hint" id="image-aide">Jusqu'à ${MAX_PICTURES}, la première sert de couverture. Elles remplacent l'aperçu automatique : pratique pour montrer plusieurs écrans, une extension ou une appli mobile. PNG, JPEG ou WebP, 8\u00a0Mo max chacune.</p>
  </div>`;

export function projectForm(options: {
  values: ProjectInput;
  errors: FieldErrors;
  usedTags: string[];
  team: Team | null;
  canLeave: boolean;
  images: string[];
  /** Set when editing. */
  project?: Project;
}): Markup {
  const { values, errors, usedTags, team, canLeave, images, project } = options;
  const proposed = [...new Set([...SUGGESTED, ...usedTags])].slice(0, PROPOSED_TAGS);
  const input = (name: Exclude<keyof ProjectInput, "tags">, label: string, config: FieldOptions) => field(name, label, values[name], errors[name], config);

  const sample = project ?? { id: 0, title: values.title || "Ton projet", shotAt: null, shotPending: 0, ownImages: [] };

  return html`<section class="editor">
    <div>
      <h1>${project ? `Modifier ${project.title}` : "Ajouter un projet"}</h1>
      <form method="post" enctype="multipart/form-data" class="fields" id="project-form" novalidate>
        <div class="required-fields">
          ${input("url", "Adresse du projet", {
            attributes: `inputmode="url" autocomplete="off" spellcheck="false" maxlength="2000" required placeholder="https://mon-projet.vercel.app" ${project || Object.keys(errors).length ? "" : "autofocus"}`,
            hint: "Colle un lien public. On te proposera un titre et un aperçu.",
          })}
          ${input("title", "Titre", { attributes: 'maxlength="80" required autocomplete="off"' })}
        </div>
        <p class="optional-label">Informations facultatives</p>
        <details class="options"${errors.description || errors.details ? raw(" open") : ""}>
          <summary>Description et détails</summary>
          ${input("description", "En une phrase", {
            textarea: true,
            optional: true,
            attributes: 'maxlength="240" rows="3"',
          })}
          ${input("details", "Détails", {
            textarea: true,
            optional: true,
            attributes: 'maxlength="2000" rows="6"',
            hint: "Les fonctionnalités, comment ça marche, ce qui arrive bientôt… Commence une ligne par un tiret pour faire une liste.",
          })}
        </details>
        <details class="options"${errors.tags || errors.image || errors.codeUrl ? raw(" open") : ""}>
          <summary>Images, tags et code</summary>
          ${field("tags", "Tags", values.tags.join(", "), errors.tags, {
            optional: true,
            attributes: 'autocomplete="off" autocapitalize="none" placeholder="jeu, quiz"',
            hint: "Pour aider les autres à trouver ton projet. 5 max, séparés par des virgules.",
          })}
          <div class="suggestions" role="group" aria-label="Tags proposés" hidden>${proposed.map((tag) => html`<button type="button" data-suggest="${tag}" aria-pressed="false">${tag}</button>`)}</div>
          ${imagesField({ project, images, error: errors.image })}
          ${input("codeUrl", "Dépôt du code", {
            optional: true,
            status: true,
            attributes: 'inputmode="url" maxlength="2000" autocomplete="off" spellcheck="false" placeholder="https://github.com/toi/mon-projet"',
            hint: "Un dépôt public, pour que les autres puissent voir le code ou le lancer chez eux. Utile si le lien mène à une démo.",
          })}
        </details>
        <details class="options"${errors.madeWith || errors.partners ? raw(" open") : ""}>
          <summary>Équipe et outils</summary>
          ${input("madeWith", "Fait avec", { optional: true, attributes: 'maxlength="40" list="outils" autocomplete="off"' })}
          <datalist id="outils">${TOOLS.map((tool) => html`<option value="${tool}"></option>`)}</datalist>
          ${team?.people.length ? teamField(team) : ""}
          ${input("partners", team?.people.length ? "D'autres personnes" : "Avec qui", {
            optional: true,
            attributes: 'maxlength="120" autocomplete="off"',
            hint: team?.people.length ? "Les prénoms de celles qui n'ont pas de compte ici." : "Les prénoms des autres, si vous étiez plusieurs.",
          })}
        </details>
        <button class="button">${project ? "Enregistrer" : "Ajouter le projet"}</button>
      </form>
      ${project ? "" : html`<p class="shortcut">Tu préfères passer par ton IA&#8239;? <a href="/ia">Connecte-la</a>.</p>`}
      ${
        project
          ? html`<div class="danger">
              ${project.ownImages.length ? "" : html`<form method="post" action="/projet/${project.id}/apercu"><button class="link">Refaire l'aperçu</button></form>`}
              ${canLeave ? html`<form method="post" action="/projet/${project.id}/quitter"><button class="link">Quitter le projet</button></form>` : ""}
              ${
                team
                  ? html`<details>
                <summary>Retirer le projet</summary>
                <p>Le projet disparaît d'ici pour tout le monde, définitivement. Le site lui-même n'est pas touché.</p>
                <form method="post" action="/projet/${project.id}/retirer"><button class="button warn">Retirer ${project.title}</button></form>
              </details>`
                  : ""
              }
            </div>`
          : ""
      }
    </div>
    <aside class="preview" aria-label="Aperçu de la carte">
      <div class="card" id="preview" ${project || (values.url && !errors.url) ? "" : "hidden"}>
        ${shot(sample)}
        <h3>${values.title || sample.title}</h3>
        <p class="domain">${values.url && !errors.url ? domainOf(values.url) : ""}</p>
        <p class="description">${values.description}</p>
      </div>
      <p class="hint" id="preview-status" role="status"></p>
    </aside>
  </section>`;
}

export function versionForm(options: {
  project: Project;
  versions: Version[];
  followers: number;
  values: VersionInput;
  errors: Partial<Record<keyof VersionInput, string>>;
  now: number;
}): Markup {
  const { project, versions, followers, values, errors, now } = options;
  return html`<section class="narrow">
    <h1>Nouvelle version de ${project.title}</h1>
    <p>${
      followers === 0
        ? "Personne ne suit encore ce projet. La version sera quand même affichée dessus."
        : `${followers === 1 ? "1 personne qui suit ce projet recevra" : `${followers} personnes qui suivent ce projet recevront`} une notification. Garde ça pour les grosses nouveautés.`
    }</p>
    <form method="post" class="fields" novalidate>
      ${field("name", "Version", values.name, errors.name, {
        attributes: 'maxlength="30" required autocomplete="off" placeholder="2.0" autofocus',
        hint: "Un numéro ou un nom.",
      })}
      ${field("changes", "Ce qui change", values.changes, errors.changes, { textarea: true, attributes: 'maxlength="400" rows="4" required' })}
      <button class="button">Annoncer la version</button>
    </form>
    ${
      versions.length
        ? html`<div class="danger">
            <h2>Déjà annoncées</h2>
            <ul>
              ${versions.map(
                (version) => html`<li><span>${versionLabel(version.name)}, ${shortDate(version.createdAt, now)}</span>
                  <form method="post" action="/projet/${project.id}/version/${version.id}/retirer"><button class="link" aria-label="Retirer ${versionLabel(version.name)}">Retirer</button></form></li>`,
              )}
            </ul>
          </div>`
        : ""
    }
  </section>`;
}

export function messagePage(title: string, text: string): Markup {
  return html`<section class="empty"><h1>${title}</h1><p>${text}</p><a class="button" href="/">Voir les projets</a></section>`;
}
