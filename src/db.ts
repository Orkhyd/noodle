import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { Identity } from "./google.ts";
import type { MediaInfo } from "./media.ts";
import { displayNames } from "./names.ts";

export type Status = "waiting" | "accepted" | "refused";
export type Member = { id: number; name: string; givenName: string; familyName: string; fullName: string; email: string; status: Status; googleId: string | null; createdAt: number };

export type Project = {
  id: number;
  url: string;
  title: string;
  description: string;
  details: string;
  madeWith: string;
  partners: string;
  codeUrl: string;
  tags: string[];
  memberId: number;
  author: string;
  coauthors: { id: number; name: string }[];
  createdAt: number;
  /** When the current preview was taken; null while there is none. */
  shotAt: number | null;
  shotPending: number;
  ownImages: string[];
  media: MediaInfo[];
};

/** A big update announced by the author of a project. */
export type Version = { id: number; projectId: number; name: string; changes: string; createdAt: number };
export type VersionInput = Pick<Version, "name" | "changes">;

/** A browser that asked for notifications: where to send them, and the keys that only it can read them with. */
export type Device = { endpoint: string; p256dh: string; auth: string };

export type Connection = { id: number; memberId: number; clientId: string; name: string; redirect: string; turn: number; createdAt: number; renewedAt: number; usedAt: number };

export type ProjectInput = Pick<Project, "url" | "title" | "description" | "details" | "madeWith" | "partners" | "codeUrl" | "tags">;

export type Store = ReturnType<typeof openStore>;

export const madeBy = ({ memberId, coauthors }: Pick<Project, "memberId" | "coauthors">, id: number | undefined) =>
  memberId === id || coauthors.some((coauthor) => coauthor.id === id);

const SELECT = `
  SELECT p.id, p.url, p.title, p.description, p.details, p.made_with AS madeWith, p.partners, p.code_url AS codeUrl,
         p.member_id AS memberId, p.created_at AS createdAt,
         p.shot_at AS shotAt, p.shot_pending AS shotPending, p.own_images AS ownImages, p.media, p.tags
  FROM projects p`;

const MEMBERS = "SELECT id, name, name AS givenName, family_name AS familyName, full_name AS fullName, email, status, google_id AS googleId, created_at AS createdAt FROM members";
const MEMBER_COLUMNS = `(
      id INTEGER PRIMARY KEY,
      google_id TEXT UNIQUE,
      name TEXT NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('waiting', 'accepted', 'refused')),
      created_at INTEGER NOT NULL,
      family_name TEXT NOT NULL DEFAULT ''
    )`;

const VERSIONS = "SELECT id, project_id AS projectId, name, changes, created_at AS createdAt FROM versions";
const CONNECTIONS = `SELECT id, member_id AS memberId, client_id AS clientId, name, redirect, turn,
  created_at AS createdAt, renewed_at AS renewedAt, used_at AS usedAt FROM connections`;
const MAX_CONNECTIONS = 20;
const MAX_SESSIONS = 20;
const MAX_SHOT_TRIES = 3;
/** Far more than a class needs: only there to stop someone from filling the disk. */
const MAX_DEVICES = 5000;
const KEPT_FOR_ALERTS = 500;

