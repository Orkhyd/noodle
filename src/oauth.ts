import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Store } from "./db.ts";

export type Client = { id: string; name: string; redirects: string[] };
export type Access = { memberId: number; connectionId: number; clientId: string };
export type Asked = { client: Client; redirect: string; state: string; challenge: string };
export type Request = { step: "ask"; asked: Asked } | { step: "stop"; error: string };
type Form = Record<string, string | undefined>;
type Reply = { status: 200 | 201 | 400; body: Record<string, unknown> };

const MINUTE = 60_000;
const CODE_LIFE = 5 * MINUTE;
const ACCESS_LIFE = 60 * MINUTE;
const PASS_LIFE = 30 * MINUTE;
const IDLE_LIFE = 90 * 24 * 60 * MINUTE;
const RETRY_GRACE = MINUTE;
const MAX_CLIENT = 800;
const MAX_CODES = 10;
const VERIFIER = /^[\w.~-]{43,128}$/;
const APP_SCHEMES = ["cursor:", "vscode:", "vscode-insiders:", "windsurf:"];
const LOOPBACK = ["localhost", "127.0.0.1"];

export const isLocal = (redirect: string) => LOOPBACK.includes(new URL(redirect).hostname);
export const isApp = (redirect: string) => APP_SCHEMES.includes(new URL(redirect).protocol);

function acceptable(redirect: unknown): redirect is string {
  if (typeof redirect !== "string" || !URL.canParse(redirect)) return false;
  const url = new URL(redirect);
  if (url.username || url.password || url.hash) return false;
  return (url.protocol === "https:" && /^[a-z0-9.-]+$/.test(url.hostname)) || isApp(redirect) || (url.protocol === "http:" && isLocal(redirect));
}

function samePlace(registered: string, given: string): boolean {
  if (registered === given) return true;
  if (!acceptable(given) || !isLocal(registered) || !isLocal(given)) return false;
  const withoutPort = (address: string) => {
    const url = new URL(address);
    url.port = "";
    return url.href;
  };
  return withoutPort(registered) === withoutPort(given);
}

