import { defaultDisplayNameFromEmail } from './cfAccessAuth.js';
import { createMemoryFallbackStore, ensureSchema, type DbAdapter } from './db.js';
import type { PartnerLink, SwipeDecision, SwipeMovie, SwipeProfile } from './types.js';
import type { UserSwipeRecord } from './recommender.js';

const AVATAR_COLORS = [
  '#b91c1c',
  '#c2571a',
  '#0f766e',
  '#1d4ed8',
  '#7c3aed',
  '#be185d',
  '#4d7c0f',
  '#b45309',
];

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function pairOrder(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

function parseJsonArray(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export class SwipeStore {
  private readonly db: DbAdapter | null;
  private readonly mem = createMemoryFallbackStore();

  constructor(db: DbAdapter | null) {
    this.db = db;
  }

  get storageKind(): 'd1' | 'sqlite' | 'memory' {
    return this.db?.kind ?? 'memory';
  }

  private async ready(): Promise<DbAdapter | null> {
    if (this.db) {
      await ensureSchema(this.db);
      return this.db;
    }
    return null;
  }

  async listProfiles(): Promise<SwipeProfile[]> {
    const db = await this.ready();
    if (!db) {
      const profiles = [...this.mem.state.profiles.values()].sort((a, b) =>
        a.created_at.localeCompare(b.created_at)
      );
      return profiles.map((p) => {
        let likeCount = 0;
        let dislikeCount = 0;
        let watchedCount = 0;
        for (const s of this.mem.state.swipes.values()) {
          if (s.profile_id !== p.id) continue;
          if (s.decision === 'like') likeCount++;
          else if (s.decision === 'dislike') dislikeCount++;
          else if (s.decision === 'watched' || s.decision === 'loved') watchedCount++;
        }
        return {
          id: p.id,
          email: p.email,
          name: p.name,
          avatarColor: p.avatar_color,
          isAdmin: Boolean(p.is_admin),
          services: parseJsonArray(p.services_json),
          likeCount,
          dislikeCount,
          watchedCount,
          createdAt: p.created_at,
        };
      });
    }

    const rows = await db.queryAll<{
      id: string;
      email: string | null;
      name: string;
      avatar_color: string;
      is_admin: number;
      services_json: string;
      created_at: string;
      like_count: number;
      dislike_count: number;
      watched_count: number;
    }>(`
      SELECT
        p.id,
        p.email,
        p.name,
        p.avatar_color,
        p.is_admin,
        p.services_json,
        p.created_at,
        COALESCE(SUM(CASE WHEN s.decision = 'like' THEN 1 ELSE 0 END), 0) AS like_count,
        COALESCE(SUM(CASE WHEN s.decision = 'dislike' THEN 1 ELSE 0 END), 0) AS dislike_count,
        COALESCE(SUM(CASE WHEN s.decision IN ('watched', 'loved') THEN 1 ELSE 0 END), 0) AS watched_count
      FROM profiles p
      LEFT JOIN swipes s ON s.profile_id = p.id
      GROUP BY p.id
      ORDER BY p.created_at ASC
    `);

    return rows.map((r) => ({
      id: r.id,
      email: r.email,
      name: r.name,
      avatarColor: r.avatar_color,
      isAdmin: Boolean(r.is_admin),
      services: parseJsonArray(r.services_json),
      likeCount: Number(r.like_count ?? 0),
      dislikeCount: Number(r.dislike_count ?? 0),
      watchedCount: Number(r.watched_count ?? 0),
      createdAt: r.created_at,
    }));
  }

  async getProfileByEmail(email: string): Promise<SwipeProfile | null> {
    const norm = normalizeEmail(email);
    if (!norm) return null;
    const all = await this.listProfiles();
    return all.find((p) => p.email && normalizeEmail(p.email) === norm) ?? null;
  }

  async getProfileById(id: string): Promise<SwipeProfile | null> {
    const all = await this.listProfiles();
    return all.find((p) => p.id === id) ?? null;
  }

  async getOrCreateProfileByEmail(opts: {
    email: string;
    name?: string;
    avatarColor?: string;
    isAdmin?: boolean;
  }): Promise<SwipeProfile> {
    const email = normalizeEmail(opts.email);
    if (!email || !email.includes('@')) {
      throw new Error('A valid Google email address is required.');
    }

    const existing = await this.getProfileByEmail(email);
    if (existing) {
      if (opts.isAdmin && !existing.isAdmin) {
        const db = await this.ready();
        if (!db) {
          const row = this.mem.state.profiles.get(existing.id);
          if (row) row.is_admin = 1;
        } else {
          await db.execute(`UPDATE profiles SET is_admin = 1 WHERE id = ?`, [existing.id]);
        }
        return { ...existing, isAdmin: true };
      }
      return existing;
    }

    const db = await this.ready();
    const all = await this.listProfiles();
    const id = `u_${randomHex(6)}`;
    const token = randomHex(12);
    const name = (opts.name || '').trim().slice(0, 40) || defaultDisplayNameFromEmail(email);
    const avatarColor = opts.avatarColor || AVATAR_COLORS[all.length % AVATAR_COLORS.length];
    const isAdmin = opts.isAdmin || all.length === 0 ? 1 : 0;
    const createdAt = new Date().toISOString();

    if (!db) {
      this.mem.state.profiles.set(id, {
        id,
        email,
        name,
        avatar_color: avatarColor,
        token,
        is_admin: isAdmin,
        services_json: '[]',
        created_at: createdAt,
      });
    } else {
      await db.execute(
        `INSERT INTO profiles (id, email, name, avatar_color, token, is_admin, services_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, email, name, avatarColor, token, isAdmin, '[]', createdAt]
      );
    }

    return {
      id,
      email,
      name,
      avatarColor,
      isAdmin: Boolean(isAdmin),
      services: [],
      likeCount: 0,
      dislikeCount: 0,
      watchedCount: 0,
      createdAt,
    };
  }

  async updateProfile(
    profileId: string,
    updates: { name?: string; avatarColor?: string; services?: string[] }
  ): Promise<SwipeProfile | null> {
    const db = await this.ready();
    const current = await this.getProfileById(profileId);
    if (!current) return null;

    const nextName =
      typeof updates.name === 'string' && updates.name.trim()
        ? updates.name.trim().slice(0, 40)
        : current.name;
    const nextColor =
      typeof updates.avatarColor === 'string' && /^#[0-9a-f]{6}$/i.test(updates.avatarColor)
        ? updates.avatarColor
        : current.avatarColor;
    const nextServices = Array.isArray(updates.services)
      ? [...new Set(updates.services.map((s) => s.trim()).filter(Boolean))]
      : current.services;

    if (!db) {
      const p = this.mem.state.profiles.get(profileId);
      if (p) {
        p.name = nextName;
        p.avatar_color = nextColor;
        p.services_json = JSON.stringify(nextServices);
      }
    } else {
      await db.execute(
        `UPDATE profiles SET name = ?, avatar_color = ?, services_json = ? WHERE id = ?`,
        [nextName, nextColor, JSON.stringify(nextServices), profileId]
      );
    }

    return this.getProfileById(profileId);
  }

  async deleteProfile(profileId: string): Promise<void> {
    const db = await this.ready();
    if (!db) {
      this.mem.state.profiles.delete(profileId);
      for (const [k, v] of this.mem.state.partnerLinks.entries()) {
        if (v.user_a_id === profileId || v.user_b_id === profileId) {
          this.mem.state.partnerLinks.delete(k);
        }
      }
      for (const [k, v] of this.mem.state.swipes.entries()) {
        if (v.profile_id === profileId) this.mem.state.swipes.delete(k);
      }
      return;
    }
    await db.execute(`DELETE FROM partner_links WHERE user_a_id = ? OR user_b_id = ?`, [profileId, profileId]);
    await db.execute(`DELETE FROM swipes WHERE profile_id = ?`, [profileId]);
    await db.execute(`DELETE FROM profiles WHERE id = ?`, [profileId]);
  }

  async listPartnerLinks(): Promise<PartnerLink[]> {
    const db = await this.ready();
    if (!db) {
      return [...this.mem.state.partnerLinks.values()].map((r) => ({
        userAId: r.user_a_id,
        userBId: r.user_b_id,
        label: r.label,
        createdAt: r.created_at,
      }));
    }
    const rows = await db.queryAll<{
      user_a_id: string;
      user_b_id: string;
      label: string | null;
      created_at: string;
    }>(`SELECT user_a_id, user_b_id, label, created_at FROM partner_links ORDER BY created_at ASC`);
    return rows.map((r) => ({
      userAId: r.user_a_id,
      userBId: r.user_b_id,
      label: r.label,
      createdAt: r.created_at,
    }));
  }

  async getPartnerIdsForProfile(profileId: string): Promise<string[]> {
    const links = await this.listPartnerLinks();
    const ids: string[] = [];
    for (const l of links) {
      if (l.userAId === profileId) ids.push(l.userBId);
      else if (l.userBId === profileId) ids.push(l.userAId);
    }
    return ids;
  }

  async pairPartners(userA: string, userB: string, label: string | null = null): Promise<PartnerLink> {
    if (userA === userB) throw new Error('Cannot pair an account with itself.');
    const [a, b] = pairOrder(userA, userB);
    const createdAt = new Date().toISOString();
    const db = await this.ready();
    if (!db) {
      this.mem.state.partnerLinks.set(`${a}::${b}`, {
        user_a_id: a,
        user_b_id: b,
        label,
        created_at: createdAt,
      });
    } else {
      await db.execute(
        `INSERT INTO partner_links (user_a_id, user_b_id, label, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_a_id, user_b_id) DO UPDATE SET label = excluded.label`,
        [a, b, label, createdAt]
      );
    }
    return { userAId: a, userBId: b, label, createdAt };
  }

  async unpairPartners(userA: string, userB: string): Promise<void> {
    const [a, b] = pairOrder(userA, userB);
    const db = await this.ready();
    if (!db) {
      this.mem.state.partnerLinks.delete(`${a}::${b}`);
      return;
    }
    await db.execute(`DELETE FROM partner_links WHERE user_a_id = ? AND user_b_id = ?`, [a, b]);
  }

  async recordSwipe(
    profileId: string,
    movieId: string,
    decision: SwipeDecision,
    movieSnapshot?: SwipeMovie
  ): Promise<void> {
    const now = new Date().toISOString();
    const db = await this.ready();
    if (!db) {
      const key = `${profileId}::${movieId}`;
      const prev = this.mem.state.swipes.get(key);
      this.mem.state.swipes.set(key, {
        profile_id: profileId,
        movie_id: movieId,
        decision,
        created_at: prev?.created_at ?? now,
        updated_at: now,
      });
    } else {
      await db.execute(
        `INSERT INTO swipes (profile_id, movie_id, decision, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(profile_id, movie_id) DO UPDATE SET decision = excluded.decision, updated_at = excluded.updated_at`,
        [profileId, movieId, decision, now, now]
      );
    }

    if (movieSnapshot) {
      await this.saveMovieSnapshot(movieSnapshot);
    }
  }

  async deleteSwipe(profileId: string, movieId: string): Promise<void> {
    const db = await this.ready();
    if (!db) {
      this.mem.state.swipes.delete(`${profileId}::${movieId}`);
      return;
    }
    await db.execute(`DELETE FROM swipes WHERE profile_id = ? AND movie_id = ?`, [profileId, movieId]);
  }

  async getSwipesForProfile(profileId: string): Promise<UserSwipeRecord[]> {
    const db = await this.ready();
    if (!db) {
      return [...this.mem.state.swipes.values()]
        .filter((s) => s.profile_id === profileId)
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        .map((s) => ({
          movieId: s.movie_id,
          decision: s.decision as SwipeDecision,
          updatedAt: s.updated_at,
        }));
    }
    const rows = await db.queryAll<{ movie_id: string; decision: string; updated_at: string }>(
      `SELECT movie_id, decision, updated_at FROM swipes WHERE profile_id = ? ORDER BY updated_at DESC`,
      [profileId]
    );
    return rows.map((r) => ({
      movieId: r.movie_id,
      decision: r.decision as SwipeDecision,
      updatedAt: r.updated_at,
    }));
  }

  async getSwipesForProfiles(profileIds: string[]): Promise<Map<string, UserSwipeRecord[]>> {
    const out = new Map<string, UserSwipeRecord[]>();
    for (const id of profileIds) out.set(id, []);
    if (profileIds.length === 0) return out;

    const db = await this.ready();
    if (!db) {
      const idSet = new Set(profileIds);
      for (const s of this.mem.state.swipes.values()) {
        if (!idSet.has(s.profile_id)) continue;
        out.get(s.profile_id)!.push({
          movieId: s.movie_id,
          decision: s.decision as SwipeDecision,
          updatedAt: s.updated_at,
        });
      }
      return out;
    }

    const placeholders = profileIds.map(() => '?').join(',');
    const rows = await db.queryAll<{
      profile_id: string;
      movie_id: string;
      decision: string;
      updated_at: string;
    }>(
      `SELECT profile_id, movie_id, decision, updated_at FROM swipes WHERE profile_id IN (${placeholders}) ORDER BY updated_at DESC`,
      profileIds
    );
    for (const r of rows) {
      out.get(r.profile_id)?.push({
        movieId: r.movie_id,
        decision: r.decision as SwipeDecision,
        updatedAt: r.updated_at,
      });
    }
    return out;
  }

  async saveMovieSnapshot(movie: SwipeMovie, trailerUrl?: string | null): Promise<void> {
    const now = new Date().toISOString();
    const db = await this.ready();
    const payload = JSON.stringify(movie);
    if (!db) {
      const prev = this.mem.state.movieSnapshots.get(movie.id);
      this.mem.state.movieSnapshots.set(movie.id, {
        movie_id: movie.id,
        payload_json: payload,
        trailer_url: trailerUrl !== undefined ? trailerUrl : prev?.trailer_url ?? movie.trailerUrl ?? null,
        trailer_fetched_at: trailerUrl !== undefined ? now : prev?.trailer_fetched_at ?? null,
        updated_at: now,
      });
      return;
    }
    await db.execute(
      `INSERT INTO movie_snapshots (movie_id, payload_json, trailer_url, trailer_fetched_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(movie_id) DO UPDATE SET
         payload_json = excluded.payload_json,
         trailer_url = COALESCE(excluded.trailer_url, movie_snapshots.trailer_url),
         trailer_fetched_at = COALESCE(excluded.trailer_fetched_at, movie_snapshots.trailer_fetched_at),
         updated_at = excluded.updated_at`,
      [
        movie.id,
        payload,
        trailerUrl ?? movie.trailerUrl ?? null,
        trailerUrl ? now : null,
        now,
      ]
    );
  }

  async getMovieSnapshots(movieIds?: string[]): Promise<Map<string, SwipeMovie>> {
    const map = new Map<string, SwipeMovie>();
    const db = await this.ready();
    if (!db) {
      for (const [id, row] of this.mem.state.movieSnapshots.entries()) {
        if (movieIds && !movieIds.includes(id)) continue;
        try {
          const parsed = JSON.parse(row.payload_json) as SwipeMovie;
          if (row.trailer_url && !parsed.trailerUrl) parsed.trailerUrl = row.trailer_url;
          map.set(id, parsed);
        } catch {
          // ignore
        }
      }
      return map;
    }

    let rows: Array<{ movie_id: string; payload_json: string; trailer_url: string | null }>;
    if (movieIds && movieIds.length > 0) {
      const placeholders = movieIds.map(() => '?').join(',');
      rows = await db.queryAll(
        `SELECT movie_id, payload_json, trailer_url FROM movie_snapshots WHERE movie_id IN (${placeholders})`,
        movieIds
      );
    } else {
      rows = await db.queryAll(`SELECT movie_id, payload_json, trailer_url FROM movie_snapshots LIMIT 1000`);
    }

    for (const r of rows) {
      try {
        const parsed = JSON.parse(r.payload_json) as SwipeMovie;
        if (r.trailer_url && !parsed.trailerUrl) parsed.trailerUrl = r.trailer_url;
        map.set(r.movie_id, parsed);
      } catch {
        // ignore
      }
    }
    return map;
  }
}
