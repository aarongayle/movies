import { TTLCache, fetchWithTimeout } from './cache.js';
import { SERVICE_ORDER, STREAMING_SERVICES, fetchBrowsePage, type BrowseTile } from './rtBrowse.js';
import { scorePopularity } from './popularity.js';
import { SNAPSHOT_URL, isSnapshot, type SnapshotMovie, type StreamingSnapshot } from './snapshot.js';
import type { StreamingMovie, StreamingResponse } from './types.js';

/**
 * Streaming releases = nightly RT snapshot (deep history + size signals, built by
 * scripts/build-streaming-data.ts) + a few live RT pages so today's releases and
 * current popularity show up without waiting for the next snapshot.
 *
 * Subrequest budget (Workers free plan allows 50): 1 snapshot + 9 services + 2
 * popular = 12 normally; 9x3 + 5 + 1 = 33 if the snapshot is unavailable.
 */

const streamingCache = new TTLCache<StreamingResponse>(60 * 60 * 1000);
const snapshotOnlyCache = new TTLCache<StreamingResponse>(60 * 60 * 1000);

type SnapshotLoader = () => Promise<StreamingSnapshot | null>;

let snapshotLoader: SnapshotLoader = async () => {
  const res = await fetchWithTimeout(SNAPSHOT_URL, { headers: { Accept: 'application/json' } }, 8000);
  if (!res.ok) throw new Error(`snapshot HTTP ${res.status}`);
  const data = await res.json();
  return isSnapshot(data) ? data : null;
};

/** Local dev can point this at a file (see server/index.ts). */
export function setSnapshotLoader(loader: SnapshotLoader): void {
  snapshotLoader = loader;
}

