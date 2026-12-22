import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { createVisitor } from "./browser.ts";
import { openStore } from "./db.ts";
import { createPush, newPushKeys } from "./push.ts";

const env = process.env;
const production = env.NODE_ENV === "production";
const dataDir = env.DATA_DIR ?? "data";
const port = Number(env.PORT ?? 3000);

const classCode = env.CLASS_CODE?.trim() || (production ? "" : "classe");
if (!classCode) {
  console.error("CLASS_CODE is not set: choose the code your classmates will type to add a project.");
  process.exit(1);
}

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
  push: createPush({ ...pushKeys, contact: env.PUBLIC_URL?.trim() || "https://example.com" }),
  pushKey: pushKeys.publicKey,
  config: {
    siteName: env.SITE_NAME?.trim() || "Noodle",
    className: env.CLASS_NAME?.trim() ?? "",
    classCode,
    adminCode: env.ADMIN_CODE?.trim() ?? "",
    trustProxy: env.TRUST_PROXY === "1",
    shotsDir: join(dataDir, "apercus"),
  },
});

const server = serve({ fetch: app.fetch, port }, () => {
  console.log(`Noodle: http://localhost:${port}`);
  if (!production && !env.CLASS_CODE) console.log(`Class code (development default): ${classCode}`);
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
