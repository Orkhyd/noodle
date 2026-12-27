import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright-core";
import type { Project, ProjectInput } from "../src/db.ts";
import { noodle } from "../public/noodle.js";
import { gallery, layout, projectForm } from "../src/views.ts";

const site = { name: "Noodle", className: "", url: "http://localhost" };
const viewer = { person: null, session: null, waiting: 0 };
const blank: ProjectInput = { title: "", description: "", details: "", url: "", codeUrl: "", madeWith: "", tags: [], partners: "" };
const projects: Project[] = ["Atlas", "Studio", "Piano", "Jardin"].map((title, i) => ({
  ...blank, id: i + 1, title, url: `https://example.org/${i}`, author: i ? "Lou" : "Noé", memberId: i ? 2 : 1,
  coauthors: [], createdAt: 1, shotAt: null, shotPending: 0, media: [], ownImages: [],
  tags: [i === 2 ? "musique" : "outil"], description: "Un projet de la classe.",
  details: i ? "- Exemple de fonctionnalité\n".repeat(12) : "",
}));

test("each shadow starts on its own strand, never before or after it", () => {
  for (const kind of ["large", "small"] as const) {
    const { pieces, tail, seamFrom } = noodle(kind);
    const starts = [...pieces, tail].sort((a, b) => a.from - b.from);
    starts.forEach((piece, i) => {
      const next = starts[i + 1]?.from ?? seamFrom;
      assert.ok(piece.shadeFrom >= piece.from && piece.shadeFrom < next, `${kind} ${i}`);
    });
  }
});

