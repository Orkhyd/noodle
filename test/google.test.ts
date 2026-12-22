import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { createGoogle, newAttempt } from "../src/google.ts";

const NOW = Date.parse("2026-12-22T10:00:00Z");
const CLAIMS = {
  iss: "https://accounts.google.com",
  aud: "client",
  exp: NOW / 1000 + 3600,
  sub: "1234",
  email: "Zoe.Martin@Gmail.com",
  email_verified: true,
  given_name: "Zoé",
  family_name: "Martin",
};

let reply: { status: number; body: string; location?: string };
let asked = new URLSearchParams();
let requests = 0;
const token = (claims: object) => ({ status: 200, body: JSON.stringify({ id_token: `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x` }) });
const server = http.createServer(async (req, res) => {
  requests++;
  asked = new URLSearchParams(await new Response(req as unknown as ReadableStream).text());
  res.writeHead(reply.status, { "content-type": "application/json", ...(reply.location ? { location: reply.location } : {}) }).end(reply.body);
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
after(() => server.close());

const google = createGoogle({
  clientId: "client",
  clientSecret: "secret",
  returnTo: "https://noodle.test/connexion/retour",
  tokens: `http://127.0.0.1:${(server.address() as AddressInfo).port}/token`,
  now: () => NOW,
});
const answer = { code: "the-code", verifier: "the-verifier" };

test("the address sent to Google ties the answer to this attempt", () => {
  const attempt = newAttempt();
  const address = new URL(google.address(attempt));
  assert.equal(address.origin + address.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  const { state, code_challenge, scope, redirect_uri, response_type } = Object.fromEntries(address.searchParams);
  assert.deepEqual(
    { state, code_challenge, scope, redirect_uri, response_type },
    {
      state: attempt.state,
      code_challenge: createHash("sha256").update(attempt.verifier).digest("base64url"),
      scope: "openid email profile",
      redirect_uri: "https://noodle.test/connexion/retour",
      response_type: "code",
    },
  );
  assert.ok(!address.href.includes(attempt.verifier) && !address.href.includes("secret"));
  assert.notEqual(newAttempt().state, attempt.state);
});

test("Google's answer says who it is", async () => {
  reply = token(CLAIMS);
  assert.deepEqual(await google.identify(answer), { googleId: "1234", email: "zoe.martin@gmail.com", name: "Zoé", familyName: "Martin" });
  assert.deepEqual(Object.fromEntries(asked), {
    grant_type: "authorization_code",
    code: "the-code",
    code_verifier: "the-verifier",
    client_id: "client",
    client_secret: "secret",
    redirect_uri: "https://noodle.test/connexion/retour",
  });
  for (const [changes, expected] of [
    [{ name: "Zoé Martin" }, ["Zoé", "Martin"]],
    [{ given_name: "Zoé Martin" }, ["Zoé", "Martin"]],
    [{ given_name: "Marie Claire", family_name: "Martin" }, ["Marie Claire", "Martin"]],
    [{ name: "zoe.martin@gmail.com" }, ["Sans prénom", ""]],
    [{}, ["Sans prénom", ""]],
  ] as const) {
    reply = token({ ...CLAIMS, given_name: undefined, family_name: undefined, ...changes });
    const identity = await google.identify(answer);
    assert.deepEqual([identity?.name, identity?.familyName], expected, "neither a full name nor an address is shown to the class");
  }
});

test("an answer meant for someone else, expired or not verified is refused", async () => {
  for (const change of [
    { iss: "https://pirate.fr" },
    { aud: "another-site" },
    { exp: NOW / 1000 - 1 },
    { exp: undefined },
    { email_verified: false },
    { email_verified: undefined },
    { sub: undefined },
    { email: undefined },
  ]) {
    reply = token({ ...CLAIMS, ...change });
    assert.equal(await google.identify(answer), null, JSON.stringify(change));
  }
});

test("a refusal, an odd answer or a redirection signs nobody in", async (t) => {
  t.mock.method(console, "warn", () => {});
  reply = { status: 400, body: '{"error":"invalid_grant"}' };
  assert.equal(await google.identify(answer), null);
  reply = { status: 200, body: "<html>" };
  assert.equal(await google.identify(answer), null);
  reply = { status: 307, body: "", location: "/elsewhere" };
  requests = 0;
  await assert.rejects(google.identify(answer));
  assert.equal(requests, 1, "the secret is only sent to Google's own address");
});
