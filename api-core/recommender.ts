import type { SwipeDecision, SwipeMovie, TasteSummary } from './types.js';

export interface UserSwipeRecord {
  movieId: string;
  decision: SwipeDecision;
  updatedAt: string;
}

interface LearnedWeights {
  genres: Map<string, { sum: number; count: number }>;
  directors: Map<string, { sum: number; count: number }>;
  cast: Map<string, { sum: number; count: number }>;
  eras: Map<string, { sum: number; count: number }>;
  runtimeBuckets: Map<string, { sum: number; count: number }>;
  criticsLikedSum: number;
  criticsLikedCount: number;
  audienceLikedSum: number;
  audienceLikedCount: number;
  popularityLikedSum: number;
  popularityLikedCount: number;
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

function normalizeGenre(g: string): string {
  const cleaned = g.trim();
  if (/^sci[\s-]?fi/i.test(cleaned) || /science fiction/i.test(cleaned)) return 'Sci-Fi';
  if (/mystery|thriller|suspense/i.test(cleaned)) return 'Thriller';
  if (/kids|family/i.test(cleaned)) return 'Family';
  if (/musical|music/i.test(cleaned)) return 'Music';
  if (/bio/i.test(cleaned)) return 'Biography';
  return cleaned;
}

function addWeight(map: Map<string, { sum: number; count: number }>, key: string, delta: number): void {
  const prev = map.get(key) ?? { sum: 0, count: 0 };
  prev.sum += delta;
  prev.count += 1;
  map.set(key, prev);
}

/** Smoothed Bayesian affinity in [-1, +1]. Prior pulls tiny sample counts toward 0. */
function smoothedScore(entry: { sum: number; count: number } | undefined, prior = 2.0): number {
  if (!entry) return 0;
  return entry.sum / (entry.count + prior);
}

export function trainTasteModel(
  swipes: UserSwipeRecord[],
  movieLookup: Map<string, SwipeMovie>
): LearnedWeights {
  const model: LearnedWeights = {
    genres: new Map(),
    directors: new Map(),
    cast: new Map(),
    eras: new Map(),
    runtimeBuckets: new Map(),
    criticsLikedSum: 0,
    criticsLikedCount: 0,
    audienceLikedSum: 0,
    audienceLikedCount: 0,
    popularityLikedSum: 0,
    popularityLikedCount: 0,
    likeCount: 0,
    dislikeCount: 0,
    watchedCount: 0,
    totalSwipes: swipes.length,
  };

  for (const s of swipes) {
    if (s.decision === 'like') model.likeCount++;
    else if (s.decision === 'dislike') model.dislikeCount++;
    else if (s.decision === 'loved' || s.decision === 'watched') model.watchedCount++;

    const movie = movieLookup.get(s.movieId);
    if (!movie) continue;

    // 'like' (want to watch) and 'loved' (seen & loved!) both strongly teach positive taste (+1.0),
    // 'dislike' strongly penalizes (-0.9), and 'watched' (seen & meh) gently downweights (-0.3).
    const signal =
      s.decision === 'like' || s.decision === 'loved'
        ? 1.0
        : s.decision === 'dislike'
          ? -0.9
          : -0.3;

    const seenGenres = new Set<string>();
    for (const rawGenre of movie.genres) {
      const g = normalizeGenre(rawGenre);
      if (g && !seenGenres.has(g)) {
        seenGenres.add(g);
        addWeight(model.genres, g, signal);
      }
    }

    if (movie.director) {
      addWeight(model.directors, movie.director, signal * 1.25);
    }

    for (const actor of movie.cast.slice(0, 4)) {
      addWeight(model.cast, actor, signal * 0.8);
    }

    const era = getEraBucket(movie.releaseYear);
    if (era) addWeight(model.eras, era, signal);

    const rb = getRuntimeBucket(movie.runtimeMinutes);
    if (rb) addWeight(model.runtimeBuckets, rb, signal);

    if (s.decision === 'like' || s.decision === 'loved') {
      if (movie.criticsScore !== null) {
        model.criticsLikedSum += movie.criticsScore;
        model.criticsLikedCount++;
      }
      if (movie.audienceScore !== null) {
        model.audienceLikedSum += movie.audienceScore;
        model.audienceLikedCount++;
      }
      model.popularityLikedSum += movie.popularity;
      model.popularityLikedCount++;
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
    preferredEra: bestEra ? ERA_LABELS[bestEra.era] ?? bestEra.era : null,
    criticsAffinity,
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
  profileId: string;
  limit?: number;
}): { deck: SwipeMovie[]; taste: TasteSummary } {
  const { candidates, userSwipes, allMoviesLookup, partnerLikedIds, profileId, limit = 40 } = opts;

  const model = trainTasteModel(userSwipes, allMoviesLookup);
  const taste = buildTasteSummary(model);
  const swipedIds = new Set(userSwipes.map((s) => s.movieId));
  const unswiped = candidates.filter((m) => !swipedIds.has(m.id));

  // Cold start (< 4 swipes): curate a diverse, high-appeal calibration deck mixing
  // In Theaters, Streaming, and All-Time Greats across genres so the model learns fast.
  if (model.totalSwipes < 4) {
    const theaters = unswiped.filter((m) => m.availability.inTheaters).sort((a, b) => b.popularity - a.popularity);
    const streaming = unswiped
      .filter((m) => !m.availability.inTheaters && m.sources.includes('streaming'))
      .sort((a, b) => b.popularity - a.popularity);
    const classics = unswiped
      .filter((m) => m.sources.includes('classic') && !m.availability.inTheaters)
      .sort((a, b) => {
        const jA = deterministicJitter(`${profileId}:${a.id}`) * 14;
        const jB = deterministicJitter(`${profileId}:${b.id}`) * 14;
        return b.popularity + jB - (a.popularity + jA);
      });

    // Interleave: classic -> theater -> streaming -> classic (diverse genres)
    const picked: SwipeMovie[] = [];
    const pickedIds = new Set<string>();
    const recentGenres: string[] = [];

    const takeFrom = (pool: SwipeMovie[], reason: string) => {
      const idx = pool.findIndex((m) => {
        if (pickedIds.has(m.id)) return false;
        const primary = m.genres[0] ? normalizeGenre(m.genres[0]) : '';
        return !primary || !recentGenres.slice(-2).includes(primary);
      });
      const fallbackIdx = idx >= 0 ? idx : pool.findIndex((m) => !pickedIds.has(m.id));
      if (fallbackIdx < 0) return;
      const m = pool[fallbackIdx];
      pickedIds.add(m.id);
      if (m.genres[0]) recentGenres.push(normalizeGenre(m.genres[0]));
      picked.push({
        ...m,
        matchScore: undefined,
        matchReason: reason,
      });
    };

    const maxRounds = Math.ceil(limit / 3) + 2;
    for (let i = 0; i < maxRounds && picked.length < limit; i++) {
      if (i % 3 === 0) takeFrom(theaters, 'Playing in theaters now');
      takeFrom(classics, 'All-time great · Taste calibration');
      takeFrom(streaming, 'Trending on streaming');
      if (i % 3 !== 0) takeFrom(theaters, 'Playing in theaters now');
    }

    // Top up if any bucket ran dry
    for (const m of unswiped) {
      if (picked.length >= limit) break;
      if (pickedIds.has(m.id)) continue;
      pickedIds.add(m.id);
      picked.push({
        ...m,
        matchReason: m.availability.inTheaters
          ? 'In theaters now'
          : m.sources.includes('classic')
            ? 'All-time classic'
            : 'Popular on streaming',
      });
    }

    return { deck: picked.slice(0, limit), taste };
  }

  // Warm personalized scoring
  const avgCriticsPref =
    model.criticsLikedCount > 0 ? model.criticsLikedSum / model.criticsLikedCount : 80;
  const avgAudiencePref =
    model.audienceLikedCount > 0 ? model.audienceLikedSum / model.audienceLikedCount : 82;

  const scored = unswiped.map((movie) => {
    const reasons: Array<{ weight: number; text: string }> = [];

    // 1. Genre affinity (heaviest signal)
    const normGenres = [...new Set(movie.genres.map(normalizeGenre).filter(Boolean))];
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
      if (bestGenre && bestGenre.score > 0.22) {
        reasons.push({ weight: bestGenre.score * 2.0, text: bestGenre.name });
      }
    }

    // 2. Director affinity
    let directorAffinity = 0;
    if (movie.director) {
      directorAffinity = smoothedScore(model.directors.get(movie.director), 1.1);
      if (directorAffinity > 0.3) {
        reasons.push({ weight: directorAffinity * 2.6, text: `Dir. ${movie.director}` });
      }
    }

    // 3. Cast overlap
    let castAffinity = 0;
    let bestActor: { name: string; score: number } | null = null;
    for (const actor of movie.cast.slice(0, 4)) {
      const as = smoothedScore(model.cast.get(actor), 1.4);
      castAffinity += as;
      if (!bestActor || as > bestActor.score) bestActor = { name: actor, score: as };
    }
    if (movie.cast.length > 0) castAffinity /= Math.min(4, movie.cast.length);
    if (bestActor && bestActor.score > 0.25) {
      reasons.push({ weight: bestActor.score * 1.7, text: bestActor.name });
    }

    // 4. Era affinity
    const era = getEraBucket(movie.releaseYear);
    const eraAffinity = era ? smoothedScore(model.eras.get(era), 2.0) : 0;
    if (era && eraAffinity > 0.25) {
      reasons.push({ weight: eraAffinity * 1.2, text: ERA_LABELS[era] });
    }

    // 5. Runtime affinity
    const rb = getRuntimeBucket(movie.runtimeMinutes);
    const runtimeAffinity = rb ? smoothedScore(model.runtimeBuckets.get(rb), 2.5) : 0;

    // 6. Quality alignment with user's taste
    const criticsN = movie.criticsScore !== null ? (movie.criticsScore - 60) / 40 : 0.2;
    const audienceN = movie.audienceScore !== null ? (movie.audienceScore - 60) / 40 : 0.2;
    const qualityAlign =
      taste.criticsAffinity === 'critics'
        ? 0.7 * criticsN + 0.3 * audienceN
        : taste.criticsAffinity === 'crowd'
          ? 0.3 * criticsN + 0.7 * audienceN
          : 0.5 * criticsN + 0.5 * audienceN;

    // Bonus if the movie's critics/audience scores closely match the user's liked range
    const scoreCloseness =
      movie.criticsScore !== null && movie.audienceScore !== null
        ? 1 - (Math.abs(movie.criticsScore - avgCriticsPref) + Math.abs(movie.audienceScore - avgAudiencePref)) / 140
        : 0.5;

    // 7. Popularity baseline (0..1)
    const popNorm = Math.min(1, Math.max(0, movie.popularity / 100));

    // 8. Subtle partner-overlap boost (helps surface potential matches sooner without spoiling)
    const partnerBoost = partnerLikedIds.has(movie.id) ? 0.16 : 0;

    // Combined raw score roughly in [-1, +1.5]
    const tasteSignal =
      genreAffinity * 0.44 +
      directorAffinity * 0.24 +
      castAffinity * 0.14 +
      eraAffinity * 0.12 +
      runtimeAffinity * 0.06;

    const combined =
      tasteSignal * 0.65 +
      qualityAlign * 0.18 +
      scoreCloseness * 0.07 +
      popNorm * 0.1 +
      partnerBoost;

    // Convert to a friendly 52%–98% predicted match percentage
    const matchScore = Math.max(48, Math.min(98, Math.round(68 + combined * 32)));

    // Build human-readable reason
    reasons.sort((a, b) => b.weight - a.weight);
    let matchReason: string;
    if (reasons.length >= 2) {
      matchReason = `Matches ${reasons[0].text} & ${reasons[1].text}`;
    } else if (reasons.length === 1) {
      const prefix = movie.sources.includes('classic')
        ? 'All-time pick'
        : movie.availability.inTheaters
          ? 'In theaters'
          : 'Streaming pick';
      matchReason = `${prefix} · Fits your ${reasons[0].text} taste`;
    } else if (movie.availability.inTheaters) {
      matchReason = 'In theaters near you';
    } else if (movie.sources.includes('classic')) {
      matchReason = `All-time classic (${movie.releaseYear ?? ''})`.trim();
    } else {
      matchReason = 'Fresh discovery for your taste';
    }

    // Small deterministic jitter so the deck feels alive across sessions
    const jitter = deterministicJitter(`${profileId}:${movie.id}:${model.totalSwipes}`) * 0.04;

    return {
      movie: { ...movie, matchScore, matchReason },
      rankScore: combined + jitter,
      isClassic: movie.sources.includes('classic') && !movie.availability.inTheaters,
      isRecent: movie.availability.inTheaters || movie.sources.includes('streaming'),
    };
  });

  scored.sort((a, b) => b.rankScore - a.rankScore);

  // Explore/Exploit blend: ~80% top personalized picks (balanced between recent + classics),
  // ~20% high-quality exploration picks so users discover fresh genres & eras!
  const topPool = scored.slice(0, Math.min(scored.length, limit * 2));
  const avoidedGenreSet = new Set(taste.avoidGenres.map((g) => g.name));
  const explorePool = scored
    .slice(Math.min(scored.length, limit))
    .filter(
      (x) =>
        ((x.movie.criticsScore ?? 0) >= 80 || (x.movie.audienceScore ?? 0) >= 82 || x.movie.popularity >= 78) &&
        !x.movie.genres.some((g) => avoidedGenreSet.has(normalizeGenre(g)))
    )
    .sort(
      (a, b) =>
        deterministicJitter(`exp:${profileId}:${b.movie.id}:${model.totalSwipes}`) -
        deterministicJitter(`exp:${profileId}:${a.movie.id}:${model.totalSwipes}`)
    );

  const deck: SwipeMovie[] = [];
  const used = new Set<string>();
  let topIdx = 0;
  let expIdx = 0;
  let consecutiveClassics = 0;
  let consecutiveRecent = 0;

  while (deck.length < limit && (topIdx < topPool.length || expIdx < explorePool.length)) {
    // Every 5th card, inject an exploration pick if available
    const wantExplore = deck.length > 0 && deck.length % 5 === 4 && expIdx < explorePool.length;
    if (wantExplore) {
      const candidate = explorePool[expIdx++];
      if (!used.has(candidate.movie.id)) {
        used.add(candidate.movie.id);
        deck.push({
          ...candidate.movie,
          matchReason: candidate.isClassic
            ? `Wildcard classic · ${candidate.movie.genres[0] ?? 'Acclaimed'}`
            : `Fresh discovery · ${candidate.movie.genres[0] ?? 'Trending'}`,
        });
        continue;
      }
    }

    // Otherwise take from top personalized pool, keeping a lively balance of new releases & classics
    let chosenIdx = -1;
    for (let j = topIdx; j < Math.min(topPool.length, topIdx + 12); j++) {
      const cand = topPool[j];
      if (used.has(cand.movie.id)) continue;
      if (consecutiveClassics >= 2 && cand.isClassic && !cand.isRecent) continue;
      if (consecutiveRecent >= 2 && cand.isRecent && !cand.isClassic) continue;
      chosenIdx = j;
      break;
    }

    if (chosenIdx < 0) {
      while (topIdx < topPool.length && used.has(topPool[topIdx].movie.id)) topIdx++;
      if (topIdx >= topPool.length) break;
      chosenIdx = topIdx;
    }

    const picked = topPool[chosenIdx];
    used.add(picked.movie.id);
    if (chosenIdx === topIdx) topIdx++;

    if (picked.isClassic && !picked.isRecent) {
      consecutiveClassics++;
      consecutiveRecent = 0;
    } else {
      consecutiveRecent++;
      consecutiveClassics = 0;
    }

    deck.push(picked.movie);
  }

  return { deck, taste };
}