test("gallery and project editor", async (t) => {
  const executablePath = process.env.CHROMIUM_PATH ?? ["/usr/bin/chromium"].find(existsSync);
  const channel = executablePath || existsSync(chromium.executablePath()) ? undefined : process.env.BROWSER_CHANNEL ?? (process.platform === "win32" ? "msedge" : "chrome");
  const browser = await chromium.launch({ executablePath, channel });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", hasTouch: true });
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));
  page.setDefaultTimeout(4000);

  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (url.origin !== site.url) return route.abort();
    if (route.request().isNavigationRequest()) {
      const body = path === "/"
        ? gallery({ projects, versions: [], invitations: [], pushKey: "", session: null, now: 1, lastVisit: null })
        : projectForm({
            values: blank, errors: url.search ? { tags: "Cinq tags au plus." } : {}, images: [], team: null, canLeave: false, usedTags: [],
          });
      return route.fulfill({ contentType: "text/html", body: String(await layout(site, viewer, { path, theme: "auto", body })) });
    }
    if (path === "/fonts/archivo.woff2") return route.fulfill({ path: "node_modules/@fontsource-variable/archivo/files/archivo-latin-standard-normal.woff2" });
    if (path.startsWith("/three/")) return route.fulfill({ path: `node_modules/three/build/${path.split("/").at(-1)}` });
    if (/^\/[\w.-]+\.(js|css|svg|woff2)$/.test(path)) return route.fulfill({ path: `public${path}` });
    return route.abort();
  });

  const row = (id: number) => page.locator(`#projet-${id} .visit`);
  const current = page.locator('.visit[aria-current="true"]');
  const search = page.locator("#search");
  const go = async (path: string) => {
    await page.goto(site.url + path);
    await page.evaluate(() => document.fonts.ready);
  };

  await t.test("the gallery renders the complete masthead before scripts, with no modal or layout shift", async () => {
    const response = await page.goto(site.url);
    assert.ok(response);
    const html = await response.text();
    assert.match(html, /class="top masthead"/);
    assert.match(html, /id="bowl"/);
    await page.evaluate(() => document.fonts.ready);
    const logo = page.locator(".masthead .brand svg");
    assert.equal(await logo.locator(":scope > g").count(), 6);
    assert.equal(await logo.locator(".hat").getAttribute("transform"), null);
    const first = await row(1).boundingBox();
    await page.locator(".brand").press("Enter");
    assert.equal(await page.locator("dialog").count(), 0);
    assert.deepEqual(await current.allTextContents(), ["Atlas"]);
    assert.deepEqual(await row(1).boundingBox(), first);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await go("/");
    const moving = () => page.waitForFunction(() => {
      const pose = document.querySelector(".hat")?.getAttribute("transform");
      return pose && pose !== "rotate(0 106 112)";
    });
    await moving();
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForSelector('.hat[transform="rotate(0 106 112)"]');
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.locator(".brand").press("Enter");
    await moving();
    assert.equal(await page.locator("dialog").count(), 0);
    await page.emulateMedia({ reducedMotion: "reduce" });
  });

  await t.test("five quick taps open Night Shift on demand and leave the gallery intact", async () => {
    await go("/");
    const logo = page.locator(".masthead .brand");
    const shop = page.getByRole("dialog", { name: "Noodle · Service de nuit" });
    const chef = shop.getByRole("button", { name: "Saluer le chef" });
    const heart = shop.locator("#hearts use").first();
    await logo.click({ clickCount: 4 });
    assert.equal(await page.evaluate(() => performance.getEntriesByType("resource").some(({ name }) => name.includes("night-shift"))), false);
    await go("/");
    await logo.click({ clickCount: 5 });
    await shop.waitFor();
    assert.ok(await chef.evaluate((button) => button === document.activeElement));
    assert.equal(await heart.getAttribute("opacity"), "0");
    await page.keyboard.press("Space");
    assert.equal(await heart.getAttribute("opacity"), "1");
    await chef.tap();
    assert.equal(await heart.getAttribute("opacity"), "0");
    await page.keyboard.press("Escape");
    await page.locator("dialog").waitFor({ state: "detached" });
    assert.ok(await logo.evaluate((link) => link === document.activeElement));
    assert.deepEqual(await current.allTextContents(), ["Atlas"]);
    await logo.click({ clickCount: 5 });
    const close = shop.getByRole("button", { name: "Fermer" });
    await close.waitFor();
    const button = await close.boundingBox();
    const cross = await close.locator("path").boundingBox();
    assert.ok(button && cross);
    assert.equal(cross.x + cross.width / 2, button.x + button.width / 2);
    assert.equal(cross.y + cross.height / 2, button.y + button.height / 2);
    await close.tap();
    await page.locator("dialog").waitFor({ state: "detached" });
  });

  await t.test("filtering, no matches and clearing keep one shareable preview", async () => {
    await go("/");
    const filters = page.locator(".filter-toggle");
    assert.equal(await filters.getAttribute("aria-expanded"), "false");
    await filters.click();
    await page.keyboard.press("Escape");
    assert.equal(await filters.getAttribute("aria-expanded"), "false");
    await filters.click();
    await page.locator('[data-tag-filter="musique"]').click();
    assert.equal(await page.locator(".results").innerText(), "1 projet sur 4");
    assert.equal(await page.locator(".period-label p").innerText(), "1 projet");
    await page.locator(".active-tag").click();
    await page.reload();
    assert.deepEqual(await current.allTextContents(), ["Piano"]);
    await search.fill("zzz");
    assert.equal(await current.count(), 0);
    assert.equal(await page.locator("#panel").isVisible(), false);
    await page.locator("#clear").click();
    assert.deepEqual(await current.allTextContents(), ["Atlas"]);
    await row(3).click();
    await search.fill("Atlas");
    await search.clear();
    await page.reload();
    assert.equal(await page.locator("#panel h2").innerText(), "Atlas");
    await page.locator("#projet-2 > .meta a").click();
    assert.equal(await search.inputValue(), "Lou");
    assert.equal(await page.locator(".card:visible").count(), 3);
  });

  await t.test("keyboard focus moves independently of the selected project", async () => {
    await go("/");
    const action = page.locator(".buttons > a").first();
    const y = await action.evaluate((el) => el.getBoundingClientRect().top);
    await search.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    assert.deepEqual(await current.allTextContents(), ["Studio"]);
    await row(2).press("Enter");
    assert.equal(await page.locator("#panel h2:focus").count(), 1);
    for (let i = 0; i < 6 && !(await page.locator(".follow:focus").count()); i++) await page.keyboard.press("Tab");
    assert.equal(await page.locator(".follow:focus").count(), 1);
    assert.equal(await page.locator("#panel h2").innerText(), "Studio");
    assert.equal(await action.evaluate((el) => el.getBoundingClientRect().top), y);
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#projet-2 .visit:focus").count(), 1);
    await page.locator(".brand").click();
    assert.deepEqual(await current.allTextContents(), ["Studio"]);
  });

  await t.test("the noodle follows the list, whatever is filtered or chosen", async () => {
    await go("/");
    const gap = () => page.evaluate(() => {
      const strand = document.querySelector<SVGPathElement>('.noodle.large .body[data-part="line"]');
      const shot = document.querySelector(".card.selected .shot");
      if (!strand || !shot) return Infinity;
      const [svg, box] = [strand.ownerSVGElement!.getBoundingClientRect(), shot.getBoundingClientRect()];
      const scale = svg.width / 1440;
      const y = (box.top + box.height / 2 - svg.top) / scale;
      const dots = Array.from({ length: Math.ceil(strand.getTotalLength() / 4) }, (_, i) => {
        const { x, y } = strand.getPointAtLength(i * 4);
        return [x, y] as const;
      });
      const beside = dots.reduce((best, dot) => (Math.abs(dot[1] - y) < Math.abs(best[1] - y) ? dot : best), dots[0]!);
      return Math.abs(beside[1] - y) > 8 ? Infinity : box.left - (beside[0] * scale + svg.left);
    });
    for (const id of [1, 3, 4]) {
      await row(id).click();
      const left = await gap();
      assert.ok(left > 0 && left < 40, `project ${id}: the noodle is ${left} px left of its picture`);
    }
    await search.fill("Studio");
    await page.waitForTimeout(100);
    assert.ok((await gap()) < 40);
    await search.fill("zzz");
    await page.waitForTimeout(100);
    assert.equal(await page.locator(".glow").isVisible(), false);
    assert.equal(await page.locator(".noodle.word.large").isVisible(), true);
  });

  await t.test("the noodle ends before the footer, whatever is shown", async () => {
    for (const width of [1100, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await go("/");
      for (const typed of ["", "Jardin", "zzz"]) {
        await search.fill(typed);
        await page.waitForTimeout(80);
        const gap = await page.evaluate(() => document.querySelector(".foot span")!.getBoundingClientRect().top - document.querySelector('.thread.large .edge[data-part="tip"]')!.getBoundingClientRect().bottom);
        assert.ok(gap > 8, `${gap} px left at ${width} px with "${typed}"`);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await t.test("a whole row picks its project, and focus adds no second outline", async () => {
    await go("/");
    for (const id of [2, 4]) {
      await page.locator(`#projet-${id} .shot`).click();
      assert.equal(await current.count(), 1);
      assert.equal(await page.locator(`#projet-${id} .visit[aria-current="true"]`).count(), 1);
    }
    await search.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    const drawn = await page.locator(".card:has(.visit:focus)").evaluate((card) => ({
      extra: getComputedStyle(card, "::after").content,
      title: getComputedStyle(card.querySelector(".visit")!).textDecorationLine,
    }));
    assert.deepEqual(drawn, { extra: "none", title: "underline" });
  });

  await t.test("the keyboard reaches everything, on any layout", async () => {
    await go("/");
    const key = (name: string, shiftKey = false) => page.evaluate(([key, shiftKey]) => {
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }));
    }, [name, shiftKey] as const);
    await page.evaluate(() => {
      window.open = () => null;
      document.addEventListener("click", (event) => {
        const link = (event.target as Element).closest<HTMLAnchorElement>("a.open");
        if (!link) return;
        event.preventDefault();
        document.body.dataset.opened = link.href;
      }, true);
    });
    for (const [name, title] of [["j", "Studio"], ["ArrowDown", "Piano"], ["k", "Studio"], ["G", "Jardin"], ["j", "Jardin"], ["g", "Atlas"]] as const) {
      await key(name);
      assert.deepEqual(await current.allTextContents(), [title], name);
    }
    for (const name of ["j", "j", "j", "k"]) await key(name);
    assert.deepEqual(await current.allTextContents(), ["Piano"]);
    await page.waitForFunction(() => document.querySelector("#panel h2")?.textContent === "Piano");
    await key("g");
    await key("j");
    await key("o");
    assert.equal(await page.locator("body").getAttribute("data-opened"), "https://example.org/1");
    await key("/", true);
    assert.equal(await page.locator("#search:focus").count(), 1);
    await page.keyboard.type("jk");
    assert.equal(await search.inputValue(), "jk");
    await search.clear();
    await key("?");
    assert.equal(await page.locator("dialog").count(), 0);
    await key("Escape");
    assert.equal(await page.locator(".visit:focus").count(), 1);
    await key("?", true);
    assert.equal(await page.getByRole("dialog", { name: "Raccourcis clavier" }).isVisible(), true);
    await page.keyboard.press("Escape");
    await page.locator("dialog").waitFor({ state: "detached" });
    assert.equal(await page.locator(".visit:focus").count(), 1);
  });

  await t.test("the noodle pours itself on arrival, then leaves the finished drawing", async () => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto(site.url);
    const inked = () => page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>(".pour");
      const pixels = canvas?.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height).data;
      return pixels ? pixels.filter((_, i) => i % 4 === 3 && pixels[i]).length : 0;
    });
    await page.waitForSelector(".pour", { state: "attached" });
    await page.waitForTimeout(250);
    const early = await inked();
    await page.waitForTimeout(400);
    assert.ok(early > 0 && (await inked()) > early);
    await page.waitForSelector(".noodle.word.large.drawn");
    await page.waitForSelector(".pour", { state: "detached" });
    assert.equal(await page.locator(".noodle.word.large").evaluate((svg) => getComputedStyle(svg).visibility), "visible");
    await page.emulateMedia({ reducedMotion: "reduce" });
  });

  await t.test("filtering slides the rows and pours the noodle into its new shape, even when typing fast", async () => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await go("/");
    await page.waitForSelector(".noodle.word.large.drawn");
    await page.waitForTimeout(500);
    const lengths = await page.evaluate(async () => {
      const line = document.querySelector<SVGPathElement>('.thread.large .body[data-part="line"]')!;
      const field = document.querySelector<HTMLInputElement>("#search")!;
      const type = (value: string) => {
        field.value = value;
        field.dispatchEvent(new Event("input"));
      };
      const seen = [line.getTotalLength()];
      const watch = async (frames: number) => {
        for (let i = 0; i < frames; i++) {
          await new Promise(requestAnimationFrame);
          seen.push(line.getTotalLength());
        }
      };
      type("Jar");
      await watch(6);
      type("Jardin");
      await watch(6);
      type("");
      await watch(60);
      return seen;
    });
    const spread = Math.max(...lengths) - Math.min(...lengths);
    const biggest = Math.max(...lengths.slice(1).map((length, i) => Math.abs(length - lengths[i]!)));
    assert.ok(spread > 30, `the noodle only changed by ${spread}`);
    assert.ok(biggest < spread * 0.6 || biggest < 60, `the noodle jumped by ${biggest} of ${spread}`);
    assert.equal(await page.locator(".ghosts").count(), 0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.reload();
    await page.waitForTimeout(300);
    const settled = await page.locator('.thread.large .body[data-part="line"]').evaluate((line) => (line as SVGPathElement).getTotalLength());
    assert.ok(Math.abs(lengths.at(-1)! - settled) < 3, `the noodle rests at ${lengths.at(-1)} instead of ${settled}`);
  });

  await t.test("before the scripts and the pictures arrive, everything already has its place", async () => {
    await page.route("**/panel.js*", (route) => route.abort());
    await page.route("**/app.js*", (route) => route.abort());
    await go("/");
    assert.equal(await page.locator("#panel .waiting").isVisible(), true);
    const place = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".filters, .card")].map((node) => node.offsetTop));
    const early = await place();
    await page.unroute("**/panel.js*");
    await page.unroute("**/app.js*");
    await go("/");
    await page.waitForSelector(".card.selected");
    assert.equal(await page.locator(".waiting").count(), 0);
    assert.deepEqual(await place(), early);
    const shot = page.locator("#projet-2 .shot");
    const opacity = () => shot.locator("img").evaluate((image) => getComputedStyle(image).opacity);
    await shot.evaluate((node) => node.append(new Image()));
    assert.equal(await opacity(), "0");
    assert.equal(await shot.locator(".cover").evaluate((cover) => getComputedStyle(cover).visibility), "hidden");
    await shot.locator("img").evaluate((image) => ((image as HTMLImageElement).src = "/favicon.svg"));
    await page.waitForSelector("#projet-2 img.ready");
    assert.equal(await opacity(), "1");
    await shot.locator("img").evaluate((image) => ((image as HTMLImageElement).src = "/apercus/404"));
    await page.waitForSelector("#projet-2 img.broken", { state: "attached" });
    assert.equal(await shot.locator(".cover").isVisible(), true);
  });

  await t.test("the bowl appears once drawn, and its flat drawing replaces it without 3D", async () => {
    await go("/");
    await page.waitForFunction(() => document.querySelector(".hero.flat, .bowl:not([hidden])"));
    await page.route("**/three/**", (route) => route.abort());
    await go("/");
    await page.waitForSelector(".hero.flat .flat-bowl");
    assert.equal(await page.locator(".bowl").isVisible(), false);
    await page.unroute("**/three/**");
  });

  await t.test("reloading further down the page neither pours the noodle nor drops the bowl out of sight", async () => {
    await page.setViewportSize({ width: 1440, height: 400 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const asked: string[] = [];
    const note = (request: { url(): string }) => asked.push(new URL(request.url()).pathname);
    await go("/");
    await page.waitForSelector(".noodle.word.large.drawn");
    await page.evaluate(() => scrollTo({ top: 1e5, behavior: "instant" }));
    await page.waitForTimeout(200);
    page.on("request", note);
    await page.reload();
    await page.waitForSelector(".noodle.word.large.drawn", { state: "attached", timeout: 1000 });
    await page.waitForTimeout(400);
    assert.ok(await page.evaluate(() => scrollY > 300));
    assert.equal(asked.includes("/ramen.js"), false);
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await page.waitForFunction(() => document.querySelector(".hero.flat, .bowl:not([hidden])"));
    page.off("request", note);
    await page.emulateMedia({ reducedMotion: "reduce" });
  });

  await t.test("phones show a short list, and one project opens at a time", async () => {
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await go("/");
      assert.equal(await page.locator("#panel").isVisible(), false);
      const opened = page.locator(".card.active .visit");
      const height = () => page.evaluate(() => document.querySelector<HTMLElement>(".cards")!.offsetHeight);
      assert.equal(await opened.count(), 0);
      assert.ok((await height()) < 4 * 90, `${await height()} px for four projects`);
      await page.locator("#projet-1 .visit").tap();
      assert.deepEqual(await opened.allTextContents(), ["Atlas"]);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      for (const button of await page.locator(".active .gestures > *, .filter-toggle, .top-actions .button").all()) {
        assert.ok(((await button.boundingBox())?.height ?? 0) >= 42);
      }
      await page.locator("#projet-4 .visit").tap();
      assert.deepEqual(await opened.allTextContents(), ["Jardin"]);
      const { y, height: tall } = (await page.locator("#projet-4").boundingBox())!;
      assert.ok(y >= 0 && y + tall <= 844, `the opened project spans ${y} to ${y + tall}`);
      await page.locator("#projet-4 .visit").tap();
      assert.equal(await opened.count(), 0);
    }
    const card = page.locator("#projet-2");
    await card.locator(".visit").tap();
    await page.reload();
    assert.deepEqual(await page.locator(".card.active .visit").allTextContents(), ["Studio"]);
    assert.equal(await card.locator(".details").isVisible(), false);
    await card.locator(".more").tap();
    assert.equal(await card.locator(".details").isVisible(), true);
    await card.locator(".tags a").tap();
    assert.equal(await page.locator(".active-tag").innerText(), "outil");
    assert.equal(await page.locator(".card:visible").count(), 3);
    await page.locator(".active-tag").tap();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.waitForSelector(".card.selected");
    assert.equal(await page.locator(".gestures").count(), 0);
    assert.equal(await page.locator("#panel .follow").count(), 1);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForSelector(".gestures", { state: "attached" });
    assert.equal(await current.count(), 0);
  });

  await t.test("short form, link to an optional field and validation focus", async () => {
    await go("/ajouter");
    assert.equal(await page.locator(".masthead").count(), 0);
    assert.equal(await page.locator(".brand img").isVisible(), true);
    assert.equal(await page.locator(".options[open]").count(), 0);
    assert.ok(await page.locator("#project-form > button").evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight));
    await go("/projet/1/modifier#image");
    await page.locator("#image").waitFor();
    await go("/ajouter?error");
    assert.equal(await page.locator(".options[open] #tags:focus").count(), 1);
  });
  assert.deepEqual(errors, []);
});
