/**
 * Lightweight SQL adapter that runs identically on Cloudflare D1 (production)
 * and Node's built-in node:sqlite (local dev / self-hosted Express).
 */

export type SqlParam = string | number | null;

export interface DbAdapter {
  readonly kind: 'd1' | 'sqlite' | 'memory';
  queryAll<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  queryFirst<T = Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T | null>;
  execute(sql: string, params?: SqlParam[]): Promise<{ changes: number }>;
}

/** Minimal Cloudflare D1 interface (avoids requiring @cloudflare/workers-types). */
export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number } }>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export function createD1Adapter(d1: D1DatabaseLike): DbAdapter {
  return {
    kind: 'd1',
    async queryAll<T>(sql: string, params: SqlParam[] = []): Promise<T[]> {
      const stmt = params.length ? d1.prepare(sql).bind(...params) : d1.prepare(sql);
      const res = await stmt.all<T>();
      return res.results ?? [];
    },
    async queryFirst<T>(sql: string, params: SqlParam[] = []): Promise<T | null> {
      const stmt = params.length ? d1.prepare(sql).bind(...params) : d1.prepare(sql);
      return (await stmt.first<T>()) ?? null;
    },
    async execute(sql: string, params: SqlParam[] = []): Promise<{ changes: number }> {
      const stmt = params.length ? d1.prepare(sql).bind(...params) : d1.prepare(sql);
      const res = await stmt.run();
      return { changes: res.meta?.changes ?? 0 };
    },
  };
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS profiles (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE,
    name TEXT NOT NULL,
    avatar_color TEXT NOT NULL DEFAULT '#b91c1c',
    token TEXT NOT NULL UNIQUE,
    is_admin INTEGER NOT NULL DEFAULT 0,
    services_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS partner_links (
    user_a_id TEXT NOT NULL,
    user_b_id TEXT NOT NULL,
    label TEXT,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_a_id, user_b_id)
  )`,
  `CREATE TABLE IF NOT EXISTS swipes (
    profile_id TEXT NOT NULL,
    movie_id TEXT NOT NULL,
    decision TEXT NOT NULL CHECK (decision IN ('like', 'dislike', 'loved', 'watched', 'skip')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (profile_id, movie_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_swipes_profile_decision ON swipes(profile_id, decision)`,
  `CREATE INDEX IF NOT EXISTS idx_swipes_movie_decision ON swipes(movie_id, decision)`,
  `CREATE TABLE IF NOT EXISTS movie_snapshots (
    movie_id TEXT PRIMARY KEY,
    payload_json TEXT NOT NULL,
    trailer_url TEXT,
    trailer_fetched_at TEXT,
    updated_at TEXT NOT NULL
  )`,
];

const initializedDbs = new WeakSet<DbAdapter>();

export async function ensureSchema(db: DbAdapter): Promise<void> {
  if (db.kind === 'memory' || initializedDbs.has(db)) return;
  for (const sql of SCHEMA_STATEMENTS) {
    await db.execute(sql);
  }
  // Safe incremental migration if profiles table pre-existed without `email`
  try {
    await db.execute(`ALTER TABLE profiles ADD COLUMN email TEXT`);
  } catch {
    // Column already exists
  }
  try {
    await db.execute(`CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_email ON profiles(email)`);
  } catch {
    // Index already exists
  }
  initializedDbs.add(db);
}

/**
 * Ephemeral in-memory fallback used only when a Cloudflare Pages deployment
 * hasn't attached its D1 `DB` binding yet, so the UI still loads cleanly and
 * displays setup guidance instead of crashing with HTTP 500.
 */
interface MemoryState {
  profiles: Map<
    string,
    {
      id: string;
      email: string | null;
      name: string;
      avatar_color: string;
      token: string;
      is_admin: number;
      services_json: string;
      created_at: string;
    }
  >;
  partnerLinks: Map<string, { user_a_id: string; user_b_id: string; label: string | null; created_at: string }>;
  swipes: Map<
    string,
    { profile_id: string; movie_id: string; decision: string; created_at: string; updated_at: string }
  >;
  movieSnapshots: Map<
    string,
    {
      movie_id: string;
      payload_json: string;
      trailer_url: string | null;
      trailer_fetched_at: string | null;
      updated_at: string;
    }
  >;
}

const globalMemory: MemoryState = {
  profiles: new Map(),
  partnerLinks: new Map(),
  swipes: new Map(),
  movieSnapshots: new Map(),
};

export function createMemoryFallbackStore(): {
  kind: 'memory';
  state: MemoryState;
} {
  return { kind: 'memory', state: globalMemory };
}
