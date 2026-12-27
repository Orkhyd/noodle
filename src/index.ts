import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { createVisitor } from "./browser.ts";
import { openStore } from "./db.ts";
import { createGoogle, type SignIn } from "./google.ts";
import { createPush, newPushKeys } from "./push.ts";

const env = process.env;
const production = env.NODE_ENV === "production";
const dataDir = env.DATA_DIR ?? "data";
const port = Number(env.PORT ?? 3000);

const setting = (name: string) => env[name]?.trim() ?? "";
const REQUIRED = ["PUBLIC_URL", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "ADMIN_EMAIL"];
const pretend = !production && !setting("GOOGLE_CLIENT_ID");
const missing = REQUIRED.filter((name) => !setting(name));
if (!pretend && missing.length) {
  console.error(`Missing settings: ${missing.join(", ")}. See .env.example.`);
  process.exit(1);
}
const DEVELOPER = { googleId: "developer", email: "developer@localhost", name: "Dev", familyName: "" };
const signIn: SignIn = pretend
  ? { address: ({ state }) => `/connexion/retour?${new URLSearchParams({ state, code: "developer" })}`, identify: async () => DEVELOPER }
  : createGoogle({
      clientId: setting("GOOGLE_CLIENT_ID"),
      clientSecret: setting("GOOGLE_CLIENT_SECRET"),
      returnTo: new URL("/connexion/retour", setting("PUBLIC_URL")).href,
    });

mkdirSync(dataDir, { recursive: true });
const store = openStore(join(dataDir, "noodle.db"));
const visitor = createVisitor({
  executablePath: env.CHROMIUM_PATH || undefined,
  // The Docker image comes with Playwright's own browser. On a developer machine, use the installed one.
  channel: env.CHROMIUM_PATH || env.PLAYWRIGHT_BROWSERS_PATH ? undefined : (env.BROWSER_CHANNEL ?? (process.platform === "win32" ? "msedge" : "chrome")),
});

// Browsers tie their subscription to this key: losing it would mean everybody has to follow again.
const pushKeys = JSON.parse(store.setting("push", () => JSON.stringify(newPushKeys()))) as ReturnType<typeof newPushKeys>;

const { app, resume, stop } = createApp({
  store,
  visit: visitor.visit,
  isKnown: visitor.isKnown,
  opens: visitor.opens,
  photograph: visitor.photograph,
  convert: visitor.convert,
  shrink: visitor.shrink,
  signIn,
  push: createPush({ ...pushKeys, contact: env.PUBLIC_URL?.trim() || "https://example.com" }),
  pushKey: pushKeys.publicKey,
  config: {
    siteName: env.SITE_NAME?.trim() || "Noodle",
    className: env.CLASS_NAME?.trim() ?? "",
    siteUrl: new URL(setting("PUBLIC_URL") || `http://localhost:${port}`).origin,
    adminEmail: pretend ? DEVELOPER.email : setting("ADMIN_EMAIL").toLowerCase(),
    shotsDir: join(dataDir, "apercus"),
  },
});

const server = serve({ fetch: app.fetch, port, hostname: pretend ? "127.0.0.1" : undefined }, () => {
  console.log(`Noodle: http://localhost:${port}`);
  if (pretend) console.log("No Google keys: signing in makes you the admin, and only this computer can open the site.");
  resume();
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    stop();
    server.close();
    await visitor.close().catch(() => {});
    store.close();
    process.exit(0);
  });
}
