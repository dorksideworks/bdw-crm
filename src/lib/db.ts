import "server-only";
import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { isStatus, type Entry, type EntryInput, type EntryUpdate, type Status } from "./entry";

const globalForDb = globalThis as unknown as { crmDb?: Database.Database };

// Opened on first use so that `next build` never touches the database.
function db() {
  if (globalForDb.crmDb) return globalForDb.crmDb;
  const file = process.env.DATABASE_PATH || "./data/crm.db";
  mkdirSync(/*turbopackIgnore: true*/ dirname(file), { recursive: true });
  const conn = new Database(file);
  conn.pragma("journal_mode = WAL");
  conn.pragma("busy_timeout = 5000");
  conn.exec(`
    CREATE TABLE IF NOT EXISTS entries (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name      TEXT NOT NULL,
      email_address  TEXT NOT NULL,
      contact_number TEXT NOT NULL,
      message        TEXT,
      personal_id    TEXT NOT NULL,
      status         TEXT NOT NULL DEFAULT 'new',
      created_at     TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS entries_personal_id ON entries (personal_id);
    CREATE INDEX IF NOT EXISTS entries_created_at ON entries (created_at);

    -- Where to send "you have a new lead". Not a copy of the rep directory and
    -- not authoritative: a cache, so that a rep with twenty leads is looked up
    -- once rather than twenty times, and so that a lead arriving while the
    -- lookup is unreachable still reaches somebody.
    CREATE TABLE IF NOT EXISTS reps (
      personal_id TEXT PRIMARY KEY,
      email       TEXT NOT NULL,
      first_name  TEXT,
      last_name   TEXT,
      checked_at  TEXT NOT NULL
    );
  `);
  return (globalForDb.crmDb = conn);
}

const COLUMNS = `id, full_name AS fullName, email_address AS emailAddress,
  contact_number AS contactNumber, message, personal_id AS personalID,
  status, created_at AS createdAt`;

export function createEntry(input: EntryInput): Entry {
  return db()
    .prepare(
      `INSERT INTO entries (full_name, email_address, contact_number, message, personal_id, created_at)
       VALUES (@fullName, @emailAddress, @contactNumber, @message, @personalID, @createdAt)
       RETURNING ${COLUMNS}`,
    )
    .get({ ...input, createdAt: new Date().toISOString() }) as Entry;
}

export function entryById(id: number): Entry | undefined {
  return db().prepare(`SELECT ${COLUMNS} FROM entries WHERE id = ?`).get(id) as Entry | undefined;
}

export function entriesByPersonalID(personalID: string): Entry[] {
  return db()
    .prepare(`SELECT ${COLUMNS} FROM entries WHERE personal_id = ? ORDER BY id DESC`)
    .all(personalID) as Entry[];
}

const UPDATABLE: Record<keyof EntryUpdate, string> = {
  fullName: "full_name",
  emailAddress: "email_address",
  contactNumber: "contact_number",
  message: "message",
  personalID: "personal_id",
  status: "status",
};

/** Changes only the fields present in `changes`. Returns undefined if the entry doesn't exist. */
export function updateEntry(id: number, changes: EntryUpdate): Entry | undefined {
  const keys = (Object.keys(UPDATABLE) as (keyof EntryUpdate)[]).filter((k) => changes[k] !== undefined);
  return db()
    .prepare(
      `UPDATE entries SET ${keys.map((k) => `${UPDATABLE[k]} = @${k}`).join(", ")}
       WHERE id = @id RETURNING ${COLUMNS}`,
    )
    .get({ ...changes, id }) as Entry | undefined;
}

export function setStatus(ids: number[], status: Status) {
  const stmt = db().prepare("UPDATE entries SET status = ? WHERE id = ?");
  db().transaction(() => ids.forEach((id) => stmt.run(status, id)))();
}

export function deleteEntries(ids: number[]) {
  const stmt = db().prepare("DELETE FROM entries WHERE id = ?");
  db().transaction(() => ids.forEach((id) => stmt.run(id)))();
}

// Sort keys come from the URL, so only these column names ever reach the SQL.
const SORT = {
  fullName: "full_name COLLATE NOCASE",
  personalID: "personal_id COLLATE NOCASE",
  status: "status",
  createdAt: "created_at",
} as const;
export type SortKey = keyof typeof SORT;

export type Filters = { q: string; status: Status | null; sort: SortKey; dir: "asc" | "desc" };

export function parseFilters(get: (key: string) => string | null | undefined): Filters {
  const sort = get("sort") ?? "";
  const status = get("status");
  return {
    q: (get("q") ?? "").trim().slice(0, 200),
    status: isStatus(status) ? status : null,
    sort: Object.hasOwn(SORT, sort) ? (sort as SortKey) : "createdAt",
    dir: get("dir") === "asc" ? "asc" : "desc",
  };
}

function searchClause(q: string) {
  if (!q) return { where: "1 = 1", params: {} };
  const fields = ["full_name", "email_address", "contact_number", "personal_id", "message"];
  return {
    where: `(${fields.map((f) => `${f} LIKE @like ESCAPE '\\'`).join(" OR ")})`,
    params: { like: `%${q.replace(/[\\%_]/g, "\\$&")}%` },
  };
}

export function listEntries(f: Filters, page?: { limit: number; offset: number }): Entry[] {
  const { where, params } = searchClause(f.q);
  return db()
    .prepare(
      `SELECT ${COLUMNS} FROM entries
       WHERE ${where} ${f.status ? "AND status = @status" : ""}
       ORDER BY ${SORT[f.sort]} ${f.dir === "asc" ? "ASC" : "DESC"}, id DESC
       LIMIT @limit OFFSET @offset`,
    )
    .all({
      ...params,
      ...(f.status && { status: f.status }),
      limit: page?.limit ?? -1,
      offset: page?.offset ?? 0,
    }) as Entry[];
}

/** Entries per status matching the search, for the filter tabs. */
export function countByStatus(q: string): Record<Status | "all", number> {
  const { where, params } = searchClause(q);
  const rows = db()
    .prepare(`SELECT status, COUNT(*) AS n FROM entries WHERE ${where} GROUP BY status`)
    .all(params) as { status: Status; n: number }[];
  const counts = { all: 0, new: 0, contacted: 0, closed: 0 };
  for (const { status, n } of rows) {
    counts[status] = n;
    counts.all += n;
  }
  return counts;
}

/* ---- the rep behind a personal ID --------------------------------------
   Only ever written by src/lib/reps.ts, which owns deciding whether a cached
   row is still worth trusting. */

export type CachedRep = {
  personalID: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  checkedAt: string;
};

export function repFromCache(personalID: string): CachedRep | undefined {
  return db()
    .prepare(
      `SELECT personal_id AS personalID, email, first_name AS firstName,
              last_name AS lastName, checked_at AS checkedAt
         FROM reps WHERE personal_id = ?`,
    )
    .get(personalID) as CachedRep | undefined;
}

export function cacheRep(rep: Omit<CachedRep, "checkedAt">) {
  db()
    .prepare(
      `INSERT INTO reps (personal_id, email, first_name, last_name, checked_at)
       VALUES (@personalID, @email, @firstName, @lastName, @checkedAt)
       ON CONFLICT(personal_id) DO UPDATE SET
         email = excluded.email, first_name = excluded.first_name,
         last_name = excluded.last_name, checked_at = excluded.checked_at`,
    )
    .run({ ...rep, checkedAt: new Date().toISOString() });
}