function getTodayIso(): string {
  // US Central-ish day boundary
  return new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

async function livePages(filter: string, pages: number): Promise<BrowseTile[]> {
  const settled = await Promise.allSettled([...Array(pages).keys()].map((p) => fetchBrowsePage(filter, p, { timeoutMs: 8000, retries: 0 })));
  return settled.flatMap((s) => (s.status === 'fulfilled' ? s.value.tiles : []));
}

export async function getStreamingMovies(): Promise<StreamingResponse> {
  return streamingCache.getOrLoad('streaming_all', async () => {
    const today = getTodayIso();

    const snapshot = await snapshotLoader().catch((err) => {
      console.warn('streaming snapshot unavailable:', err instanceof Error ? err.message : err);
      return null;
    });
    const deep = !snapshot;

    const [serviceTiles, popularTiles] = await Promise.all([
      Promise.all(STREAMING_SERVICES.map((s) => livePages(`affiliates:${s.slug}~sort:newest`, deep ? 3 : 1))),
      livePages('sort:popular', deep ? 5 : 2),
    ]);

    // --- merge ---
    const byId = new Map<string, SnapshotMovie>();
    for (const m of snapshot?.movies ?? []) byId.set(m.id, { ...m, services: [...m.services] });

    const upsert = (t: BrowseTile, service: string | null) => {
      if (!t.streamingDate || !t.streamingDateLabel) return;
      const existing = byId.get(t.id);
      if (existing) {
        // Live scores are fresher
        existing.criticsScore = t.criticsScore ?? existing.criticsScore;
        existing.criticsCertified = t.criticsScore !== null ? t.criticsCertified : existing.criticsCertified;
        existing.audienceScore = t.audienceScore ?? existing.audienceScore;
        existing.audienceCertified = t.audienceScore !== null ? t.audienceCertified : existing.audienceCertified;
        existing.posterUrl = existing.posterUrl ?? t.posterUrl;
        if (service && !existing.services.includes(service)) existing.services.push(service);
      } else {
        byId.set(t.id, {
          ...t,
          streamingDate: t.streamingDate,
          streamingDateLabel: t.streamingDateLabel,
          services: service ? [service] : [],
          meta: null,
          metaFetchedAt: null,
        });
      }
    };
    STREAMING_SERVICES.forEach((s, i) => serviceTiles[i].forEach((t) => upsert(t, s.name)));
    popularTiles.forEach((t) => upsert(t, null));

    // Popularity rank: live top of the chart wins; snapshot ranks fill in the rest.
    const liveRank = new Map<string, number>();
    popularTiles.forEach((t, i) => {
      if (!liveRank.has(t.id)) liveRank.set(t.id, i + 1);
    });
    const liveDepth = popularTiles.length;
    const rankOf = (id: string): number | null => {
      const live = liveRank.get(id);
      if (live) return live;
      const snap = snapshot?.popular[id];
      if (!snap) return null;
      return liveDepth ? Math.max(snap, liveDepth + 1) : snap;
    };

    const movies: StreamingMovie[] = [];
    const allServices = new Set<string>();
    for (const m of byId.values()) {
      if (m.streamingDate > today) continue;
      // No RT scores and not on the popularity chart: pure noise (and ~40% of the payload).
      if (m.criticsScore === null && m.audienceScore === null && !rankOf(m.id)) continue;
      const meta = m.meta;
      const base = {
        criticsScore: m.criticsScore,
        audienceScore: m.audienceScore,
        criticReviewCount: meta?.criticReviewCount ?? null,
        audienceRatingCount: meta?.audienceRatingCount ?? null,
        audienceVerified: meta?.audienceVerified ?? false,
        boxOfficeUsd: meta?.boxOfficeUsd ?? null,
        theatricalRelease: meta?.theatricalRelease ?? null,
        popularRank: rankOf(m.id),
      };
      const derived = scorePopularity({ ...base, enriched: Boolean(meta) });
      // RT's "Prime Video" list includes Amazon rentals. If it's also rentable on
      // Digital (Fandango at Home), Prime is almost certainly rent/buy too, not
      // included with Prime, so don't advertise it as a Prime Video stream.
      if (m.services.includes('Digital')) m.services = m.services.filter((s) => s !== 'Prime Video');
      m.services.sort((a, b) => SERVICE_ORDER.indexOf(a) - SERVICE_ORDER.indexOf(b));
      m.services.forEach((s) => allServices.add(s));
      movies.push({
        id: m.id,
        title: m.title,
        streamingDate: m.streamingDate,
        streamingDateLabel: m.streamingDateLabel,
        posterUrl: m.posterUrl,
        rtUrl: m.rtUrl,
        criticsCertified: m.criticsCertified,
        audienceCertified: m.audienceCertified,
        services: m.services,
        theatricalDate: meta?.theatricalDate ?? null,
        distributor: meta?.distributor ?? null,
        genres: meta?.genres ?? [],
        director: meta?.director ?? null,
        cast: meta?.cast ?? [],
        runtimeMinutes: meta?.runtimeMinutes ?? null,
        rating: meta?.rating ?? null,
        language: meta?.language ?? null,
        synopsis: meta?.synopsis ?? null,
        consensus: meta?.consensus ?? null,
        trailerPublicId: meta?.trailerPublicId ?? null,
        ...base,
        ...derived,
      });
    }

    movies.sort((a, b) => b.popularity - a.popularity || b.streamingDate.localeCompare(a.streamingDate));

    return {
      today,
      fetchedAt: new Date().toISOString(),
      dataGeneratedAt: snapshot?.generatedAt ?? null,
      services: SERVICE_ORDER.filter((s) => allServices.has(s)),
      movies,
    };
  });
}

/**
 * Lightweight snapshot-only streaming loader (1 single subrequest!) used by
 * Movie Tinder's unified catalog so Cloudflare Workers stays well under its
 * 50-subrequest budget even on cold isolates.
 */
export async function getStreamingMoviesFast(): Promise<StreamingResponse> {
  const fullCached = streamingCache.get('streaming_all');
  if (fullCached) return fullCached;

  return snapshotOnlyCache.getOrLoad('streaming_snap', async () => {
    const today = getTodayIso();
    const snapshot = await snapshotLoader().catch(() => null);
    if (!snapshot) {
      return getStreamingMovies();
    }

    const movies: StreamingMovie[] = [];
    const allServices = new Set<string>();
    for (const m of snapshot.movies) {
      if (m.streamingDate > today) continue;
      const popularRank = snapshot.popular[m.id] ?? null;
      if (m.criticsScore === null && m.audienceScore === null && !popularRank) continue;
      const meta = m.meta;
      const base = {
        criticsScore: m.criticsScore,
        audienceScore: m.audienceScore,
        criticReviewCount: meta?.criticReviewCount ?? null,
        audienceRatingCount: meta?.audienceRatingCount ?? null,
        audienceVerified: meta?.audienceVerified ?? false,
        boxOfficeUsd: meta?.boxOfficeUsd ?? null,
        theatricalRelease: meta?.theatricalRelease ?? null,
        popularRank,
      };
      const derived = scorePopularity({ ...base, enriched: Boolean(meta) });
      let services = [...m.services];
      if (services.includes('Digital')) services = services.filter((s) => s !== 'Prime Video');
      services.sort((a, b) => SERVICE_ORDER.indexOf(a) - SERVICE_ORDER.indexOf(b));
      services.forEach((s) => allServices.add(s));
      movies.push({
        id: m.id,
        title: m.title,
        streamingDate: m.streamingDate,
        streamingDateLabel: m.streamingDateLabel,
        posterUrl: m.posterUrl,
        rtUrl: m.rtUrl,
        criticsCertified: m.criticsCertified,
        audienceCertified: m.audienceCertified,
        services,
        theatricalDate: meta?.theatricalDate ?? null,
        distributor: meta?.distributor ?? null,
        genres: meta?.genres ?? [],
        director: meta?.director ?? null,
        cast: meta?.cast ?? [],
        runtimeMinutes: meta?.runtimeMinutes ?? null,
        rating: meta?.rating ?? null,
        language: meta?.language ?? null,
        synopsis: meta?.synopsis ?? null,
        consensus: meta?.consensus ?? null,
        trailerPublicId: meta?.trailerPublicId ?? null,
        ...base,
        ...derived,
      });
    }

    movies.sort((a, b) => b.popularity - a.popularity || b.streamingDate.localeCompare(a.streamingDate));

    return {
      today,
      fetchedAt: new Date().toISOString(),
      dataGeneratedAt: snapshot.generatedAt,
      services: SERVICE_ORDER.filter((s) => allServices.has(s)),
      movies,
    };
  });
}
