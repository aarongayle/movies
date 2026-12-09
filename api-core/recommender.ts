import { decodeInt8Embedding, dotProduct, extractThemeTokens } from './embeddings.js';
import type { SwipeDecision, SwipeMovie, TasteSummary } from './types.js';

export interface UserSwipeRecord {
  movieId: string;
  decision: SwipeDecision;
  updatedAt: string;
}

interface WeightBucket {
  sum: number;
  count: number;
}

interface LearnedWeights {
  genres: Map<string, WeightBucket>;
  directors: Map<string, WeightBucket>;
  cast: Map<string, WeightBucket>;
  studios: Map<string, WeightBucket>;
  eras: Map<string, WeightBucket>;
  runtimeBuckets: Map<string, WeightBucket>;
  scaleBuckets: Map<string, WeightBucket>;
  ratingBuckets: Map<string, WeightBucket>;
  languageBuckets: Map<string, WeightBucket>;
  themes: Map<string, WeightBucket>;
  vibeVec: Float32Array | null;
  vibeCount: number;
  positiveAnchors: Array<{ id: string; title: string; vec: Float32Array }>;
  criticsLikedSum: number;
  criticsLikedCount: number;
  audienceLikedSum: number;
  audienceLikedCount: number;
  gapLikedSum: number; // criticsScore - audienceScore on liked/loved movies
  gapLikedCount: number;
  likeCount: number;
  dislikeCount: number;
  watchedCount: number;
  totalSwipes: number;
}

const ERA_LABELS: Record<string, string> = {
  classic: 'Pre-1980 Classics',
  '1980s': '1980s',
  '1990s': '1990s',
  '2000s': '2000s',
  '2010s': '2010s',
  recent: '2020s & New Releases',
};

function getEraBucket(year: number | null): string | null {
  if (!year) return null;
  if (year < 1980) return 'classic';
  if (year < 1990) return '1980s';
  if (year < 2000) return '1990s';
  if (year < 2010) return '2000s';
  if (year < 2020) return '2010s';
  return 'recent';
}

function getRuntimeBucket(mins: number | null): string | null {
  if (!mins) return null;
  if (mins < 105) return 'tight';
  if (mins <= 135) return 'standard';
  return 'epic';
}

function getScaleBucket(movie: SwipeMovie): string | null {
  if (movie.boxOfficeUsd !== null && movie.boxOfficeUsd !== undefined) {
    if (movie.boxOfficeUsd >= 100_000_000) return 'blockbuster';
    if (movie.boxOfficeUsd >= 15_000_000) return 'mid';
    return 'indie';
  }
  if (movie.theatricalRelease === 'limited') return 'indie';
  if (movie.theatricalRelease === 'wide') return 'mid';
  return null;
}

function getRatingBucket(rating: string | null): string | null {
  if (!rating) return null;
  const r = rating.toUpperCase().trim();
  if (r === 'G' || r === 'PG') return 'family';
  if (r === 'PG-13') return 'pg13';
  if (r === 'R' || r === 'NC-17') return 'mature';
  return null;
}

function getLanguageBucket(lang?: string | null): string | null {
  if (!lang) return null;
  return /english/i.test(lang) ? 'english' : 'international';
}

function normalizeStudio(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!cleaned) return null;
  if (/a24/i.test(cleaned)) return 'A24';
  if (/neon/i.test(cleaned)) return 'Neon';
  if (/pixar/i.test(cleaned)) return 'Pixar';
  if (/searchlight/i.test(cleaned)) return 'Searchlight';
  if (/focus features/i.test(cleaned)) return 'Focus Features';
  if (/sony pictures classics/i.test(cleaned)) return 'Sony Pictures Classics';
  if (/warner bros/i.test(cleaned)) return 'Warner Bros.';
  if (/universal/i.test(cleaned)) return 'Universal';
  if (/paramount/i.test(cleaned)) return 'Paramount';
  if (/disney|buena vista|walt disney/i.test(cleaned)) return 'Disney';
  if (/20th century|fox/i.test(cleaned)) return '20th Century';
  if (/columbia|sony pictures|tri-?star/i.test(cleaned)) return 'Sony / Columbia';
  if (/lionsgate/i.test(cleaned)) return 'Lionsgate';
  if (/miramax/i.test(cleaned)) return 'Miramax';
  if (/dreamworks/i.test(cleaned)) return 'DreamWorks';
  if (/mgm|metro-goldwyn|united artists/i.test(cleaned)) return 'MGM';
  if (/netflix/i.test(cleaned)) return 'Netflix';
  if (/apple/i.test(cleaned)) return 'Apple';
  if (/amazon/i.test(cleaned)) return 'Amazon';
  if (/blaster|blumhouse/i.test(cleaned)) return 'Blumhouse';
  return cleaned.length <= 28 ? cleaned : null;
}

