import { createHash, randomBytes } from "node:crypto";

export type Identity = { googleId: string; email: string; name: string; familyName: string };

export type SignIn = {
  address: (attempt: { state: string; verifier: string }) => string;
  identify: (answer: { code: string; verifier: string }) => Promise<Identity | null>;
};

const SIGN_IN_PAGE = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKENS = "https://oauth2.googleapis.com/token";
const NO_NAME = "Sans prénom";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

export const newAttempt = () => ({ state: randomBytes(24).toString("base64url"), verifier: randomBytes(48).toString("base64url") });

const tidy = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

export function createGoogle(options: {
  clientId: string;
  clientSecret: string;
  returnTo: string;
  tokens?: string;
  now?: () => number;
}): SignIn {
  const { clientId, clientSecret, returnTo, tokens = TOKENS, now = Date.now } = options;
  return {
    address: ({ state, verifier }) => {
      const address = new URL(SIGN_IN_PAGE);
      address.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: returnTo,
        response_type: "code",
        scope: "openid email profile",
        state,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        prompt: "select_account",
      }).toString();
      return address.href;
    },

    async identify({ code, verifier }) {
      const reply = await fetch(tokens, {
        method: "POST",
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          code_verifier: verifier,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: returnTo,
        }),
        redirect: "error",
        signal: AbortSignal.timeout(10_000),
      });
      const answer = (await reply.json().catch(() => ({}))) as { id_token?: string; error?: string };
      if (!reply.ok || !answer.id_token) {
        console.warn(`Google refused a sign-in: ${reply.status} ${tidy(answer.error, 60)}`);
        return null;
      }
      const claims = JSON.parse(Buffer.from(answer.id_token.split(".")[1] ?? "", "base64url").toString()) as Record<string, unknown>;
      const valid =
        ISSUERS.includes(String(claims.iss)) &&
        claims.aud === clientId &&
        Number(claims.exp) * 1000 > now() &&
        claims.email_verified === true &&
        typeof claims.sub === "string" &&
        claims.sub !== "";
      const email = tidy(claims.email, 254).toLowerCase();
      if (!valid || !email) return null;
      const [first = "", ...others] = tidy(claims.name, 100).split(" ");
      const given = tidy(claims.given_name, 40);
      const familyName = tidy(claims.family_name, 60);
      const shown = given && familyName ? given : (given || first).split(" ")[0] ?? "";
      return {
        googleId: String(claims.sub),
        email,
        name: !shown || shown.includes("@") ? NO_NAME : shown.slice(0, 40),
        familyName: familyName || (given ? given.split(" ").slice(1).join(" ") : tidy(others.join(" "), 60)),
      };
    },
  };
}