export function openStore(path: string) {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL");
  const madeForNames = db.prepare("SELECT 1 FROM pragma_table_info('members') WHERE name = 'name_key'").get();
  if (madeForNames) {
    db.exec(`
      PRAGMA foreign_keys = OFF;
      BEGIN;
      CREATE TABLE members_with_google ${MEMBER_COLUMNS};
      INSERT INTO members_with_google (id, name, full_name, email, status, created_at) SELECT id, name, name, '', 'accepted', created_at FROM members;
      DROP TABLE members;
      ALTER TABLE members_with_google RENAME TO members;
      COMMIT;
    `);
  }
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS members ${MEMBER_COLUMNS};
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
      shot_pending INTEGER NOT NULL DEFAULT 1,
      media TEXT NOT NULL DEFAULT '[]',
      own_images TEXT NOT NULL DEFAULT '[]',
      tags TEXT NOT NULL DEFAULT '[]',
      details TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS coauthors (
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      member_id INTEGER NOT NULL REFERENCES members(id),
      joined INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (project_id, member_id)
    ) WITHOUT ROWID;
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
    CREATE TABLE IF NOT EXISTS request_alerts (
      device_id INTEGER PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
      member_id INTEGER NOT NULL REFERENCES members(id)
    );
    CREATE TABLE IF NOT EXISTS connections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      member_id INTEGER NOT NULL REFERENCES members(id),
      client_id TEXT NOT NULL,
      name TEXT NOT NULL,
      redirect TEXT NOT NULL,
      turn INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      renewed_at INTEGER NOT NULL,
      used_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      member_id INTEGER NOT NULL REFERENCES members(id),
      created_at INTEGER NOT NULL
    );
  `);

  const has = (table: string, column: string) => !!db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name = ?").get(table, column);
  const oneOwnImage = has("projects", "own_image_at") && !has("projects", "own_images");
  for (const [column, empty] of [["media", "[]"], ["own_images", "[]"], ["tags", "[]"], ["details", ""]]) {
    if (!has("projects", column!)) db.exec(`ALTER TABLE projects ADD COLUMN ${column} TEXT NOT NULL DEFAULT '${empty}'`);
  }
  if (oneOwnImage) db.exec(`UPDATE projects SET own_images = '["image"]' WHERE own_image_at IS NOT NULL`);
  if (!has("members", "family_name")) {
    db.exec(`
      ALTER TABLE members ADD COLUMN family_name TEXT NOT NULL DEFAULT '';
      UPDATE members SET family_name = trim(substr(full_name, length(name) + 1)) WHERE substr(full_name, 1, length(name) + 1) = name || ' ';
    `);
  }

  function shownNames(): Map<number, string> {
    const everybody = db.prepare(`${MEMBERS} ORDER BY id`).all() as unknown as Member[];
    const authors = new Set(db.prepare("SELECT member_id AS id FROM projects UNION SELECT member_id FROM coauthors WHERE joined = 1").all().map(({ id }) => Number(id)));
    const seenByTheClass = everybody.filter(({ id, status }) => status === "accepted" || authors.has(id));
    return new Map([...displayNames(everybody), ...displayNames(seenByTheClass)]);
  }

  function read(where: string, ...values: (string | number)[]): Project[] {
    const names = shownNames();
    const rows = db.prepare(`${SELECT} ${where}`).all(...values);
    const joined = db.prepare("SELECT project_id AS projectId, member_id AS id FROM coauthors WHERE joined = 1").all() as { projectId: number; id: number }[];
    const teams = Map.groupBy(joined, ({ projectId }) => projectId);
    const teamOf = (projectId: number) => (teams.get(projectId) ?? []).map(({ id }) => ({ id, name: names.get(id) }));
    return rows.map((row) => ({ ...row, author: names.get(Number(row.memberId)), coauthors: teamOf(Number(row.id)), media: JSON.parse(String(row.media)), ownImages: JSON.parse(String(row.ownImages)), tags: JSON.parse(String(row.tags)) })) as unknown as Project[];
  }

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
  const forgetIdleDevices = () =>
    db.exec("DELETE FROM devices WHERE id NOT IN (SELECT device_id FROM follows UNION SELECT device_id FROM request_alerts)");

  function readMembers(where: string, ...values: (string | number)[]): Member[] {
    const names = shownNames();
    const rows = db.prepare(`${MEMBERS} ${where}`).all(...values) as unknown as Member[];
    return rows.map((member) => ({ ...member, name: names.get(member.id) ?? member.name }));
  }

  function addDevice({ endpoint, p256dh, auth }: Device, now: number, room = MAX_DEVICES): boolean {
    const known = db.prepare("SELECT 1 FROM devices WHERE endpoint = ?").get(endpoint);
    const { count } = db.prepare("SELECT COUNT(*) AS count FROM devices").get() as { count: number };
    if (!known && count >= room) return false;
    db.prepare(
      `INSERT INTO devices (endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`,
    ).run(endpoint, p256dh, auth, now);
    return true;
  }

  return {
    setting,
    /** Signs the session cookies. */
    secret: () => setting("secret", () => randomBytes(32).toString("hex")),

    signIn(person: Identity, admin: boolean, now: number): Member {
      const fullName = [person.name, person.familyName].filter(Boolean).join(" ");
      const withoutGoogle = readMembers("WHERE google_id IS NULL");
      const known = readMembers("WHERE google_id = ?", person.googleId)[0] ?? (admin && withoutGoogle.length === 1 ? withoutGoogle[0] : undefined);
      if (known) {
        db.prepare("UPDATE members SET google_id = ?, email = ?, full_name = ?, family_name = ?, status = ? WHERE id = ?").run(
          person.googleId,
          person.email,
          fullName,
          person.familyName,
          admin ? "accepted" : known.status,
          known.id,
        );
      } else {
        db.prepare("INSERT INTO members (google_id, name, full_name, family_name, email, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
          person.googleId,
          person.name,
          fullName,
          person.familyName,
          person.email,
          admin ? "accepted" : "waiting",
          now,
        );
      }
      return readMembers("WHERE google_id = ?", person.googleId)[0]!;
    },
    openSession(memberId: number, tokenHash: string, now: number) {
      db.prepare("INSERT INTO sessions (token_hash, member_id, created_at) VALUES (?, ?, ?)").run(tokenHash, memberId, now);
      db.prepare("DELETE FROM sessions WHERE member_id = ?1 AND id NOT IN (SELECT id FROM sessions WHERE member_id = ?1 ORDER BY id DESC LIMIT ?2)").run(memberId, MAX_SESSIONS);
    },
    memberOfSession(tokenHash: string, since: number): Member | undefined {
      const session = db.prepare("SELECT member_id AS id FROM sessions WHERE token_hash = ? AND created_at > ?").get(tokenHash, since) as { id: number } | undefined;
      return session && readMembers("WHERE id = ?", session.id)[0];
    },
    closeSession(tokenHash: string) {
      db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
    },
    member: (id: number) => readMembers("WHERE id = ?", id)[0],
    memberByGoogleId: (googleId: string) => readMembers("WHERE google_id = ?", googleId)[0],
    memberByEmail: (email: string) => readMembers("WHERE email = ?", email)[0],
    members: () => readMembers("ORDER BY created_at DESC, id DESC"),
    countWaiting: () => (db.prepare("SELECT COUNT(*) AS count FROM members WHERE status = 'waiting'").get() as { count: number }).count,
    decide(id: number, status: Status) {
      db.prepare("UPDATE members SET status = ? WHERE id = ?").run(status, id);
    },
    rename(id: number, name: string) {
      db.prepare("UPDATE members SET name = ? WHERE id = ?").run(name, id);
    },

    teamOf: (projectId: number) =>
      db.prepare("SELECT member_id AS id, joined FROM coauthors WHERE project_id = ? ORDER BY member_id").all(projectId).map(({ id, joined }) => ({ id: Number(id), joined: joined === 1 })),
    setTeam(projectId: number, ids: number[]) {
      const kept = JSON.stringify(ids);
      db.prepare("DELETE FROM coauthors WHERE project_id = ? AND member_id NOT IN (SELECT value FROM json_each(?))").run(projectId, kept);
      db.prepare("INSERT OR IGNORE INTO coauthors (project_id, member_id) SELECT ?, value FROM json_each(?)").run(projectId, kept);
    },
    joinTeam: (projectId: number, memberId: number) =>
      db.prepare("UPDATE coauthors SET joined = 1 WHERE project_id = ? AND member_id = ? AND joined = 0").run(projectId, memberId).changes > 0,
    leaveTeam: (projectId: number, memberId: number) =>
      db.prepare("DELETE FROM coauthors WHERE project_id = ? AND member_id = ?").run(projectId, memberId).changes > 0,
    invitationsOf: (memberId: number) => read("WHERE p.id IN (SELECT project_id FROM coauthors WHERE member_id = ? AND joined = 0) ORDER BY p.id", memberId),

    projects: () => read("ORDER BY p.created_at DESC, p.id DESC"),
    project: (id: number) => read("WHERE p.id = ?", id)[0],
    countProjectsOf: (memberId: number) => (db.prepare("SELECT COUNT(*) AS count FROM projects WHERE member_id = ?").get(memberId) as { count: number }).count,
    projectByUrl: (url: string) => read("WHERE p.url = ?", url)[0],
    picturesOf(id: number): Pick<Project, "shotAt" | "ownImages" | "media"> | undefined {
      const row = db.prepare("SELECT shot_at AS shotAt, own_images AS ownImages, media FROM projects WHERE id = ?").get(id);
      return row && ({ ...row, media: JSON.parse(String(row.media)), ownImages: JSON.parse(String(row.ownImages)) } as Pick<Project, "shotAt" | "ownImages" | "media">);
    },
    pendingShots: () => read("WHERE p.shot_pending > 0"),
    abandonShots() {
      db.prepare("UPDATE projects SET shot_pending = 0 WHERE shot_pending > ?").run(MAX_SHOT_TRIES);
    },

    add(input: ProjectInput, memberId: number, now: number): number {
      const result = db
        .prepare(
          `INSERT INTO projects (url, title, description, details, made_with, partners, code_url, tags, member_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(input.url, input.title, input.description, input.details, input.madeWith, input.partners, input.codeUrl, JSON.stringify(input.tags), memberId, now);
      return Number(result.lastInsertRowid);
    },
    update(id: number, input: ProjectInput) {
      db.prepare(
        `UPDATE projects SET shot_at = IIF(url = ?1, shot_at, NULL), media = IIF(url = ?1, media, '[]'),
           url = ?1, title = ?2, description = ?3, made_with = ?4, partners = ?5, code_url = ?6, tags = ?7, details = ?8 WHERE id = ?9`,
      ).run(input.url, input.title, input.description, input.madeWith, input.partners, input.codeUrl, JSON.stringify(input.tags), input.details, id);
    },
    setOwnImages(id: number, names: string[]) {
      db.prepare("UPDATE projects SET own_images = ? WHERE id = ?").run(JSON.stringify(names), id);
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
    follow(device: Device, projectId: number, now: number): boolean {
      if (!addDevice(device, now)) return false;
      db.prepare("INSERT OR IGNORE INTO follows SELECT id, ? FROM devices WHERE endpoint = ?").run(projectId, device.endpoint);
      return true;
    },
    alert(device: Device, memberId: number, now: number): boolean {
      if (!addDevice(device, now, MAX_DEVICES + KEPT_FOR_ALERTS)) return false;
      db.prepare("INSERT OR REPLACE INTO request_alerts SELECT id, ? FROM devices WHERE endpoint = ?").run(memberId, device.endpoint);
      return true;
    },
    stopAlerts(endpoint: string) {
      db.prepare("DELETE FROM request_alerts WHERE device_id = (SELECT id FROM devices WHERE endpoint = ?)").run(endpoint);
      forgetIdleDevices();
    },
    stopAlertsOf(memberId: number) {
      db.prepare("DELETE FROM request_alerts WHERE member_id = ?").run(memberId);
      forgetIdleDevices();
    },
    device: (endpoint: string) => db.prepare("SELECT endpoint, p256dh, auth FROM devices WHERE endpoint = ?").get(endpoint) as unknown as Device | undefined,
    alerted: (endpoint: string) =>
      !!db.prepare("SELECT 1 FROM request_alerts a JOIN devices d ON d.id = a.device_id WHERE d.endpoint = ?").get(endpoint),
    alertDevices: (memberId: number) =>
      db.prepare("SELECT d.endpoint, d.p256dh, d.auth FROM request_alerts a JOIN devices d ON d.id = a.device_id WHERE a.member_id = ?").all(memberId) as unknown as Device[],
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

    connect(memberId: number, client: { id: string; name: string }, redirect: string, now: number): number {
      const result = db
        .prepare("INSERT INTO connections (member_id, client_id, name, redirect, created_at, renewed_at, used_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?5)")
        .run(memberId, client.id, client.name, redirect, now);
      db.prepare("DELETE FROM connections WHERE member_id = ?1 AND id NOT IN (SELECT id FROM connections WHERE member_id = ?1 ORDER BY used_at DESC, id DESC LIMIT ?2)").run(memberId, MAX_CONNECTIONS);
      return Number(result.lastInsertRowid);
    },
    connection: (id: number) => db.prepare(`${CONNECTIONS} WHERE id = ?`).get(id) as unknown as Connection | undefined,
    connectionsOf: (memberId: number) => db.prepare(`${CONNECTIONS} WHERE member_id = ? ORDER BY used_at DESC, id DESC`).all(memberId) as unknown as Connection[],
    renewConnection(id: number, now: number) {
      db.prepare("UPDATE connections SET turn = turn + 1, renewed_at = ?1, used_at = ?1 WHERE id = ?2").run(now, id);
    },
    connectionUsed(id: number, now: number) {
      db.prepare("UPDATE connections SET used_at = ? WHERE id = ?").run(now, id);
    },
    disconnect(id: number, memberId: number) {
      db.prepare("DELETE FROM connections WHERE id = ? AND member_id = ?").run(id, memberId);
    },

    shotWanted(id: number) {
      db.prepare("UPDATE projects SET shot_pending = 1 WHERE id = ? AND shot_pending = 0").run(id);
    },
    shotStarted(id: number) {
      db.prepare("UPDATE projects SET shot_pending = shot_pending + 1 WHERE id = ?").run(id);
    },
    /** `at` is null when the site could not be captured: the previous preview, if any, is kept. */
    shotDone(id: number, at: number | null, media: MediaInfo[] = []) {
      db.prepare("UPDATE projects SET shot_pending = 0, shot_at = COALESCE(?1, shot_at), media = IIF(?1 IS NULL, media, ?2) WHERE id = ?3").run(
        at,
        JSON.stringify(media.map(({ type, video }) => ({ type, video }))),
        id,
      );
    },
    close: () => db.close(),
  };
}