function normalizeGenre(g: string): string {
  const cleaned = g.trim();
  if (/^sci[\s-]?fi/i.test(cleaned) || /science fiction/i.test(cleaned)) return 'Sci-Fi';
  if (/mystery|thriller|suspense/i.test(cleaned)) return 'Thriller';
  if (/kids|family/i.test(cleaned)) return 'Family';
  if (/musical|music/i.test(cleaned)) return 'Music';
  if (/bio/i.test(cleaned)) return 'Biography';
  return cleaned;
}

function addWeight(map: Map<string, WeightBucket>, key: string, delta: number): void {
  const prev = map.get(key) ?? { sum: 0, count: 0 };
  prev.sum += delta;
  prev.count += 1;
  map.set(key, prev);
}

/** Smoothed Bayesian affinity in [-1, +1]. Prior pulls tiny sample counts toward 0. */
function smoothedScore(entry: WeightBucket | undefined, prior = 2.0): number {
  if (!entry) return 0;
  return entry.sum / (entry.count + prior);
}

function stripServerFields(movie: SwipeMovie): SwipeMovie {
  if (movie.embedding === undefined) return movie;
  const { embedding: _emb, ...clean } = movie;
  return clean;
}

export function trainTasteModel(
  swipes: UserSwipeRecord[],
  movieLookup: Map<string, SwipeMovie>
): LearnedWeights {
  const model: LearnedWeights = {
    genres: new Map(),
    directors: new Map(),
    cast: new Map(),
    studios: new Map(),
    eras: new Map(),
    runtimeBuckets: new Map(),
    scaleBuckets: new Map(),
    ratingBuckets: new Map(),
    languageBuckets: new Map(),
    themes: new Map(),
    vibeVec: null,
    vibeCount: 0,
    positiveAnchors: [],
    criticsLikedSum: 0,
    criticsLikedCount: 0,
    audienceLikedSum: 0,
    audienceLikedCount: 0,
    gapLikedSum: 0,
    gapLikedCount: 0,
    likeCount: 0,
    dislikeCount: 0,
    watchedCount: 0,
    totalSwipes: 0,
  };

  let accumVec: Float32Array | null = null;

  for (const s of swipes) {
    // 'skip' = neutral no-judgment skip: exclude from deck without influencing taste at all
    if (s.decision === 'skip') continue;

    model.totalSwipes++;
    if (s.decision === 'like') model.likeCount++;
    else if (s.decision === 'dislike') model.dislikeCount++;
    else if (s.decision === 'loved' || s.decision === 'watched') model.watchedCount++;

    const movie = movieLookup.get(s.movieId);
    if (!movie) continue;

    // 'like' (want to watch) and 'loved' (seen & loved!) strongly teach positive taste (+1.0),
    // 'dislike' strongly penalizes (-0.9), and 'watched' (seen & meh) gently downweights (-0.3).
    const signal =
      s.decision === 'like' || s.decision === 'loved'
        ? 1.0
        : s.decision === 'dislike'
          ? -0.9
          : -0.3;

    const seenGenres = new Set<string>();
    for (const rawGenre of movie.genres ?? []) {
      const g = normalizeGenre(rawGenre);
      if (g && !seenGenres.has(g)) {
        seenGenres.add(g);
        addWeight(model.genres, g, signal);
      }
    }

    if (movie.director) {
      addWeight(model.directors, movie.director, signal * 1.3);
    }

    for (const actor of (movie.cast ?? []).slice(0, 4)) {
      addWeight(model.cast, actor, signal * 0.8);
    }

    const studio = normalizeStudio(movie.distributor);
    if (studio) {
      addWeight(model.studios, studio, signal * 1.0);
    }

    const era = getEraBucket(movie.releaseYear);
    if (era) addWeight(model.eras, era, signal);

    const rb = getRuntimeBucket(movie.runtimeMinutes);
    if (rb) addWeight(model.runtimeBuckets, rb, signal);

    const sb = getScaleBucket(movie);
    if (sb) addWeight(model.scaleBuckets, sb, signal);

    const mb = getRatingBucket(movie.rating);
    if (mb) addWeight(model.ratingBuckets, mb, signal);

    const lb = getLanguageBucket(movie.language);
    if (lb) addWeight(model.languageBuckets, lb, signal);

    // Lexical plot/theme tokens (covers streaming/theater movies even before neural vectors)
    for (const tok of extractThemeTokens(movie)) {
      addWeight(model.themes, tok, signal);
    }

    // 384-dim Neural Vibe Vector accumulation
    if (movie.embedding) {
      const vec = decodeInt8Embedding(movie.embedding);
      if (vec) {
        if (!accumVec) accumVec = new Float32Array(vec.length);
        const vecWeight = s.decision === 'dislike' ? -0.75 : s.decision === 'watched' ? -0.25 : 1.0;
        for (let i = 0; i < vec.length; i++) {
          accumVec[i] += vec[i] * vecWeight;
        }
        model.vibeCount++;
        if (s.decision === 'like' || s.decision === 'loved') {
          model.positiveAnchors.push({ id: movie.id, title: movie.title, vec });
        }
      }
    }

    if (s.decision === 'like' || s.decision === 'loved') {
      if (movie.criticsScore !== null) {
        model.criticsLikedSum += movie.criticsScore;
        model.criticsLikedCount++;
      }
      if (movie.audienceScore !== null) {
        model.audienceLikedSum += movie.audienceScore;
        model.audienceLikedCount++;
      }
      if (movie.criticsScore !== null && movie.audienceScore !== null) {
        model.gapLikedSum += movie.criticsScore - movie.audienceScore;
        model.gapLikedCount++;
      }
    }
  }

  if (accumVec && model.vibeCount >= 2) {
    let normSq = 0;
    for (let i = 0; i < accumVec.length; i++) normSq += accumVec[i] * accumVec[i];
    const norm = Math.sqrt(normSq);
    if (norm > 1e-6) {
      for (let i = 0; i < accumVec.length; i++) accumVec[i] /= norm;
      model.vibeVec = accumVec;
    }
  }

  return model;
}

