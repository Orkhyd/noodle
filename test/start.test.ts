import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { openStore } from "../src/db.ts";

const folder = mkdtempSync(join(tmpdir(), "noodle-"));
after(() => rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 }));

test("online, the site does not start without Google and an admin", () => {
  const start = (settings: Record<string, string>) =>
    spawnSync(process.execPath, [fileURLToPath(new URL("../src/index.ts", import.meta.url))], {
      env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, DATA_DIR: folder, PORT: "0", ...settings },
      encoding: "utf8",
      timeout: 10_000,
    });
  const bare = start({ NODE_ENV: "production" });
  assert.equal(bare.status, 1);
  assert.match(bare.stderr, /PUBLIC_URL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, ADMIN_EMAIL/);
  const partial = start({ GOOGLE_CLIENT_ID: "x", GOOGLE_CLIENT_SECRET: "x", PUBLIC_URL: "https://noodle.test" });
  assert.equal(partial.status, 1);
  assert.match(partial.stderr, /Missing settings: ADMIN_EMAIL/);
});

test("projects added before Google sign-in go to the admin", () => {
  const path = join(folder, "old.db");
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE members (id INTEGER PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL);
    CREATE TABLE projects (id INTEGER PRIMARY KEY AUTOINCREMENT, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL, description TEXT NOT NULL,
      made_with TEXT NOT NULL, partners TEXT NOT NULL, code_url TEXT NOT NULL, member_id INTEGER NOT NULL REFERENCES members(id),
      created_at INTEGER NOT NULL, shot_at INTEGER, shot_pending INTEGER NOT NULL DEFAULT 1, own_image_at INTEGER);
    INSERT INTO members VALUES (1, 'Marie', 'marie', 5);
    INSERT INTO projects VALUES (7, 'https://a.fr', 'A', '', '', '', '', 1, 5, NULL, 0, 9), (8, 'https://b.fr', 'B', '', '', '', '', 1, 5, NULL, 0, NULL);
  `);
  old.close();

  openStore(path).close();
  let store = openStore(path);
  assert.deepEqual(store.projects().map(({ id, author, tags, ownImages, details }) => [id, author, tags, ownImages, details]), [[8, "Marie", [], [], ""], [7, "Marie", [], ["image"], ""]]);
  store.setOwnImages(7, []);
  store.close();
  store = openStore(path);
  assert.deepEqual(store.project(7)?.ownImages, [], "a picture taken away does not come back at the next start");
  const tom = store.signIn({ googleId: "t", email: "t@exemple.fr", name: "Tom", familyName: "" }, false, 9);
  assert.deepEqual([tom.id, tom.status], [2, "waiting"]);
  const admin = store.signIn({ googleId: "m", email: "m@exemple.fr", name: "Marie-Lou", familyName: "Roy" }, true, 9);
  assert.deepEqual([admin.id, admin.name, admin.fullName, admin.status], [1, "Marie", "Marie-Lou Roy", "accepted"]);
  store.rename(admin.id, "Tom");
  assert.deepEqual(store.members().filter(({ status }) => status === "accepted").map(({ name }) => name), ["Tom"]);
  assert.throws(() => store.add({ url: "c.fr", title: "C", description: "", details: "", madeWith: "", partners: "", codeUrl: "", tags: [] }, 99, 9), /FOREIGN KEY/);
  store.close();
});
