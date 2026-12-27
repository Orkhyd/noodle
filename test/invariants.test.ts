import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { html } from "hono/html";
import { createApp } from "../src/app.ts";
import { openStore } from "../src/db.ts";
import { layout, type Theme } from "../src/views.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");
const filesIn = (folder: string, type: string) =>
  readdirSync(join(root, folder))
    .filter((name) => name.endsWith(type))
    .map((name) => `${folder}/${name}`);

test("the browser in the Docker image is the one playwright-core expects", () => {
  const version = JSON.parse(read("package.json")).dependencies["playwright-core"];
  assert.match(version, /^\d+\.\d+\.\d+$/, "Pin playwright-core to an exact version: the browser comes from the Docker image and must match it.");
  assert.ok(
    read("Dockerfile").includes(`FROM mcr.microsoft.com/playwright:v${version}-noble\n`),
    `Dockerfile must start from mcr.microsoft.com/playwright:v${version}-noble, or every preview fails once online.`,
  );
});

test("addresses typed by visitors are only opened through the guard", () => {
  const reserved: [pattern: RegExp, allowed: string[], fix: string][] = [
    [/from "node:(https?|http2|tls|dgram|dns)(\/\w+)?"/, ["src/guard.ts"], "Connect through src/guard.ts: it refuses the machines of the home network."],
    [/import (?!\{ isIP \}).* from "node:net"/, ["src/guard.ts"], "Connect through src/guard.ts: it refuses the machines of the home network."],
    [/(?<![.\w])fetch\(/, ["src/google.ts"], "Do not fetch from the server: visit the page with src/browser.ts, which goes through src/guard.ts."],
    [/from "playwright-core"/, ["src/browser.ts"], "Only src/browser.ts may start a browser: it sends all its traffic through src/guard.ts."],
    [/from "web-push"/, ["src/push.ts"], "Send notifications with src/push.ts: it only accepts the push services of browsers."],
  ];
  for (const file of filesIn("src", ".ts")) {
    for (const [pattern, allowed, fix] of reserved) {
      if (!allowed.includes(file)) assert.doesNotMatch(read(file), pattern, `${file}: ${fix}`);
    }
  }
  assert.deepEqual(read("src/google.ts").match(/fetch\(\w+/g), ["fetch(tokens"], "src/google.ts: only ask Google's token address.");
  assert.match(read("src/google.ts"), /const TOKENS = "https:\/\/oauth2\.googleapis\.com\/token";/);
  assert.doesNotMatch(read("src/index.ts"), /tokens:/, "src/index.ts: leave out `tokens`, it is there for the tests.");
  const browser = read("src/browser.ts");
  assert.equal(browser.match(/chromium\.\w+\(/g)?.length, 1, "src/browser.ts: start the browser in one place, with the proxy.");
  for (const setting of ['proxy: { server: url, bypass: "<-loopback>" }', "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--disable-quic", 'serviceWorkers: "block"']) {
    assert.ok(browser.includes(setting), `src/browser.ts: keep ${setting}, without it a page can go around src/guard.ts.`);
  }
});

test("the preview browser keeps its sandbox", () => {
  assert.match(read("src/browser.ts"), /chromiumSandbox: true/, "src/browser.ts: keep chromiumSandbox. Without it, a flaw in Chromium gives a linked page the database and the home network.");
  assert.match(read("src/browser.ts"), /env: Object\.fromEntries\([^\n]*!PRIVATE_SETTING\.test\(name\)/, "src/browser.ts: do not hand the keys of the site to Chromium.");
  assert.match(read("docker-compose.yml"), /- seccomp:chromium-seccomp\.json/, "docker-compose.yml: keep the seccomp profile, Chromium cannot start its sandbox without it.");
  const [rule] = JSON.parse(read("chromium-seccomp.json")).syscalls;
  assert.deepEqual([...rule.names].sort(), ["chroot", "clone", "setns", "unshare"], "chromium-seccomp.json: the sandbox needs these calls.");
  assert.match(read("deploy.sh"), /tar -cz [^|]*chromium-seccomp\.json/, "deploy.sh: send chromium-seccomp.json, or the container does not start.");
  assert.match(read("deploy.sh"), /node src\/check\.ts && docker compose up/, "deploy.sh: try the preview browser before replacing the site. Without it, a sandbox that does not start is only seen at the next project.");
});

test("previews show the still version of a site", () => {
  assert.match(
    read("src/browser.ts"),
    /const COMMON: BrowserContextOptions = \{.*reducedMotion: "reduce".*\};/,
    "src/browser.ts: keep reducedMotion in COMMON. A scene pinned while scrolling (perry.theilook.fr) leaves a large hole in the picture otherwise.",
  );
});

test("a new address that changes something is closed to people who may not use it", async () => {
  const OPEN = ["/quitter", "/theme", "/allure", "/abonnements", "/abonnements/liste", "/oauth/inscription", "/oauth/jeton"];
  const FOR_PEOPLE_WHO_WAIT = ["/connexion/alertes"];
  const PUBLIC_PROJECT_PAGES = ["GET /projet/1/etat"];
  const shotsDir = mkdtempSync(join(tmpdir(), "noodle-"));
  const store = openStore(":memory:");
  const { app, stop } = createApp({
    store,
    visit: async () => null,
    isKnown: () => false,
    opens: async () => false,
    photograph: async () => null,
    convert: async () => null,
    shrink: async () => null,
    signIn: { address: ({ state }) => `https://google.test/?state=${state}`, identify: async ({ code }) => ({ googleId: code, email: `${code}@exemple.fr`, name: code, familyName: "" }) },
    push: async () => "sent",
    pushKey: "key",
    config: { siteName: "Noodle", className: "", siteUrl: "https://noodle.test", adminEmail: "prof@exemple.fr", shotsDir },
  });
  after(() => {
    stop();
    store.close();
    rmSync(shotsDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
  });

  const send = (method: string, path: string, cookie = "", form: Record<string, string> = {}) =>
    app.request(path, { method, headers: { host: "localhost", cookie }, body: method === "GET" ? undefined : new URLSearchParams(form) });
  const cookies = (reply: Response) => reply.headers.getSetCookie().map((line) => line.split(";")[0]);
  const signIn = async (name: string, status: "waiting" | "accepted" | "refused") => {
    const started = await send("GET", "/connexion/google");
    const state = new URL(started.headers.get("location") ?? "").searchParams.get("state");
    const back = await send("GET", `/connexion/retour?code=${name}&state=${state}`, cookies(started).join("; "));
    store.decide(store.memberByGoogleId(name)!.id, status);
    return cookies(back).find((cookie) => cookie?.startsWith("session=")) ?? "";
  };
  await send("POST", "/ajouter", await signIn("zoe", "accepted"), { url: "zoe.fr", title: "Zoé" });
  assert.equal(store.projects()[0]?.id, 1);
  const tom = await signIn("tom", "accepted");
  const outsiders = { stranger: "", "person who waits": await signIn("ines", "waiting"), "person who was refused": await signIn("max", "refused") };

  const routes = app.routes.filter(({ method }) => method !== "ALL").map(({ method, path }) => ({ method, path: path.replace(/:\w+(\{[^}]*\})?/g, "1") }));
  assert.ok(routes.length > 15);
  for (const { method, path } of routes) {
    for (const [who, cookie] of Object.entries(outsiders)) {
      if (method === "GET" || OPEN.includes(path)) continue;
      if (who === "person who waits" && FOR_PEOPLE_WHO_WAIT.includes(path)) continue;
      const reply = await send(method, path, cookie);
      const refused = [401, 403, 404].includes(reply.status) || reply.headers.get("location")?.startsWith("/connexion");
      assert.ok(refused, `${method} ${path} answers ${reply.status} to a ${who}: check c.get("session") first, or add it to OPEN if everybody may use it.`);
    }
    if (path.startsWith("/projet/") && !PUBLIC_PROJECT_PAGES.includes(`${method} ${path}`)) {
      const { status } = await send(method, path, tom);
      assert.equal(status, 404, `${method} ${path} answers ${status} to someone else than the author: take the project from owned(c).`);
    }
    if (path.startsWith("/personnes")) {
      const { status } = await send(method, path, tom);
      assert.equal(status, 404, `${method} ${path} answers ${status} to someone else than the admin: check c.get("session")?.admin first.`);
    }
  }
  assert.deepEqual(store.members().map(({ status }) => status).sort(), ["accepted", "accepted", "refused", "waiting"]);
  assert.equal(store.projects().length, 1);
});

test("pages only use what the content security policy lets through", () => {
  const forbidden: [pattern: RegExp, fix: string][] = [
    [/\sstyle=|<style/i, "browsers ignore inline styles here. Use a class in public/style.css."],
    [/<script(?![^>]*\ssrc="\/)/i, "browsers ignore inline scripts here. Put it in a file of public/."],
    [/\son[a-z]+=["'`$]/i, "browsers ignore inline handlers here. Use addEventListener in public/."],
    [/\ssrc="(https?:)?\/\//i, "nothing is loaded from other sites. Put the file in public/."],
    [/<link[^>]*href="(https?:)?\/\//i, "nothing is loaded from other sites. Put the file in public/."],
    [/url\(["']?(https?:)?\/\/|@import/i, "nothing is loaded from other sites. Put the file in public/."],
    [/\.(inner|outer)HTML|insertAdjacentHTML|document\.write/, "text typed by classmates would run as code. Use textContent or append."],
  ];
  for (const file of ["src/views.ts", ...["public", "public/classic"].flatMap((folder) => [...filesIn(folder, ".js"), ...filesIn(folder, ".css")])]) {
    for (const [pattern, fix] of forbidden) assert.doesNotMatch(read(file), pattern, `${file}: ${fix}`);
  }
});

test("the bars of a phone take the colour of the page", async () => {
  const [, light, dark] = /--bg: light-dark\((#\w+), (#\w+)\)/.exec(read("public/style.css")) ?? [];
  const media: Record<Theme, [string, string]> = {
    auto: ["(prefers-color-scheme: light)", "(prefers-color-scheme: dark)"],
    light: ["all", "not all"],
    dark: ["not all", "all"],
  };
  for (const theme of ["auto", "light", "dark"] as const) {
    const page = String(await layout({ name: "Noodle", className: "", url: "" }, { person: null, session: null, waiting: 0 }, { path: "/", theme, body: html`` }));
    for (const [index, colour] of [light, dark].entries()) {
      const tag = `<meta name="theme-color" media="${media[theme][index]}" content="${colour}">`;
      assert.ok(page.includes(tag), `src/views.ts: with the theme "${theme}", the page needs ${tag}, the same colour as --bg in public/style.css. Without it, the installed site shows a bar of another colour.`);
    }
  }
  for (const name of ["theme_color", "background_color"]) {
    assert.ok(read("src/app.ts").includes(`${name}: "${dark}"`), `src/app.ts: ${name} must be ${dark}. The manifest has one colour for both schemes, and white dazzles in the dark while the site opens.`);
  }
});

test("the bowl can leave the logo", () => {
  for (const part of ["bowl", "noodles"]) {
    assert.match(read("public/favicon.svg"), new RegExp(`<g id="${part}"><path `), `public/favicon.svg: keep the group "${part}" of assets/icon.svg. public/hero.js draws it, and public/night-shift.js looks for it when someone taps the logo five times.`);
  }
});

test("the page and the server ask for the installed three.js", () => {
  const { version } = JSON.parse(read("node_modules/three/package.json"));
  assert.ok(read("public/ramen.js").includes(`"/three/${version}/three.module.min.js"`), `public/ramen.js: import /three/${version}/three.module.min.js. Browsers keep these files for a year, so the address must carry the version.`);
  assert.ok(read("src/app.ts").includes(`const THREE = "${version}";`), `src/app.ts: THREE must be ${version}, the version in node_modules.`);
});

test("scripts and styles agree on where the phone layout starts", () => {
  const widths = ["public/strand.js", "public/ramen.js"].map((file) => /matchMedia\("\(max-width: (\d+)px\)"\)/.exec(read(file))?.[1]);
  assert.equal(widths[0], widths[1], "public/ramen.js and public/strand.js must use the same width.");
  assert.ok(read("public/style.css").includes(`@media (min-width: ${widths[0]}.02px)`), "public/style.css must use the width of public/strand.js, or the noodle is drawn for the other layout.");
});

test("a link to the site shows a card on Discord", () => {
  const views = read("src/views.ts");
  const content = (key: string) => [...views.matchAll(new RegExp(`<meta (?:name|property)="${key}"[^>]* content="([^"]*)"`, "g"))].map(([, value = ""]) => value);
  assert.equal(content("theme-color").at(-1), "#f58021", "src/views.ts: the orange theme-color comes last, without media. Discord takes the last one for the edge of the card, browsers the first one that fits.");
  assert.deepEqual(content("twitter:card"), ["summary_large_image"], "src/views.ts: without this tag, Discord shows the picture as a thumbnail.");
  for (const [key, bytes] of [["og:title", 70], ["og:description", 350]] as const) {
    const [text = ""] = content(key);
    assert.ok(text && Buffer.byteLength(text) <= bytes, `src/views.ts: ${key} must hold in ${bytes} bytes, Discord cuts the rest.`);
  }
  const [address = ""] = content("og:image");
  assert.match(address, /^\$\{site\.url\}\/embed\.png\?v=\d+$/, "src/views.ts: og:image needs the full address of public/embed.png.");
  const picture = readFileSync(join(root, "public/embed.png"));
  assert.deepEqual([picture.readUInt32BE(16), picture.readUInt32BE(20)].map(String), [...content("og:image:width"), ...content("og:image:height")], "public/embed.png does not have the size given in src/views.ts.");
});

test("tests delete their folders patiently", () => {
  for (const file of filesIn("test", ".ts")) {
    for (const [call] of read(file).matchAll(/^\s*rmSync\(.*$/gm)) {
      assert.match(call, /maxRetries/, `${file}: give rmSync maxRetries. A preview still being written makes the test fail once in a while (ENOTEMPTY).`);
    }
  }
});

const COMMENTED = /\.(ts|js|mjs|css|svg|html|ya?ml|sh)$|(^|\/)Dockerfile$/;

function hasComment(file: string, line: string): boolean {
  if (/^#!|@ts-expect-error|biome-ignore/.test(line)) return false;
  if (/\.(svg|html)$/.test(file)) return line.includes("<!--");
  const code = line.replace(/\\./g, "").replace(/"[^"]*"|'[^']*'|`[^`]*`/g, "''");
  if (/\.(ya?ml|sh)$|Dockerfile$/.test(file)) return /(^|\s)#/.test(code);
  if (file.endsWith(".css")) return code.includes("/*");
  return /^\s*\*(\s|\/|$)|(^|[^:])\/\/|\/\*/.test(code);
}

test("comments are told apart from code", () => {
  const cases: [file: string, line: string, expected: boolean][] = [
    ["a.ts", "  // note", true],
    ["a.ts", "const a = 1; // note", true],
    ["a.ts", "/** note */", true],
    ["a.ts", " * note", true],
    ["a.ts", 'const a = "https://a.fr"; const b = `test/**/*.ts`;', false],
    ["a.ts", 'const a = /^https?:\\/\\/a/.test("//");', false],
    ["a.ts", "// @ts-expect-error", false],
    ["a.css", "a { color: #fff; } /* note */", true],
    ["a.css", '* { background: url("data:image/svg+xml,/*"); }', false],
    ["a.yml", 'color: "#fff" # note', true],
    ["deploy.sh", "#!/bin/sh", false],
    ["Dockerfile", "# note", true],
  ];
  for (const [file, line, expected] of cases) assert.equal(hasComment(file, line), expected, `${file}: ${line}`);
});

test("no comment is added to the code", () => {
  const git = (...args: string[]) => {
    const { status, stdout, stderr, error } = spawnSync("git", ["-c", "core.quotepath=off", ...args], { cwd: root, encoding: "utf8" });
    assert.equal(status, 0, stderr || `This check needs git: ${error}`);
    return stdout;
  };
  const removed = new Set<string>();
  const added: { file: string; line: string }[] = [];
  let file = "";
  for (const line of git("diff", "HEAD", "--unified=0", "--no-color", "--no-ext-diff").split(/\r?\n/)) {
    if (line.startsWith("+++ ")) file = line.replace(/^\+\+\+ (b\/)?/, "");
    else if (line.startsWith("+")) added.push({ file, line: line.slice(1) });
    else if (line.startsWith("-")) removed.add(line.slice(1).trim());
  }
  for (const path of git("ls-files", "--others", "--exclude-standard").split("\n").filter((name) => COMMENTED.test(name))) {
    for (const line of read(path).split(/\r?\n/)) added.push({ file: path, line });
  }
  const comments = added.filter(({ file, line }) => COMMENTED.test(file) && hasComment(file, line) && !removed.has(line.trim()));
  assert.deepEqual(
    comments.map(({ file, line }) => `${file}: ${line.trim()}`),
    [],
    "Delete these comments. If the rule matters, make it a test in test/invariants.test.ts, whose message explains it.",
  );
});