export function buildTasteSummary(model: LearnedWeights): TasteSummary {
  const genreEntries = [...model.genres.entries()].map(([name, val]) => ({
    name,
    score: smoothedScore(val, 1.5),
    count: val.count,
  }));

  const topGenres = genreEntries
    .filter((g) => g.score > 0.12)
    .sort((a, b) => b.score - a.score || b.count - a.count)
    .slice(0, 5)
    .map((g) => ({ name: g.name, score: Math.round(g.score * 100) }));

  const avoidGenres = genreEntries
    .filter((g) => g.score < -0.15)
    .sort((a, b) => a.score - b.score)
    .slice(0, 3)
    .map((g) => ({ name: g.name, score: Math.round(g.score * 100) }));

  const topDirectors = [...model.directors.entries()]
    .map(([name, val]) => ({ name, score: smoothedScore(val, 1.0), count: val.count }))
    .filter((d) => d.score > 0.25)
    .sort((a, b) => b.score - a.score || b.count - a.count)
    .slice(0, 4)
    .map((d) => ({ name: d.name, score: Math.round(d.score * 100) }));

  const topStudios = [...model.studios.entries()]
    .map(([name, val]) => ({ name, score: smoothedScore(val, 1.4), count: val.count }))
    .filter((s) => s.score > 0.2 && s.count >= 2)
    .sort((a, b) => b.score - a.score || b.count - a.count)
    .slice(0, 4)
    .map((s) => ({ name: s.name, score: Math.round(s.score * 100) }));

  const bestEra = [...model.eras.entries()]
    .map(([era, val]) => ({ era, score: smoothedScore(val, 1.8) }))
    .filter((e) => e.score > 0.12)
    .sort((a, b) => b.score - a.score)[0];

  let criticsAffinity: 'critics' | 'crowd' | 'balanced' = 'balanced';
  if (model.criticsLikedCount >= 3 && model.audienceLikedCount >= 3) {
    const avgCritics = model.criticsLikedSum / model.criticsLikedCount;
    const avgAudience = model.audienceLikedSum / model.audienceLikedCount;
    if (avgCritics - avgAudience >= 6) criticsAffinity = 'critics';
    else if (avgAudience - avgCritics >= 6) criticsAffinity = 'crowd';
  }

  return {
    totalSwipes: model.totalSwipes,
    likeCount: model.likeCount,
    dislikeCount: model.dislikeCount,
    watchedCount: model.watchedCount,
    topGenres,
    avoidGenres,
    topDirectors,
    topStudios,
    preferredEra: bestEra ? ERA_LABELS[bestEra.era] ?? bestEra.era : null,
    criticsAffinity,
    vibeEnabled: Boolean(model.vibeVec),
    ready: model.totalSwipes >= 4,
  };
}

