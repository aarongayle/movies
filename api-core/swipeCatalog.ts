import { getClassicMovies } from './allTimeClassics.js';
import { fetchWithTimeout, TTLCache } from './cache.js';
import { DEFAULT_ZIP } from './location.js';
import { normalizeKey } from './rottenTomatoes.js';
import { getShowtimesForZip, getTodayLocalDate } from './showtimes.js';
import { getStreamingMoviesFast } from './streaming.js';
import type { CatalogSource, MovieAvailability, SwipeMovie } from './types.js';

const SUBSCRIPTION_SERVICES = new Set([
  'Netflix',
  'Hulu',
  'Max',
  'Disney+',
  'Prime Video',
  'Apple TV+',
  'Peacock',
  'Paramount+',
  'Tubi',
  'Pluto TV',
  'MGM+',
  'Starz',
  'Criterion Channel',
  'MUBI',
  'Shudder',
]);

const tmdbCatalogCache = new TTLCache<SwipeMovie[]>(6 * 60 * 60 * 1000);

function rtPathFromUrl(url?: string | null): string | null {
  if (!url) return null;
  const m = url.match(/rottentomatoes\.com(\/m\/[^/?#]+)/i);
  return m ? m[1] : null;
}

function upgradePoster(url?: string | null): string | null {
  if (!url) return null;
  return url.replace(/\/\d+x\d+\/v2\//, '/412x610/v2/');
}

function mergeAvailability(a: MovieAvailability, b: MovieAvailability): MovieAvailability {
  return {
    inTheaters: a.inTheaters || b.inTheaters,
    theaterNames: [...new Set([...a.theaterNames, ...b.theaterNames])],
    freeStreaming: [...new Set([...a.freeStreaming, ...b.freeStreaming])],
    paidStreaming: [...new Set([...a.paidStreaming, ...b.paidStreaming])],
  };
}

function mergeSources(a: CatalogSource[], b: CatalogSource[]): CatalogSource[] {
  return [...new Set([...a, ...b])];
}

function mergeMovie(existing: SwipeMovie, incoming: SwipeMovie): SwipeMovie {
  const genres = [...new Set([...existing.genres, ...incoming.genres])];
  const cast = existing.cast.length >= incoming.cast.length ? existing.cast : incoming.cast;
  return {
    ...existing,
    releaseYear: existing.releaseYear ?? incoming.releaseYear,
    rating: existing.rating ?? incoming.rating,
    runtimeMinutes: existing.runtimeMinutes ?? incoming.runtimeMinutes,
    genres,
    director: existing.director ?? incoming.director,
    cast,
    distributor: existing.distributor ?? incoming.distributor ?? null,
    language: existing.language ?? incoming.language ?? null,
    boxOfficeUsd: existing.boxOfficeUsd ?? incoming.boxOfficeUsd ?? null,
    theatricalRelease: existing.theatricalRelease ?? incoming.theatricalRelease ?? null,
    synopsis: existing.synopsis ?? incoming.synopsis,
    consensus: existing.consensus ?? incoming.consensus,
    posterUrl: existing.posterUrl ?? incoming.posterUrl,
    backdropUrl: existing.backdropUrl ?? incoming.backdropUrl,
    rtUrl: existing.rtUrl ?? incoming.rtUrl,
    criticsScore: existing.criticsScore ?? incoming.criticsScore,
    criticsCertified: existing.criticsCertified || incoming.criticsCertified,
    audienceScore: existing.audienceScore ?? incoming.audienceScore,
    audienceCertified: existing.audienceCertified || incoming.audienceCertified,
    popularity: Math.max(existing.popularity, incoming.popularity),
    sources: mergeSources(existing.sources, incoming.sources),
    availability: mergeAvailability(existing.availability, incoming.availability),
    trailerPublicId: existing.trailerPublicId ?? incoming.trailerPublicId,
    trailerUrl: existing.trailerUrl ?? incoming.trailerUrl,
    youtubeId: existing.youtubeId ?? incoming.youtubeId,
    embedding: existing.embedding ?? incoming.embedding ?? null,
  };
}

/** Optional TMDB enrichment when TMDB_API_KEY is configured. */
async function fetchTmdbSupplements(tmdbApiKey?: string): Promise<SwipeMovie[]> {
  if (!tmdbApiKey) return [];
  return tmdbCatalogCache
    .getOrLoad(tmdbApiKey.slice(0, 8), async () => {
      const genreMap = new Map<number, string>([
        [28, 'Action'],
        [12, 'Adventure'],
        [16, 'Animation'],
        [35, 'Comedy'],
        [80, 'Crime'],
        [99, 'Documentary'],
        [18, 'Drama'],
        [10751, 'Family'],
        [14, 'Fantasy'],
        [36, 'History'],
        [27, 'Horror'],
        [10402, 'Music'],
        [9648, 'Mystery & Thriller'],
        [10749, 'Romance'],
        [878, 'Sci-Fi'],
        [53, 'Mystery & Thriller'],
        [10752, 'War'],
        [37, 'Western'],
      ]);

      const pages = await Promise.allSettled([
        fetchWithTimeout(
          `https://api.themoviedb.org/3/movie/top_rated?api_key=${encodeURIComponent(tmdbApiKey)}&language=en-US&page=1`,
          {},
          6000
        ).then((r) => (r.ok ? r.json() : null)),
        fetchWithTimeout(
          `https://api.themoviedb.org/3/movie/top_rated?api_key=${encodeURIComponent(tmdbApiKey)}&language=en-US&page=2`,
          {},
          6000
        ).then((r) => (r.ok ? r.json() : null)),
      ]);

      const out: SwipeMovie[] = [];
      for (const settled of pages) {
        if (settled.status !== 'fulfilled' || !settled.value) continue;
        const results = (settled.value as { results?: Array<Record<string, unknown>> }).results ?? [];
        for (const r of results) {
          const title = String(r.title || '').trim();
          const tmdbId = Number(r.id);
          if (!title || !tmdbId) continue;
          const releaseDate = String(r.release_date || '');
          const year = releaseDate.length >= 4 ? Number(releaseDate.slice(0, 4)) : null;
          const voteAvg = Number(r.vote_average || 0);
          const audienceScore = voteAvg > 0 ? Math.round(voteAvg * 10) : null;
          const genreIds = Array.isArray(r.genre_ids) ? (r.genre_ids as number[]) : [];
          const genres = [...new Set(genreIds.map((id) => genreMap.get(id)).filter((g): g is string => Boolean(g)))];
          const posterPath = r.poster_path ? `https://image.tmdb.org/t/p/w500${r.poster_path}` : null;
          const backdropPath = r.backdrop_path ? `https://image.tmdb.org/t/p/w780${r.backdrop_path}` : null;

          out.push({
            id: `tmdb:${tmdbId}`,
            title,
            releaseYear: Number.isFinite(year) ? year : null,
            rating: null,
            runtimeMinutes: null,
            genres,
            director: null,
            cast: [],
            synopsis: typeof r.overview === 'string' && r.overview.trim() ? r.overview.trim() : null,
            consensus: null,
            posterUrl: posterPath,
            backdropUrl: backdropPath,
            rtUrl: null,
            criticsScore: null,
            criticsCertified: false,
            audienceScore,
            audienceCertified: Boolean(audienceScore && audienceScore >= 85),
            popularity: Math.min(95, Math.max(60, Math.round(Number(r.popularity || 50)))),
            sources: ['tmdb', 'classic'],
            availability: {
              inTheaters: false,
              theaterNames: [],
              freeStreaming: [],
              paidStreaming: ['Digital Rent/Buy'],
            },
          });
        }
      }
      return out;
    })
    .catch(() => []);
}

export async function buildUnifiedCatalog(opts: {
  zip?: string;
  tmdbApiKey?: string;
  includeTheaters?: boolean;
} = {}): Promise<SwipeMovie[]> {
  const zip = opts.zip || DEFAULT_ZIP;
  const includeTheaters = opts.includeTheaters ?? true;

  const [theatersRes, streamingRes, tmdbRes] = await Promise.allSettled([
    includeTheaters
      ? getShowtimesForZip(zip, getTodayLocalDate(), zip === DEFAULT_ZIP ? 'default' : 'zip', { lightRt: true })
      : Promise.resolve(null),
    getStreamingMoviesFast(),
    fetchTmdbSupplements(opts.tmdbApiKey),
  ]);

  const byId = new Map<string, SwipeMovie>();
  const idByTitleYear = new Map<string, string>();

  const upsert = (movie: SwipeMovie) => {
    const titleKey = `${normalizeKey(movie.title)}::${movie.releaseYear ?? ''}`;
    const looseTitleKey = normalizeKey(movie.title);

    let targetId = movie.id;
    if (!byId.has(targetId)) {
      const matched = idByTitleYear.get(titleKey) || (movie.releaseYear === null ? idByTitleYear.get(looseTitleKey) : undefined);
      if (matched && byId.has(matched)) {
        targetId = matched;
      }
    }

    const existing = byId.get(targetId);
    if (existing) {
      // Prefer canonical RT `/m/...` id if incoming has one and existing didn't
      const merged = mergeMovie(existing, movie);
      if (!existing.id.startsWith('/m/') && movie.id.startsWith('/m/')) {
        byId.delete(existing.id);
        merged.id = movie.id;
        byId.set(movie.id, merged);
        idByTitleYear.set(titleKey, movie.id);
        idByTitleYear.set(looseTitleKey, movie.id);
      } else {
        byId.set(targetId, merged);
      }
    } else {
      byId.set(movie.id, movie);
      idByTitleYear.set(titleKey, movie.id);
      if (!idByTitleYear.has(looseTitleKey)) {
        idByTitleYear.set(looseTitleKey, movie.id);
      }
    }
  };

  // 1. All-time classics first (so RT canonical IDs + rich metadata anchor everything)
  for (const classic of getClassicMovies()) {
    upsert(classic);
  }

  // 2. Streaming releases (newest + popular across last 36 months)
  if (streamingRes.status === 'fulfilled' && streamingRes.value) {
    // Take top ~320 streaming titles (non-obscure, with posters & signals) so deck stays high quality
    const streamingMovies = streamingRes.value.movies
      .filter((m) => !m.lesserKnown || m.popularity >= 28 || (m.popularRank !== null && m.popularRank <= 200))
      .slice(0, 320);

    for (const sm of streamingMovies) {
      const freeStreaming: string[] = [];
      const paidStreaming: string[] = [];
      for (const svc of sm.services) {
        if (svc === 'Digital') {
          paidStreaming.push('Rent / Buy');
        } else if (SUBSCRIPTION_SERVICES.has(svc)) {
          freeStreaming.push(svc);
        } else {
          freeStreaming.push(svc);
        }
      }
      if (freeStreaming.length === 0 && paidStreaming.length === 0) {
        paidStreaming.push('Rent / Buy');
      }

      const yearFromTheatrical = sm.theatricalDate ? Number(sm.theatricalDate.slice(0, 4)) : null;
      const yearFromStreaming = sm.streamingDate ? Number(sm.streamingDate.slice(0, 4)) : null;

      upsert({
        id: sm.id,
        title: sm.title,
        releaseYear: yearFromTheatrical || yearFromStreaming || null,
        rating: sm.rating ?? null,
        runtimeMinutes: sm.runtimeMinutes ?? null,
        genres: sm.genres,
        director: sm.director ?? null,
        cast: sm.cast ?? [],
        distributor: sm.distributor ?? null,
        language: sm.language ?? null,
        boxOfficeUsd: sm.boxOfficeUsd ?? null,
        theatricalRelease: sm.theatricalRelease ?? null,
        synopsis: sm.synopsis ?? null,
        consensus: sm.consensus ?? null,
        posterUrl: upgradePoster(sm.posterUrl),
        backdropUrl: null,
        rtUrl: sm.rtUrl,
        criticsScore: sm.criticsScore,
        criticsCertified: sm.criticsCertified,
        audienceScore: sm.audienceScore,
        audienceCertified: sm.audienceCertified,
        popularity: sm.popularity,
        sources: ['streaming'],
        availability: {
          inTheaters: false,
          theaterNames: [],
          freeStreaming,
          paidStreaming,
        },
        trailerPublicId: sm.trailerPublicId ?? null,
      });
    }
  }

  // 3. Live In Theaters near user's ZIP
  if (theatersRes.status === 'fulfilled' && theatersRes.value) {
    for (const tm of theatersRes.value.movies) {
      const rtId = rtPathFromUrl(tm.rt.url);
      const id = rtId || `theater:${tm.id}`;
      const theaterNames = [...new Set(tm.showings.map((s) => s.theaterName))];
      const scoreBoost = tm.rt.criticsScore ?? tm.rt.audienceScore ?? 65;

      upsert({
        id,
        title: tm.cleanTitle || tm.title,
        releaseYear: tm.releaseYear,
        rating: tm.rating,
        runtimeMinutes: tm.runtimeMinutes,
        genres: tm.genres,
        director: null,
        cast: [],
        synopsis: null,
        consensus: tm.rt.consensus,
        posterUrl: upgradePoster(tm.posterUrl),
        backdropUrl: null,
        rtUrl: tm.rt.url,
        criticsScore: tm.rt.criticsScore,
        criticsCertified: tm.rt.criticsCertified,
        audienceScore: tm.rt.audienceScore,
        audienceCertified: tm.rt.audienceCertified,
        popularity: Math.min(98, 55 + Math.min(25, tm.showings.length * 4) + Math.round(scoreBoost * 0.18)),
        sources: ['theaters'],
        availability: {
          inTheaters: true,
          theaterNames,
          freeStreaming: [],
          paidStreaming: [],
        },
      });
    }
  }

  // 4. Optional TMDB supplements
  if (tmdbRes.status === 'fulfilled' && tmdbRes.value.length > 0) {
    for (const m of tmdbRes.value) {
      upsert(m);
    }
  }

  return [...byId.values()];
}
