const base = process.argv[2] ?? "https://noodle.orkhyd.com";
const PATIENCE = 30_000;

const checks: [path: string, expected: string, passes: (reply: Response, body: string) => boolean][] = [
  ["/sante", "ok", (reply, body) => reply.ok && body === "ok"],
  ["/", "the gallery", (reply, body) => reply.ok && body.includes('class="brand"')],
  ["/style.css", "a style sheet that browsers check at each visit", (reply) => reply.ok && /^text\/css/.test(reply.headers.get("content-type") ?? "") && reply.headers.get("cache-control") === "no-cache"],
  ["/panel.js", "a script", (reply) => reply.ok && /javascript/.test(reply.headers.get("content-type") ?? "")],
  ["/fonts/archivo.woff2", "the font", (reply) => reply.ok],
  ["/projet/0/etat", "JSON", (reply, body) => reply.ok && JSON.parse(body).pending === false],
  ["/ajouter", "a redirection to the sign-in page", (reply) => reply.headers.get("location") === "/connexion?suite=/ajouter"],
  ["/mcp", "a request to sign in", (reply) => reply.status === 401 && !!reply.headers.get("www-authenticate")?.includes(new URL("/.well-known/oauth-protected-resource/mcp", base).href)],
  ["/.well-known/oauth-protected-resource/mcp", "the address of the MCP server", (reply, body) => reply.ok && JSON.parse(body).resource === new URL("/mcp", base).href],
  ["/.well-known/oauth-authorization-server", "how AIs sign in", (reply, body) => reply.ok && JSON.parse(body).issuer === new URL(base).origin],
  ["/connexion/google", "a redirection to Google that comes back here", (reply) => {
    const address = reply.headers.get("location") ?? "";
    return address.startsWith("https://accounts.google.com/") && new URL(address).searchParams.get("redirect_uri") === new URL("/connexion/retour", base).href;
  }],
];

const deadline = Date.now() + PATIENCE;

async function check([path, expected, passes]: (typeof checks)[number]): Promise<string | null> {
  for (;;) {
    const got = await fetch(new URL(path, base), { redirect: "manual", signal: AbortSignal.timeout(10_000) })
      .then(async (reply) => (passes(reply, await reply.text()) ? null : `status ${reply.status}`))
      .catch((error: Error) => error.message);
    if (got === null) return null;
    if (Date.now() > deadline) return `${path}: expected ${expected}, got ${got}`;
    await new Promise((done) => setTimeout(done, 1000));
  }
}

const problems = (await Promise.all(checks.map(check))).filter((problem) => problem !== null);
for (const problem of problems) console.error(`✖ ${problem}`);
if (problems.length) process.exitCode = 1;
else console.log(`✔ ${base} answers (${checks.length} checks)`);