export function createOAuth(options: { store: Store; siteUrl: string; mayUse: (memberId: number) => boolean; now: () => number }) {
  const { store, siteUrl, mayUse, now } = options;
  const resource = `${siteUrl}/mcp`;
  const key = createHmac("sha256", store.secret()).update("mcp").digest();
  const codes = new Map<string, Asked & { memberId: number; expires: number; connectionId: number | null }>();

  const signature = (kind: string, payload: string) => createHmac("sha256", key).update(`${kind}.${payload}`).digest();
  function seal(kind: string, content: unknown): string {
    const payload = Buffer.from(JSON.stringify(content)).toString("base64url");
    return `${payload}.${signature(kind, payload).toString("base64url")}`;
  }
  function open<T>(kind: string, sealed: string): T | null {
    const [payload = ""] = sealed.split(".", 1);
    const [a, b] = [Buffer.from(sealed), Buffer.from(`${payload}.${signature(kind, payload).toString("base64url")}`)];
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return JSON.parse(Buffer.from(payload, "base64url").toString()) as T;
  }

  function readClient(id: string): Client | null {
    const content = open<{ name: string; redirects: string[] }>("client", id);
    return content && { id, ...content };
  }

  function comeBack(redirect: string, state: string, answer: Record<string, string>): string {
    const url = new URL(redirect);
    for (const [name, value] of Object.entries({ ...answer, ...(state ? { state } : {}), iss: siteUrl })) url.searchParams.set(name, value);
    return url.href;
  }

  const isOver = ({ usedAt }: { usedAt: number }) => now() - usedAt > IDLE_LIFE;
  const refused = (error: string, description: string): Reply => ({ status: 400, body: { error, error_description: description } });
  const isResource = (value: string | undefined) => !value || value.replace(/\/$/, "") === resource;

  function tokens(connectionId: number, turn: number): Reply {
    return {
      status: 200,
      body: {
        access_token: seal("access", [connectionId, now() + ACCESS_LIFE]),
        token_type: "Bearer",
        expires_in: ACCESS_LIFE / 1000,
        refresh_token: seal("refresh", [connectionId, turn]),
      },
    };
  }

  function redeem(form: Form): Reply {
    const code = form.code ?? "";
    const asked = codes.get(code);
    const invalid = refused("invalid_grant", "This code is wrong, used or too old. Connect again.");
    if (!asked) return invalid;
    if (asked.connectionId !== null) {
      codes.delete(code);
      store.disconnect(asked.connectionId, asked.memberId);
      return invalid;
    }
    const verifier = form.code_verifier ?? "";
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const matches = VERIFIER.test(verifier) && asked.client.id === form.client_id && challenge === asked.challenge && (form.redirect_uri === undefined || form.redirect_uri === asked.redirect);
    if (!matches || asked.expires < now() || !mayUse(asked.memberId)) return invalid;
    asked.connectionId = store.connect(asked.memberId, asked.client, asked.redirect, now());
    asked.state = "";
    return tokens(asked.connectionId, 0);
  }

  function renew(form: Form): Reply {
    const invalid = refused("invalid_grant", "This connection has ended. Connect again.");
    const [id, turn] = open<[number, number]>("refresh", form.refresh_token ?? "") ?? [];
    const connection = id === undefined ? undefined : store.connection(id);
    if (!connection || turn === undefined || connection.clientId !== form.client_id) return invalid;
    if (!mayUse(connection.memberId)) return invalid;
    if (isOver(connection)) {
      store.disconnect(connection.id, connection.memberId);
      return invalid;
    }
    if (turn === connection.turn) {
      store.renewConnection(connection.id, now());
      return tokens(connection.id, turn + 1);
    }
    if (turn === connection.turn - 1 && now() - connection.renewedAt <= RETRY_GRACE) return tokens(connection.id, connection.turn);
    store.disconnect(connection.id, connection.memberId);
    return invalid;
  }

  return {
    resource,
    challenge: `Bearer resource_metadata="${siteUrl}/.well-known/oauth-protected-resource/mcp"`,
    aboutResource: { resource, authorization_servers: [siteUrl], bearer_methods_supported: ["header"] },
    aboutServer: {
      issuer: siteUrl,
      authorization_endpoint: `${siteUrl}/autoriser`,
      token_endpoint: `${siteUrl}/oauth/jeton`,
      registration_endpoint: `${siteUrl}/oauth/inscription`,
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
    },

    register(asked: unknown): Reply {
      const { client_name, redirect_uris } = (asked ?? {}) as { client_name?: unknown; redirect_uris?: unknown };
      if (!Array.isArray(redirect_uris) || !redirect_uris.length || !redirect_uris.every(acceptable)) {
        return refused("invalid_redirect_uri", "redirect_uris must be https, a loopback address or the scheme of a known app.");
      }
      const name = (typeof client_name === "string" ? client_name.replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").trim().slice(0, 60) : "") || "Une IA";
      const content = { name, redirects: redirect_uris };
      if (JSON.stringify(content).length > MAX_CLIENT) return refused("invalid_client_metadata", "Too many redirect_uris.");
      return {
        status: 201,
        body: {
          client_id: seal("client", content),
          client_id_issued_at: Math.floor(now() / 1000),
          client_name: name,
          redirect_uris,
          token_endpoint_auth_method: "none",
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
        },
      };
    },

    read(query: Form): Request {
      const client = readClient(query.client_id ?? "");
      if (!client) return { step: "stop", error: "Ton IA n'est pas reconnue. Retire Noodle de ses connecteurs, puis ajoute-le de nouveau." };
      const redirect = query.redirect_uri ?? (client.redirects.length === 1 ? client.redirects[0]! : "");
      if (!client.redirects.some((registered) => samePlace(registered, redirect))) {
        return { step: "stop", error: "L'adresse de retour n'est pas celle que ton IA avait annoncée." };
      }
      const state = query.state ?? "";
      const complete = query.response_type === "code" && query.code_challenge_method === "S256" && /^[\w-]{43}$/.test(query.code_challenge ?? "");
      if (!complete || !isResource(query.resource)) return { step: "stop", error: "La demande de ton IA est incomplète. Recommence la connexion depuis ton IA." };
      return { step: "ask", asked: { client, redirect, state, challenge: query.code_challenge! } };
    },

    approve(asked: Asked, memberId: number): string {
      for (const [code, { expires, connectionId }] of codes) if (expires < now() || (connectionId !== null && !store.connection(connectionId))) codes.delete(code);
      const mine = [...codes].filter(([, asked]) => asked.memberId === memberId && asked.connectionId === null);
      for (const [old] of mine.slice(0, Math.max(0, mine.length - MAX_CODES + 1))) codes.delete(old);
      const code = randomBytes(32).toString("base64url");
      codes.set(code, { ...asked, memberId, expires: now() + CODE_LIFE, connectionId: null });
      return comeBack(asked.redirect, asked.state, { code });
    },
    deny: ({ redirect, state }: Asked) => comeBack(redirect, state, { error: "access_denied" }),

    exchange(form: Form): Reply {
      if (!isResource(form.resource)) return refused("invalid_target", `The only resource here is ${resource}`);
      if (form.grant_type === "authorization_code") return redeem(form);
      if (form.grant_type === "refresh_token") return renew(form);
      return refused("unsupported_grant_type", "Use authorization_code or refresh_token.");
    },

    connectionsOf: (memberId: number) => store.connectionsOf(memberId).filter((connection) => !isOver(connection)),

    passFor: (connectionId: number, projectId: number) => seal("pass", [connectionId, projectId, now() + PASS_LIFE]),
    readPass(pass: string): { memberId: number; projectId: number } | null {
      const [id, projectId, expires] = open<[number, number, number]>("pass", pass) ?? [];
      if (id === undefined || projectId === undefined || expires === undefined || expires < now()) return null;
      const connection = store.connection(id);
      return connection && mayUse(connection.memberId) ? { memberId: connection.memberId, projectId } : null;
    },

    authenticate(header: string | undefined): Access | null {
      const [id, expires] = open<[number, number]>("access", /^Bearer +(\S+)$/i.exec(header ?? "")?.[1] ?? "") ?? [];
      if (id === undefined || expires === undefined || expires < now()) return null;
      const connection = store.connection(id);
      if (!connection || !mayUse(connection.memberId)) return null;
      if (now() - connection.usedAt > MINUTE) store.connectionUsed(id, now());
      return { memberId: connection.memberId, connectionId: id, clientId: connection.clientId };
    },
  };
}
