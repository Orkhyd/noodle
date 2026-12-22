import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export type Member = { id: number; name: string };

export type Project = {
  id: number;
  url: string;
  title: string;
  description: string;
  madeWith: string;
  partners: string;
  codeUrl: string;
  memberId: number;
  author: string;
  createdAt: number;
  /** When the current preview was taken; null while there is none. */
  shotAt: number | null;
  shotPending: number;
};

/** A big update announced by the author of a project. */
export type Version = { id: number; projectId: number; name: string; changes: string; createdAt: number };
export type VersionInput = Pick<Version, "name" | "changes">;

/** A browser that asked for notifications: where to send them, and the keys that only it can read them with. */
export type Device = { endpoint: string; p256dh: string; auth: string };

export type ProjectInput = Pick<Project, "url" | "title" | "description" | "madeWith" | "partners" | "codeUrl">;

export type Store = ReturnType<typeof openStore>;

const SELECT = `
  SELECT p.id, p.url, p.title, p.description, p.made_with AS madeWith, p.partners, p.code_url AS codeUrl,
         p.member_id AS memberId, m.name AS author, p.created_at AS createdAt,
         p.shot_at AS shotAt, p.shot_pending AS shotPending
  FROM projects p JOIN members m ON m.id = p.member_id`;

const VERSIONS = "SELECT id, project_id AS projectId, name, changes, created_at AS createdAt FROM versions";
/** Far more than a class needs: only there to stop someone from filling the disk. */
const MAX_DEVICES = 5000;

export function openStore(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS members (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      name_key TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      made_with TEXT NOT NULL,
      partners TEXT NOT NULL,
      code_url TEXT NOT NULL,
      member_id INTEGER NOT NULL REFERENCES members(id),
      created_at INTEGER NOT NULL,
      shot_at INTEGER,
      shot_pending INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      changes TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      notified INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS devices (
      id INTEGER PRIMARY KEY,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS follows (
      device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      PRIMARY KEY (device_id, project_id)
    ) WITHOUT ROWID;
  `);

  const read = (where: string, ...values: (string | number)[]) =>
    db.prepare(`${SELECT} ${where}`).all(...values) as unknown as Project[];

  const readVersions = (where: string, ...values: number[]) =>
    db.prepare(`${VERSIONS} ${where}`).all(...values) as unknown as Version[];

  /** Made once, then kept with the data: nothing to set up, and it survives restarts. */
  function setting(key: string, make: () => string): string {
    const known = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
    if (known) return known.value;
    const value = make();
    db.prepare("INSERT INTO settings VALUES (?, ?)").run(key, value);
    return value;
  }
  const forgetIdleDevices = () => db.exec("DELETE FROM devices WHERE id NOT IN (SELECT device_id FROM follows)");

  return {
    setting,
    /** Signs the session cookies. */
    secret: () => setting("secret", () => randomBytes(32).toString("hex")),

    /** Same name (whatever the case or accents typed) means same person. */
    joinAs(name: string, now: number): Member {
      const key = name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
      db.prepare("INSERT OR IGNORE INTO members (name, name_key, created_at) VALUES (?, ?, ?)").run(name, key, now);
      return db.prepare("SELECT id, name FROM members WHERE name_key = ?").get(key) as unknown as Member;
    },
    member(id: number): Member | undefined {
      return db.prepare("SELECT id, name FROM members WHERE id = ?").get(id) as unknown as Member | undefined;
    },

    projects: () => read("ORDER BY p.created_at DESC, p.id DESC"),
    project: (id: number) => read("WHERE p.id = ?", id)[0],
    projectByUrl: (url: string) => read("WHERE p.url = ?", url)[0],
    pendingShots: () => read("WHERE p.shot_pending = 1"),

    add(input: ProjectInput, memberId: number, now: number): number {
      const result = db
        .prepare(
          `INSERT INTO projects (url, title, description, made_with, partners, code_url, member_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(input.url, input.title, input.description, input.madeWith, input.partners, input.codeUrl, memberId, now);
      return Number(result.lastInsertRowid);
    },
    update(id: number, input: ProjectInput) {
      db.prepare(
        "UPDATE projects SET url = ?, title = ?, description = ?, made_with = ?, partners = ?, code_url = ? WHERE id = ?",
      ).run(input.url, input.title, input.description, input.madeWith, input.partners, input.codeUrl, id);
    },
    remove(id: number) {
      db.prepare("DELETE FROM projects WHERE id = ?").run(id);
      forgetIdleDevices();
    },

    /** Newest first. */
    versions: () => readVersions("ORDER BY id DESC"),
    versionsOf: (projectId: number) => readVersions("WHERE project_id = ? ORDER BY id DESC", projectId),
    version: (id: number) => readVersions("WHERE id = ?", id)[0],
    announce(projectId: number, { name, changes }: VersionInput, now: number): number {
      const result = db
        .prepare("INSERT INTO versions (project_id, name, changes, created_at) VALUES (?, ?, ?, ?)")
        .run(projectId, name, changes, now);
      return Number(result.lastInsertRowid);
    },
    removeVersion(id: number, projectId: number) {
      db.prepare("DELETE FROM versions WHERE id = ? AND project_id = ?").run(id, projectId);
    },
    /** Announced, but the server stopped before everybody was told. */
    versionsToNotify: () => readVersions("WHERE notified = 0 ORDER BY id"),
    versionNotified(id: number) {
      db.prepare("UPDATE versions SET notified = 1 WHERE id = ?").run(id);
    },

    /** False when there is no room for one more browser. */
    follow({ endpoint, p256dh, auth }: Device, projectId: number, now: number): boolean {
      const known = db.prepare("SELECT 1 FROM devices WHERE endpoint = ?").get(endpoint);
      const { count } = db.prepare("SELECT COUNT(*) AS count FROM devices").get() as { count: number };
      if (!known && count >= MAX_DEVICES) return false;
      db.prepare(
        `INSERT INTO devices (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`,
      ).run(endpoint, p256dh, auth, now);
      db.prepare("INSERT OR IGNORE INTO follows SELECT id, ? FROM devices WHERE endpoint = ?").run(projectId, endpoint);
      return true;
    },
    unfollow(endpoint: string, projectId: number) {
      db.prepare("DELETE FROM follows WHERE project_id = ? AND device_id = (SELECT id FROM devices WHERE endpoint = ?)").run(projectId, endpoint);
      forgetIdleDevices();
    },
    /** Ids of the projects a browser follows. */
    followedBy: (endpoint: string) =>
      (db.prepare("SELECT f.project_id AS id FROM follows f JOIN devices d ON d.id = f.device_id WHERE d.endpoint = ?").all(endpoint) as { id: number }[]).map(({ id }) => id),
    followers: (projectId: number) =>
      db.prepare("SELECT d.endpoint, d.p256dh, d.auth FROM follows f JOIN devices d ON d.id = f.device_id WHERE f.project_id = ?").all(projectId) as unknown as Device[],
    forgetDevice(endpoint: string) {
      db.prepare("DELETE FROM devices WHERE endpoint = ?").run(endpoint);
    },

    shotStarted(id: number) {
      db.prepare("UPDATE projects SET shot_pending = 1 WHERE id = ?").run(id);
    },
    /** `at` is null when the site could not be captured: the previous preview, if any, is kept. */
    shotDone(id: number, at: number | null) {
      db.prepare("UPDATE projects SET shot_pending = 0, shot_at = COALESCE(?, shot_at) WHERE id = ?").run(at, id);
    },
    close: () => db.close(),
  };
}
