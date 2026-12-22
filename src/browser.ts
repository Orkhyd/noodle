import { type Browser, chromium, type Response } from "playwright-core";
import { startGuardProxy } from "./guard.ts";

export type Visit = { title: string; description: string; image: Buffer };
export type Visitor = (url: string, options?: { fresh?: boolean }) => Promise<Visit | null>;

const WIDTH = 1280;
const HEIGHT = 800;
/** Previews are taller than the frame they are shown in: one can scroll through them there. */
const MAX_HEIGHT = 2400;
const CACHE_MS = 10 * 60_000;
const IDLE_MS = 60_000;
const MAX_PARALLEL = 2;

/** Titles left over from project templates say nothing about the project. */
const TEMPLATE_TITLE = /^(vite( \+ .+| app)?|react app|create next app|next\.js|document|untitled|home|index|my app|app)$/i;

const clean = (value: unknown, max: number) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";

export function createVisitor(options: { channel?: string; executablePath?: string }): {
  visit: Visitor;
  close: () => Promise<void>;
} {
  let browser: Promise<Browser> | undefined;
  let idleTimer: NodeJS.Timeout | undefined;
  let running = 0;
  const waiting: (() => void)[] = [];
  const cache = new Map<string, { at: number; result: Promise<Visit | null> }>();
  const proxy = startGuardProxy();

  async function open(): Promise<Browser> {
    if (browser && !(await browser.catch(() => null))?.isConnected()) browser = undefined;
    browser ??= proxy.then(({ url }) =>
      chromium.launch({
        ...options,
        // "<-loopback>" removes Chromium's built-in exception that would let localhost skip the proxy.
        proxy: { server: url, bypass: "<-loopback>" },
        args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-quic"],
      }),
    );
    return browser;
  }

  async function closeBrowser() {
    const current = browser;
    browser = undefined;
    await (await current?.catch(() => null))?.close();
  }

  async function load(url: string): Promise<Visit | null> {
    const context = await (await open()).newContext({
      viewport: { width: WIDTH, height: HEIGHT },
      deviceScaleFactor: 0.75,
      locale: "fr-FR",
      timezoneId: "Europe/Paris",
      acceptDownloads: false,
      serviceWorkers: "block",
    });
    const deadline = setTimeout(() => void context.close().catch(() => {}), 40_000);
    try {
      const page = await context.newPage();
      // Some sites answer normally, then send browsers like this one to an error or anti-bot page
      // (claude.ai does): what counts is the page we end up on.
      let landed: Response | undefined;
      page.on("response", (response) => {
        if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) landed = response;
      });
      const turnedAway = () => !landed || landed.status() >= 400 || "cf-mitigated" in landed.headers();

      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
      if (turnedAway()) return null;
      await page.waitForLoadState("networkidle", { timeout: 6_000 }).catch(() => {});
      if (turnedAway()) return null;

      const info = await page.evaluate(() => {
        const meta = (name: string) =>
          document.querySelector<HTMLMetaElement>(`meta[name="${name}"], meta[property="${name}"]`)?.content;
        return {
          titles: [meta("og:title"), document.title],
          description: meta("description") || meta("og:description"),
          height: document.documentElement.scrollHeight,
        };
      });

      // Scroll through once so that sections revealed on scroll are visible in the capture.
      const height = Math.min(Math.max(Number(info.height) || HEIGHT, HEIGHT), MAX_HEIGHT);
      for (let y = HEIGHT / 2; y < height; y += HEIGHT / 2) {
        await page.evaluate((top) => window.scrollTo(0, top), y);
        await page.waitForTimeout(120);
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.waitForTimeout(700);

      const image = await page.screenshot({
        type: "jpeg",
        quality: 78,
        fullPage: true,
        clip: { x: 0, y: 0, width: WIDTH, height },
        animations: "disabled",
        timeout: 10_000,
      });
      if (turnedAway()) return null;
      const title = info.titles.map((value) => clean(value, 80)).find((value) => value && !TEMPLATE_TITLE.test(value));
      return { title: title ?? "", description: clean(info.description, 240), image };
    } finally {
      clearTimeout(deadline);
      await context.close().catch(() => {});
    }
  }

  async function queued(url: string): Promise<Visit | null> {
    if (running >= MAX_PARALLEL) await new Promise<void>((next) => waiting.push(next));
    else running++;
    clearTimeout(idleTimer);
    try {
      return await load(url);
    } catch (error) {
      console.warn(`Preview failed for ${url}: ${(error as Error).message.split("\n")[0]}`);
      return null;
    } finally {
      const next = waiting.shift();
      if (next) next();
      else if (--running === 0) {
        // Chromium holds a few hundred MB: don't keep it around between two additions.
        idleTimer = setTimeout(() => void closeBrowser(), IDLE_MS);
        idleTimer.unref();
      }
    }
  }

  return {
    visit(url, { fresh = false } = {}) {
      const now = Date.now();
      for (const [key, entry] of cache) if (now - entry.at > CACHE_MS) cache.delete(key);
      const known = cache.get(url);
      if (known && !fresh) return known.result;
      const result = queued(url);
      cache.set(url, { at: now, result });
      return result;
    },
    async close() {
      clearTimeout(idleTimer);
      await closeBrowser();
      (await proxy).close();
    },
  };
}
