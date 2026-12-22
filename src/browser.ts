import { type Browser, type BrowserContext, type BrowserContextOptions, chromium, type Page, type Response } from "playwright-core";
import { startGuardProxy } from "./guard.ts";
import { kindOf } from "./links.ts";
import { chooseMedia, type ImageType, type Media } from "./media.ts";

export type Visit = { title: string; description: string; image: Buffer; media: Media[] };
export type Visitor = (url: string, options?: { fresh?: boolean }) => Promise<Visit | null>;
export type Converter = (image: Buffer, type: ImageType) => Promise<Buffer | null>;

const WIDTH = 1280;
const HEIGHT = 800;
/** Previews are taller than the frame they are shown in: one can scroll through them there. */
const MAX_HEIGHT = 2400;
const CACHE_MS = 10 * 60_000;
const IDLE_MS = 60_000;
const MAX_PARALLEL = 2;
const MAX_GIF = 5_000_000;
const MAX_OWN_HEIGHT = 1600;
const IMAGES_AT_ONCE = 3;
const COMMON: BrowserContextOptions = { locale: "fr-FR", timezoneId: "Europe/Paris", acceptDownloads: false, serviceWorkers: "block" };

/** Titles left over from project templates say nothing about the project. */
const TEMPLATE_TITLE = /^(vite( \+ .+| app)?|react app|create next app|next\.js|document|untitled|home|index|my app|app)$/i;

const clean = (value: unknown, max: number) =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";

export function createVisitor(options: { channel?: string; executablePath?: string }): {
  visit: Visitor;
  opens: (url: string) => Promise<boolean>;
  convert: Converter;
  close: () => Promise<void>;
} {
  let browser: Promise<Browser> | undefined;
  let idleTimer: NodeJS.Timeout | undefined;
  let running = 0;
  let converting = 0;
  let lastConversion: Promise<unknown> = Promise.resolve();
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

  async function copyImage(context: BrowserContext, { image, video }: { image: string; video: string }): Promise<Media | null> {
    const page = await context.newPage();
    try {
      const reply = await page.goto(image, { timeout: 10_000 });
      if (!reply?.ok() || !reply.headers()["content-type"]?.startsWith("image/")) return null;
      const body = await reply.body();
      if (body.subarray(0, 4).toString() === "GIF8" && body.length <= MAX_GIF) return { image: body, type: "gif", video };
      return { image: await page.locator("img").screenshot({ type: "jpeg", quality: 80, timeout: 10_000 }), type: "jpg", video };
    } catch {
      return null;
    } finally {
      await page.close().catch(() => {});
    }
  }

  async function mediaOf(page: Page): Promise<Media[]> {
    const wanted = chooseMedia(
      await page.evaluate(() => ({
        images: [...document.querySelectorAll<HTMLAnchorElement>(".screenshot_list a")].map((link) => link.href),
        videos: [...document.querySelectorAll<HTMLIFrameElement>(".video_embed_widget iframe")].map((frame) => frame.src),
        cover: document.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.content ?? "",
      })),
    );
    if (!wanted.length) return [];
    const context = await (await open()).newContext({ ...COMMON, viewport: { width: WIDTH, height: HEIGHT } });
    try {
      const copies: (Media | null)[] = [];
      for (let i = 0; i < wanted.length; i += IMAGES_AT_ONCE) {
        copies.push(...(await Promise.all(wanted.slice(i, i + IMAGES_AT_ONCE).map((item) => copyImage(context, item)))));
      }
      return copies.filter((copy) => copy !== null);
    } finally {
      await context.close().catch(() => {});
    }
  }

  async function load<T>(url: string, use: (page: Page, turnedAway: () => boolean) => Promise<T | null>): Promise<T | null> {
    const context = await (await open()).newContext({ ...COMMON, viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 0.75 });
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
      return turnedAway() ? null : await use(page, turnedAway);
    } finally {
      clearTimeout(deadline);
      await context.close().catch(() => {});
    }
  }

  async function capture(page: Page, turnedAway: () => boolean): Promise<Visit | null> {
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
    const media = kindOf(page.url()) === "game" ? await mediaOf(page).catch(() => []) : [];
    return { title: title ?? "", description: clean(info.description, 240), image, media };
  }

  async function queued<T>(url: string, use: Parameters<typeof load<T>>[1]): Promise<T | null> {
    if (running >= MAX_PARALLEL) await new Promise<void>((next) => waiting.push(next));
    else running++;
    clearTimeout(idleTimer);
    try {
      return await load(url, use);
    } catch (error) {
      console.warn(`Preview failed for ${url}: ${(error as Error).message.split("\n")[0]}`);
      return null;
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
      closeWhenIdle();
    }
  }

  function closeWhenIdle() {
    if (running || converting) return;
    // Chromium holds a few hundred MB: don't keep it around between two additions.
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => void closeBrowser(), IDLE_MS);
    idleTimer.unref();
  }

  async function redraw(image: Buffer, type: ImageType): Promise<Buffer | null> {
    let context: BrowserContext | undefined;
    try {
      context = await (await open()).newContext({ ...COMMON, viewport: { width: WIDTH, height: HEIGHT } });
      const page = await context.newPage();
      const size = `max-width: ${WIDTH}px; max-height: ${MAX_OWN_HEIGHT}px`;
      await page.setContent(`<body style="margin: 0"><img style="display: block; ${size}" src="data:${type};base64,${image.toString("base64")}">`, { timeout: 15_000 });
      const picture = page.locator("img");
      if (!(await picture.evaluate((node: HTMLImageElement) => node.naturalWidth))) return null;
      return await picture.screenshot({ type: "jpeg", quality: 82, timeout: 10_000 });
    } catch (error) {
      console.warn(`A picture could not be converted: ${(error as Error).message.split("\n")[0]}`);
      return null;
    } finally {
      await context?.close().catch(() => {});
    }
  }

  function convert(image: Buffer, type: ImageType): Promise<Buffer | null> {
    clearTimeout(idleTimer);
    converting++;
    const converted = lastConversion.then(() => redraw(image, type)).finally(() => {
      converting--;
      closeWhenIdle();
    });
    lastConversion = converted;
    return converted;
  }

  return {
    visit(url, { fresh = false } = {}) {
      const now = Date.now();
      for (const [key, entry] of cache) if (now - entry.at > CACHE_MS) cache.delete(key);
      const known = cache.get(url);
      if (known && !fresh) return known.result;
      const result = queued(url, capture);
      cache.set(url, { at: now, result });
      return result;
    },
    opens: async (url) => (await queued(url, async () => true)) === true,
    convert,
    async close() {
      clearTimeout(idleTimer);
      await closeBrowser();
      (await proxy).close();
    },
  };
}
