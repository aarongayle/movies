import type { StreamingMovie } from './types.js';

/**
 * "Would Aaron plausibly want to watch this?" score, 0-100.
 *
 * Driven by how BIG a movie is, not how good: a 95% documentary with 85 reviews
 * should not outrank The Odyssey. Signals:
 *  - critic review count: big releases get hundreds of reviews, small ones dozens.
 *    Also works for streaming-only originals (critics review those too).
 *  - audience rating count: RT's verified ratings come from ticket buyers, so a
 *    big count means a big theatrical run.
 *  - US box office: a bonus when RT lists it (missing for many films, and always
 *    for streaming originals, so missing never penalizes).
 *  - RT's "popular at home" rank: what people are looking at right now. This is
 *    what catches high-profile streaming-only releases.
 * Quality is only a mild multiplier so tiny-but-perfect films stay down and a
 * badly reviewed blockbuster slips a bit.
 */

const clamp = (n: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, n));

/** log-scale n between `lo` (-> 0) and `hi` (-> 1) */
function logScale(n: number, lo: number, hi: number): number {
  if (n <= lo) return 0;
  return clamp(Math.log10(n / lo) / Math.log10(hi / lo), 0, 1.1);
}

export const POPULAR_LIST_DEPTH = 600;

export type PopularityInput = Pick<
  StreamingMovie,
  | 'criticsScore'
  | 'audienceScore'
  | 'criticReviewCount'
  | 'audienceRatingCount'
  | 'audienceVerified'
  | 'boxOfficeUsd'
  | 'theatricalRelease'
  | 'popularRank'
> & { enriched: boolean };

export function scorePopularity(m: PopularityInput): {
  popularity: number;
  lesserKnown: boolean;
  missedInTheaters: boolean;
} {
  // --- size ("how many people care") ---
  const parts: { v: number; w: number }[] = [];
  if (m.criticReviewCount !== null) parts.push({ v: logScale(m.criticReviewCount, 5, 400), w: 0.45 });
  if (m.audienceRatingCount !== null) {
    // Unverified counts (streaming originals) run a little hot relative to verified.
    const n = m.audienceVerified ? m.audienceRatingCount : m.audienceRatingCount / 2;
    parts.push({ v: logScale(n, 50, 25000), w: 0.3 });
  }
  if (m.boxOfficeUsd !== null) parts.push({ v: logScale(m.boxOfficeUsd, 1e6, 4e8), w: 0.25 });

  let size: number;
  if (parts.length) {
    size = parts.reduce((s, p) => s + p.v * p.w, 0) / parts.reduce((s, p) => s + p.w, 0);
  } else if (!m.enriched) {
    // Not in the nightly snapshot yet (brand new today): neutral-ish guess.
    size = m.criticsScore !== null ? 0.35 : 0.15;
  } else {
    size = 0; // enriched and RT has no reviews/ratings at all
  }
  if (m.theatricalRelease === 'wide') size = Math.max(size, 0.45);

  // --- current buzz ---
  const rank = m.popularRank;
  const buzz = rank ? clamp(1 - Math.log10(rank) / Math.log10(POPULAR_LIST_DEPTH + 1)) : 0;

  // Combine so either a big movie OR a buzzy one rises.
  let score = 0.7 * size + 0.3 * buzz;
  score = Math.max(score, 0.9 * buzz); // top-of-chart streaming originals go to the top

  // --- quality nudge ---
  const scores = [m.criticsScore, m.audienceScore].filter((s): s is number => s !== null);
  const q = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length / 100 : 0.6;
  score *= 0.8 + 0.2 * q;

  const popularity = Math.round(clamp(score) * 100);
  const missedInTheaters = m.theatricalRelease === 'wide' || (m.boxOfficeUsd ?? 0) >= 10_000_000;
  // Brand-new titles the snapshot hasn't enriched yet get the benefit of the
  // doubt if RT shows any sign of life; titles with no scores and no rank are noise.
  const pending = !m.enriched && (m.criticsScore !== null || m.audienceScore !== null || rank !== null);
  const lesserKnown = !pending && popularity < 30 && !(rank && rank <= 150) && !missedInTheaters;

  return { popularity, lesserKnown, missedInTheaters };
}