function deterministicJitter(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

export function rankDeckForUser(opts: {
  candidates: SwipeMovie[];
  userSwipes: UserSwipeRecord[];
  allMoviesLookup: Map<string, SwipeMovie>;
  partnerLikedIds: Set<string>;
  partnerLikeCounts?: Map<string, number>;
  profileId: string;
  limit?: number;
}): { deck: SwipeMovie[]; taste: TasteSummary } {
  const { candidates, userSwipes, allMoviesLookup, partnerLikedIds, profileId, limit = 40 } = opts;

  const partnerCounts =
    opts.partnerLikeCounts ??
    new Map<string, number>([...partnerLikedIds].map((id) => [id, 1]));

  const model = trainTasteModel(userSwipes, allMoviesLookup);
  const taste = buildTasteSummary(model);
  const swipedIds = new Set(userSwipes.map((s) => s.movieId));
  const unswiped = candidates.filter((m) => !swipedIds.has(m.id));

  // Cold start (< 4 swipes): prioritize partner picks (stealth!), In Theaters, Recent Streaming, and Iconic Classics
  if (model.totalSwipes < 4) {
    const partnerPicks = unswiped
      .filter((m) => (partnerCounts.get(m.id) ?? 0) > 0)
      .sort(
        (a, b) =>
          (partnerCounts.get(b.id) ?? 0) - (partnerCounts.get(a.id) ?? 0) ||
          b.popularity - a.popularity
      );
    const theaters = unswiped
      .filter((m) => m.availability.inTheaters)
      .sort((a, b) => b.popularity - a.popularity);
    const streaming = unswiped
      .filter((m) => !m.availability.inTheaters && m.sources.includes('streaming') && !m.sources.includes('classic'))
      .sort((a, b) => b.popularity - a.popularity);
    const classics = unswiped
      .filter((m) => m.sources.includes('classic') && !m.availability.inTheaters)
      .sort((a, b) => {
        const jA = deterministicJitter(`${profileId}:${a.id}`) * 14;
        const jB = deterministicJitter(`${profileId}:${b.id}`) * 14;
        return b.popularity + jB - (a.popularity + jA);
      });

    const picked: SwipeMovie[] = [];
    const pickedIds = new Set<string>();
    const recentGenres: string[] = [];

    const takeFrom = (pool: SwipeMovie[], reasonFor: (m: SwipeMovie) => string): boolean => {
      const idx = pool.findIndex((m) => {
        if (pickedIds.has(m.id)) return false;
        const primary = m.genres[0] ? normalizeGenre(m.genres[0]) : '';
        return !primary || !recentGenres.slice(-2).includes(primary);
      });
      const fallbackIdx = idx >= 0 ? idx : pool.findIndex((m) => !pickedIds.has(m.id));
      if (fallbackIdx < 0) return false;
      const m = pool[fallbackIdx];
      pickedIds.add(m.id);
      if (m.genres[0]) recentGenres.push(normalizeGenre(m.genres[0]));
      picked.push(
        stripServerFields({
          ...m,
          matchScore: undefined,
          matchReason: reasonFor(m),
        })
      );
      return true;
    };

    const neutralReason = (m: SwipeMovie) =>
      m.availability.inTheaters
        ? 'Playing in theaters now'
        : m.sources.includes('classic')
          ? 'All-time great'
          : 'Trending on streaming';

    const maxRounds = Math.ceil(limit / 4) + 3;
    for (let i = 0; i < maxRounds && picked.length < limit; i++) {
      if (!takeFrom(theaters, () => 'Playing in theaters now')) {
        takeFrom(streaming, () => 'New on streaming');
      }
      // Stealth partner pick slot (never reveals it's a partner pick!)
      if (!takeFrom(partnerPicks, neutralReason)) {
        takeFrom(streaming, () => 'Trending on streaming');
      }
      takeFrom(streaming, () => 'Popular recent release');
      takeFrom(classics, () => 'All-time great');
    }

    for (const m of unswiped) {
      if (picked.length >= limit) break;
      if (pickedIds.has(m.id)) continue;
      pickedIds.add(m.id);
      picked.push(stripServerFields({ ...m, matchReason: neutralReason(m) }));
    }

    return { deck: picked.slice(0, limit), taste };
  }

  // Warm personalized scoring (12+ structured features + 384-dim neural vibe vectors!)
  const avgCriticsPref =
    model.criticsLikedCount > 0 ? model.criticsLikedSum / model.criticsLikedCount : 80;
  const avgAudiencePref =
    model.audienceLikedCount > 0 ? model.audienceLikedSum / model.audienceLikedCount : 82;
  const avgGapPref =
    model.gapLikedCount >= 3 ? model.gapLikedSum / model.gapLikedCount : 0;

  const currentYear = new Date().getUTCFullYear();

  const scored = unswiped.map((movie) => {
    const reasons: Array<{ weight: number; text: string }> = [];
    const isModernRelease =
      movie.availability.inTheaters ||
      (movie.sources.includes('streaming') && !movie.sources.includes('classic')) ||
      (movie.releaseYear !== null && movie.releaseYear >= currentYear - 2);

    // 1. Genre affinity
    const normGenres = [...new Set((movie.genres ?? []).map(normalizeGenre).filter(Boolean))];
    let genreAffinity = 0;
    let bestGenre: { name: string; score: number } | null = null;
    if (normGenres.length > 0) {
      let total = 0;
      for (const g of normGenres) {
        const gs = smoothedScore(model.genres.get(g), 1.6);
        total += gs;
        if (!bestGenre || gs > bestGenre.score) bestGenre = { name: g, score: gs };
      }
      genreAffinity = total / normGenres.length;
      if (bestGenre && bestGenre.score > 0.2) {
        reasons.push({ weight: bestGenre.score * 1.9, text: bestGenre.name });
      }
    }

    // 2. Director affinity
    let directorAffinity = 0;
    if (movie.director) {
      directorAffinity = smoothedScore(model.directors.get(movie.director), 1.0);
      if (directorAffinity > 0.28) {
        reasons.push({ weight: directorAffinity * 2.8, text: `Dir. ${movie.director}` });
      }
    }

    // 3. Cast overlap
    let castAffinity = 0;
    let bestActor: { name: string; score: number } | null = null;
    for (const actor of (movie.cast ?? []).slice(0, 4)) {
      const as = smoothedScore(model.cast.get(actor), 1.4);
      castAffinity += as;
      if (!bestActor || as > bestActor.score) bestActor = { name: actor, score: as };
    }
    if ((movie.cast ?? []).length > 0) castAffinity /= Math.min(4, movie.cast.length);
    if (bestActor && bestActor.score > 0.25) {
      reasons.push({ weight: bestActor.score * 1.8, text: bestActor.name });
    }

    // 4. Studio / Distributor affinity (A24, Pixar, Neon, Searchlight, etc.)
    let studioAffinity = 0;
    const studio = normalizeStudio(movie.distributor);
    if (studio) {
      studioAffinity = smoothedScore(model.studios.get(studio), 1.6);
      if (studioAffinity > 0.26) {
        reasons.push({ weight: studioAffinity * 2.0, text: studio });
      }
    }

    // 5. Era affinity (classics only — never penalizes new 2024–2026 releases!)
    const era = getEraBucket(movie.releaseYear);
    const rawEraAffinity = era ? smoothedScore(model.eras.get(era), 2.0) : 0;
    const eraAffinity = isModernRelease ? Math.max(0.05, rawEraAffinity) : rawEraAffinity;

    // 6. Runtime, Scale (blockbuster vs indie), MPAA Rating & Language affinities
    const rb = getRuntimeBucket(movie.runtimeMinutes);
    const runtimeAffinity = rb ? smoothedScore(model.runtimeBuckets.get(rb), 2.5) : 0;

    const sb = getScaleBucket(movie);
    const scaleAffinity = sb ? smoothedScore(model.scaleBuckets.get(sb), 2.2) : 0;

    const mb = getRatingBucket(movie.rating);
    const ratingAffinity = mb ? smoothedScore(model.ratingBuckets.get(mb), 2.5) : 0;

    const lb = getLanguageBucket(movie.language);
    const langAffinity = lb ? smoothedScore(model.languageBuckets.get(lb), 2.2) : 0;

    // 7. Lexical theme overlap (synopsis/consensus/genres/studio tokens)
    const tokens = extractThemeTokens(movie);
    let lexicalAffinity = 0;
    if (tokens.length > 0) {
      let tokSum = 0;
      let tokHits = 0;
      for (const tok of tokens) {
        const entry = model.themes.get(tok);
        if (entry && entry.count >= 2) {
          tokSum += smoothedScore(entry, 3.0);
          tokHits++;
        }
      }
      if (tokHits > 0) lexicalAffinity = tokSum / Math.sqrt(tokHits + 2);
    }

    // 8. 384-Dim Neural Semantic Vibe Similarity!
    let vibeSignal = 0;
    let hasVibe = false;
    let similarAnchorTitle: string | null = null;
    if (model.vibeVec && movie.embedding) {
      const vec = decodeInt8Embedding(movie.embedding);
      if (vec) {
        hasVibe = true;
        // Center cosine similarity around neutral baseline (~0.45 for BGE-small movie descriptions)
        const rawSim = dotProduct(model.vibeVec, vec);
        vibeSignal = Math.max(-1, Math.min(1, (rawSim - 0.35) * 2.4));

        // Find the closest specific movie the user loved/watched for "Similar vibe to X"
        let bestAnchor: { title: string; sim: number } | null = null;
        for (const anchor of model.positiveAnchors) {
          const sim = dotProduct(anchor.vec, vec);
          if (!bestAnchor || sim > bestAnchor.sim) {
            bestAnchor = { title: anchor.title, sim };
          }
        }
        if (bestAnchor && bestAnchor.sim >= 0.64) {
          similarAnchorTitle = bestAnchor.title;
        }
      }
    }

    // 9. Quality & Critics-vs-Audience Gap Alignment
    const criticsN = movie.criticsScore !== null ? (movie.criticsScore - 60) / 40 : 0.2;
    const audienceN = movie.audienceScore !== null ? (movie.audienceScore - 60) / 40 : 0.2;
    const qualityAlign =
      taste.criticsAffinity === 'critics'
        ? 0.7 * criticsN + 0.3 * audienceN
        : taste.criticsAffinity === 'crowd'
          ? 0.3 * criticsN + 0.7 * audienceN
          : 0.5 * criticsN + 0.5 * audienceN;

    const scoreCloseness =
      movie.criticsScore !== null && movie.audienceScore !== null
        ? 1 - (Math.abs(movie.criticsScore - avgCriticsPref) + Math.abs(movie.audienceScore - avgAudiencePref)) / 140
        : 0.5;

    const gapAlignment =
      movie.criticsScore !== null && movie.audienceScore !== null && model.gapLikedCount >= 3
        ? 1 - Math.min(1, Math.abs(movie.criticsScore - movie.audienceScore - avgGapPref) / 35)
        : 0.5;

    const popNorm = Math.min(1, Math.max(0, movie.popularity / 100));

    // Combine structured taste features
    const structuredTaste = isModernRelease
      ? genreAffinity * 0.48 +
        directorAffinity * 0.14 +
        castAffinity * 0.08 +
        studioAffinity * 0.1 +
        scaleAffinity * 0.06 +
        runtimeAffinity * 0.04 +
        ratingAffinity * 0.03 +
        langAffinity * 0.03 +
        lexicalAffinity * 0.04
      : genreAffinity * 0.32 +
        directorAffinity * 0.2 +
        castAffinity * 0.11 +
        studioAffinity * 0.09 +
        eraAffinity * 0.08 +
        scaleAffinity * 0.05 +
        runtimeAffinity * 0.04 +
        ratingAffinity * 0.03 +
        langAffinity * 0.03 +
        lexicalAffinity * 0.05;

    // Blend Neural Vibe Vector (44%) with Structured Features (56%) when available!
    const totalTaste = hasVibe
      ? vibeSignal * 0.44 + structuredTaste * 0.56
      : structuredTaste;

    const combined =
      totalTaste * 0.65 +
      qualityAlign * 0.15 +
      scoreCloseness * 0.05 +
      gapAlignment * 0.04 +
      popNorm * 0.11;

    const matchScore = Math.max(52, Math.min(99, Math.round(70 + combined * 30)));

    // Build crisp, trustworthy match reason (never leaks partner status!)
    reasons.sort((a, b) => b.weight - a.weight);
    let matchReason: string;
    if (similarAnchorTitle && vibeSignal > 0.22) {
      matchReason =
        reasons.length >= 1
          ? `Similar vibe to ${similarAnchorTitle} · ${reasons[0].text}`
          : `Similar vibe to ${similarAnchorTitle}`;
    } else if (reasons.length >= 2) {
      matchReason = `Matches ${reasons[0].text} & ${reasons[1].text}`;
    } else if (reasons.length === 1) {
      const prefix = movie.availability.inTheaters
        ? 'In theaters'
        : isModernRelease
          ? 'New on streaming'
          : 'All-time pick';
      matchReason = `${prefix} · Fits your ${reasons[0].text} taste`;
    } else if (movie.availability.inTheaters) {
      matchReason = 'Playing in theaters near you';
    } else if (isModernRelease) {
      matchReason = 'Trending recent release';
    } else {
      matchReason = `All-time classic (${movie.releaseYear ?? ''})`.trim();
    }

    const jitter = deterministicJitter(`${profileId}:${movie.id}:${model.totalSwipes}`) * 0.035;
    const partnerCount = partnerCounts.get(movie.id) ?? 0;

    return {
      movie: stripServerFields({ ...movie, matchScore, matchReason }),
      rankScore: combined + jitter,
      tasteScore: totalTaste,
      partnerCount,
      inTheaters: movie.availability.inTheaters,
      isModern: isModernRelease,
    };
  });

  // 1. Dedicated Partner-First Pool (stealth!): unswiped movies a partner wants to watch
  //    that don't clash sharply with your taste, ranked by partner consensus + your taste!
  const partnerPool = scored
    .filter((x) => x.partnerCount > 0 && x.tasteScore > -0.32)
    .sort((a, b) => b.partnerCount * 0.45 + b.rankScore - (a.partnerCount * 0.45 + a.rankScore));

  // 2. Separate New & Classic pools so classics never drown out fresh theater/streaming releases
  const theatersRanked = scored.filter((x) => x.inTheaters).sort((a, b) => b.rankScore - a.rankScore);
  const recentStreamingRanked = scored
    .filter((x) => !x.inTheaters && x.isModern)
    .sort((a, b) => b.rankScore - a.rankScore);
  const classicsRanked = scored
    .filter((x) => !x.inTheaters && !x.isModern)
    .sort((a, b) => b.rankScore - a.rankScore);

  const avoidedGenreSet = new Set(taste.avoidGenres.map((g) => g.name));
  const explorePool = recentStreamingRanked
    .slice(Math.min(recentStreamingRanked.length, 24))
    .filter(
      (x) =>
        ((x.movie.criticsScore ?? 0) >= 75 || (x.movie.audienceScore ?? 0) >= 78 || x.movie.popularity >= 55) &&
        !(x.movie.genres ?? []).some((g) => avoidedGenreSet.has(normalizeGenre(g)))
    )
    .sort(
      (a, b) =>
        deterministicJitter(`exp:${profileId}:${b.movie.id}:${model.totalSwipes}`) -
        deterministicJitter(`exp:${profileId}:${a.movie.id}:${model.totalSwipes}`)
    );

  // Interleave with Partner Priority + Recency Priority + Deep-Cut Taste Classics!
  const deck: SwipeMovie[] = [];
  const used = new Set<string>();
  let pIdx = 0;
  let tIdx = 0;
  let rIdx = 0;
  let cIdx = 0;
  let eIdx = 0;

  const pullNext = (
    pool: typeof scored,
    idxRef: () => number,
    inc: () => void,
    overrideReason?: string
  ): boolean => {
    while (idxRef() < pool.length) {
      const item = pool[idxRef()];
      inc();
      if (used.has(item.movie.id)) continue;
      used.add(item.movie.id);
      deck.push(overrideReason ? { ...item.movie, matchReason: overrideReason } : item.movie);
      return true;
    }
    return false;
  };

  // As the user swipes more and we learn their taste deeply, gradually dig further into the 385-film all-time vault
  // while always keeping partner picks and fresh theater/streaming releases up front.
  const pattern: Array<'partner' | 'theater' | 'recent' | 'classic' | 'explore'> =
    model.totalSwipes >= 80
      ? ['theater', 'partner', 'classic', 'recent', 'classic', 'partner', 'classic', 'classic']
      : model.totalSwipes >= 30
        ? ['theater', 'partner', 'recent', 'classic', 'classic', 'partner', 'explore', 'classic']
        : ['theater', 'partner', 'recent', 'classic', 'theater', 'partner', 'recent', 'classic'];

  let step = 0;
  let safety = 0;
  while (deck.length < limit && safety < limit * 5) {
    safety++;
    const slot = pattern[step % pattern.length];
    step++;

    let added = false;
    if (slot === 'partner') {
      added =
        pullNext(partnerPool, () => pIdx, () => { pIdx++; }) ||
        pullNext(recentStreamingRanked, () => rIdx, () => { rIdx++; }) ||
        pullNext(theatersRanked, () => tIdx, () => { tIdx++; });
    } else if (slot === 'theater') {
      added =
        pullNext(theatersRanked, () => tIdx, () => { tIdx++; }) ||
        pullNext(recentStreamingRanked, () => rIdx, () => { rIdx++; });
    } else if (slot === 'recent') {
      added =
        pullNext(recentStreamingRanked, () => rIdx, () => { rIdx++; }) ||
        pullNext(theatersRanked, () => tIdx, () => { tIdx++; });
    } else if (slot === 'explore') {
      added =
        pullNext(explorePool, () => eIdx, () => { eIdx++; }, 'Fresh discovery on streaming') ||
        pullNext(recentStreamingRanked, () => rIdx, () => { rIdx++; });
    } else {
      added = pullNext(classicsRanked, () => cIdx, () => { cIdx++; });
    }

    if (!added) {
      const any =
        pullNext(partnerPool, () => pIdx, () => { pIdx++; }) ||
        pullNext(recentStreamingRanked, () => rIdx, () => { rIdx++; }) ||
        pullNext(theatersRanked, () => tIdx, () => { tIdx++; }) ||
        pullNext(classicsRanked, () => cIdx, () => { cIdx++; });
      if (!any) break;
    }
  }

  return { deck, taste };
}
