import { isIP } from "node:net";
import { isPublicIPv4 } from "./guard.ts";

export type Kind = "site" | "game" | "artifact" | "code";

export type ParsedLink = { ok: true; url: string } | { ok: false; error: string };

export const MAX_LINK = 2000;
const TOO_LONG = "Cette adresse est trop longue (2\u00a0000 caractères max). Colle un lien plus court.";
const NOT_A_LINK = "Cette adresse ne ressemble pas à un lien. Exemple : https://mon-projet.vercel.app";
const LOCAL_LINK =
  "Cette adresse n'existe que sur ton ordinateur ou ton réseau. Mets ton projet en ligne, puis colle son adresse publique.";

/** Turns what someone pasted into one canonical URL, so the same project can't be added twice. */
export function parseLink(input: string): ParsedLink {
  const text = input.trim();
  if (!text) return { ok: false, error: "Colle l'adresse de ton projet." };
  if (text.length > MAX_LINK) return { ok: false, error: TOO_LONG };

  // "localhost:3000" would otherwise parse as a URL whose scheme is "localhost:".
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text);
  if (!hasScheme && /^(javascript|data|mailto|file|blob|vbscript):/i.test(text)) return { ok: false, error: NOT_A_LINK };

  let url: URL;
  try {
    url = new URL(hasScheme ? text : `https://${text}`);
  } catch {
    return { ok: false, error: NOT_A_LINK };
  }

  if (url.protocol === "file:") return { ok: false, error: LOCAL_LINK };
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false, error: NOT_A_LINK };
  if (url.username || url.password) {
    return { ok: false, error: "Ce lien contient un identifiant ou un mot de passe. Retire-le avant de le partager." };
  }

  url.hostname = url.hostname.replace(/\.+$/, "");
  const host = url.hostname;
  if (host === "localhost" || /\.(localhost|local|lan|home|internal)$/.test(host) || host.startsWith("[")) {
    return { ok: false, error: LOCAL_LINK };
  }
  if (isIP(host) === 4 && !isPublicIPv4(host)) return { ok: false, error: LOCAL_LINK };
  if (!host.includes(".")) return { ok: false, error: NOT_A_LINK };

  for (const key of [...url.searchParams.keys()]) {
    if (key.startsWith("utm_")) url.searchParams.delete(key);
  }
  const link = url.href.replace(/^(https?:\/\/[^/]+)\/$/, "$1");
  return link.length > MAX_LINK ? { ok: false, error: TOO_LONG } : { ok: true, url: link };
}

export const asksToSignIn = (link: string) => /(^|[/_-])(log|sign)[-_]?in([/_-]|$)/i.test(new URL(link).pathname);

export function kindOf(link: string): Kind {
  const { hostname, pathname } = new URL(link);
  const host = hostname.replace(/^www\./, "");
  if (host === "claude.site" || host.endsWith(".claude.site")) return "artifact";
  if (host === "claude.ai" && /\/artifacts?\//.test(pathname)) return "artifact";
  if (host.endsWith(".itch.io")) return "game";
  if (["github.com", "gitlab.com", "codeberg.org", "bitbucket.org"].includes(host)) return "code";
  return "site";
}

export type Forge = "github" | "gitlab" | "azure" | "gitea" | "other";

export function forgeOf(link: string): Forge {
  const host = domainOf(link);
  if (host === "github.com") return "github";
  if (host === "dev.azure.com" || host.endsWith(".visualstudio.com")) return "azure";
  if (host.includes("gitlab")) return "gitlab";
  if (host.includes("gitea")) return "gitea";
  return "other";
}

export function domainOf(link: string): string {
  return new URL(link).host.replace(/^www\./, "");
}
