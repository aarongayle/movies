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
    totalSwipes: 0,
  };

  for (const s of swipes) {
    // 'skip' = neutral no-judgment skip: exclude from deck without influencing taste at all
    if (s.decision === 'skip') continue;

    model.totalSwipes++;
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

  // Cold start (< 4 swipes): curate a diverse, high-appeal calibration deck heavily
  // favoring current In Theaters & Recent Streaming (~70%) with iconic All-Time Greats (~30%).
  if (model.totalSwipes < 4) {
    const theaters = unswiped.filter((m) => m.availability.inTheaters).sort((a, b) => b.popularity - a.popularity);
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

    // Cadence per 4 cards: Theater/Streaming -> Streaming -> Theater/Streaming -> Classic (75% new, 25% classic)
    const maxRounds = Math.ceil(limit / 4) + 3;
    for (let i = 0; i < maxRounds && picked.length < limit; i++) {
      takeFrom(theaters.length > i ? theaters : streaming, theaters.length > i ? 'Playing in theaters now' : 'New on streaming');
      takeFrom(streaming, 'Trending on streaming');
      if (i % 2 === 0 && theaters.length > 0) {
        takeFrom(theaters, 'Playing in theaters now');
      } else {
        takeFrom(streaming, 'Popular recent release');
      }
      takeFrom(classics, 'All-time great');
    }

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

  const currentYear = new Date().getUTCFullYear();

  const scored = unswiped.map((movie) => {
    const reasons: Array<{ weight: number; text: string }> = [];
    const isModernRelease =
      movie.availability.inTheaters ||
      (movie.sources.includes('streaming') && !movie.sources.includes('classic')) ||
      (movie.releaseYear !== null && movie.releaseYear >= currentYear - 2);

    // 1. Genre affinity (heaviest signal)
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
    for (const actor of (movie.cast ?? []).slice(0, 4)) {
      const as = smoothedScore(model.cast.get(actor), 1.4);
      castAffinity += as;
      if (!bestActor || as > bestActor.score) bestActor = { name: actor, score: as };
    }
    if ((movie.cast ?? []).length > 0) castAffinity /= Math.min(4, movie.cast.length);
    if (bestActor && bestActor.score > 0.25) {
      reasons.push({ weight: bestActor.score * 1.7, text: bestActor.name });
    }

    // 4. Era affinity (never penalize brand-new releases just because the user loved older classics!)
    const era = getEraBucket(movie.releaseYear);
    const rawEraAffinity = era ? smoothedScore(model.eras.get(era), 2.0) : 0;
    const eraAffinity = isModernRelease ? Math.max(0.05, rawEraAffinity) : rawEraAffinity;
    if (!isModernRelease && era && eraAffinity > 0.25) {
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

    const scoreCloseness =
      movie.criticsScore !== null && movie.audienceScore !== null
        ? 1 - (Math.abs(movie.criticsScore - avgCriticsPref) + Math.abs(movie.audienceScore - avgAudiencePref)) / 140
        : 0.5;

    // 7. Popularity baseline (0..1)
    const popNorm = Math.min(1, Math.max(0, movie.popularity / 100));

    // 8. Partner-overlap boost (surfaces shared matches faster without spoiling)
    const partnerBoost = partnerLikedIds.has(movie.id) ? 0.18 : 0;

    const tasteSignal = isModernRelease
      ? genreAffinity * 0.62 + directorAffinity * 0.18 + castAffinity * 0.12 + runtimeAffinity * 0.08
      : genreAffinity * 0.44 +
        directorAffinity * 0.24 +
        castAffinity * 0.14 +
        eraAffinity * 0.12 +
        runtimeAffinity * 0.06;

    const combined =
      tasteSignal * 0.62 +
      qualityAlign * 0.18 +
      scoreCloseness * 0.06 +
      popNorm * 0.14 +
      partnerBoost;

    const matchScore = Math.max(52, Math.min(98, Math.round(70 + combined * 30)));

    reasons.sort((a, b) => b.weight - a.weight);
    let matchReason: string;
    if (reasons.length >= 2) {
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

    const jitter = deterministicJitter(`${profileId}:${movie.id}:${model.totalSwipes}`) * 0.04;

    return {
      movie: { ...movie, matchScore, matchReason },
      rankScore: combined + jitter,
      inTheaters: movie.availability.inTheaters,
      isModern: isModernRelease,
    };
  });

  // Rank each pool independently so older classics (which have rich director/cast tags
  // and 90+ historical popularity) never crowd out current theaters & new streaming releases!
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

  // Interleave at ~72% New Releases (Theaters + Recent Streaming) and ~28% All-Time Greats!
  // Pattern per 7 cards: [Theater/Recent, Recent, Recent, Classic, Theater/Recent, Recent/Explore, Classic]
  const deck: SwipeMovie[] = [];
  const used = new Set<string>();
  let tIdx = 0;
  let rIdx = 0;
  let cIdx = 0;
  let eIdx = 0;

  const pullNext = (pool: typeof scored, idxRef: () => number, inc: () => void, overrideReason?: string): boolean => {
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

  const pattern: Array<'theater' | 'recent' | 'classic' | 'explore'> = [
    'theater',
    'recent',
    'recent',
    'classic',
    'theater',
    'explore',
    'recent',
    'classic',
  ];

  let step = 0;
  let safety = 0;
  while (deck.length < limit && safety < limit * 4) {
    safety++;
    const slot = pattern[step % pattern.length];
    step++;

    let added = false;
    if (slot === 'theater') {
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
      // Fallback to whichever pool still has movies (e.g. when user filtered to only Classics or only Theaters)
      const any =
        pullNext(recentStreamingRanked, () => rIdx, () => { rIdx++; }) ||
        pullNext(theatersRanked, () => tIdx, () => { tIdx++; }) ||
        pullNext(classicsRanked, () => cIdx, () => { cIdx++; });
      if (!any) break;
    }
  }

  return { deck, taste };
}
