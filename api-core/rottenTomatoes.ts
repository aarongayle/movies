import { TTLCache, fetchWithTimeout } from './cache.js';
import type { RottenTomatoesInfo } from './types.js';

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-US,en;q=0.9',
};

const EMPTY_RT: RottenTomatoesInfo = {
  criticsScore: null,
  criticsCertified: false,
  criticsReviewCount: null,
  audienceScore: null,
  audienceCertified: false,
  audienceRatingCount: null,
  consensus: null,
  url: null,
  matchedTitle: null,
};

const browseCache = new TTLCache<Map<string, RottenTomatoesInfo>>(2 * 60 * 60 * 1000);
const movieRtCache = new TTLCache<RottenTomatoesInfo>(6 * 60 * 60 * 1000);

function decodeEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanDisplayTitle(rawTitle: string): {
  cleanTitle: string;
  extractedYear: number | null;
  isReRelease: boolean;
} {
  let title = decodeEntities(rawTitle);
  let extractedYear: number | null = null;
  const isReRelease = /\b(re-?release|anniversary|flashback|classics?)\b/i.test(title);

  const yearMatch = title.match(/\((\d{4})\)\s*$/);
  if (yearMatch) {
    extractedYear = Number(yearMatch[1]);
    title = title.slice(0, yearMatch.index).trim();
  }

  const cleaned = title
    .replace(
      /\s*[-–—:]\s*(Early Access( Screening)?|IMAX Fan Event|Fan Event|Opening Night Fan Event|Special Event|Q&A|Re-?Release|\d+th Anniversary|Anniversary|3D|IMAX|Dolby Cinema)\s*$/i,
      ''
    )
    .replace(
      /\s+(Re-?Release|Early Access( Screening)?|Fan Event|Special Event|\d+(st|nd|rd|th) Anniversary)\s*$/i,
      ''
    )
    .replace(
      /\s*\((Subtitled|Dubbed|English Dubbed|Japanese w\/ English Subtitles|Open Cap|Sensory Friendly|Early Access|Re-?Release|3D|IMAX|4DX)\)\s*$/i,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();

  return {
    cleanTitle: cleaned || title,
    extractedYear: isReRelease ? null : extractedYear,
    isReRelease,
  };
}

function stripStudioPrefix(title: string): string {
  return title
    .replace(
      /^(Disney(?:\s+and\s+Pixar)?'s|Pixar's|Marvel Studios'|DreamWorks'|Illumination's|Tyler Perry's|Dr\. Seuss')\s+/i,
      ''
    )
    .trim();
}

export function normalizeKey(title: string): string {
  return decodeEntities(title)
    .toLowerCase()
    .replace(/\(\d{4}\)/g, '')
    .replace(/&/g, ' and ')
    .replace(/['’"`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokenOverlapScore(a: string, b: string): number {
  const normA = normalizeKey(a);
  const normB = normalizeKey(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const setA = new Set(normA.split(' ').filter(Boolean));
  const setB = new Set(normB.split(' ').filter(Boolean));
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  const union = new Set([...setA, ...setB]).size;
  const jaccard = union > 0 ? intersection / union : 0;

  if (normA.includes(normB) || normB.includes(normA)) {
    return Math.max(jaccard, 0.85);
  }
  return jaccard;
}

function parsePercent(raw?: string | null): number | null {
  if (!raw) return null;
  const m = raw.match(/(\d{1,3})/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

async function getBrowseInTheatersMap(): Promise<Map<string, RottenTomatoesInfo>> {
  return browseCache.getOrLoad('in_theaters', async () => {
    const map = new Map<string, RottenTomatoesInfo>();
    try {
      const res = await fetchWithTimeout(
        'https://www.rottentomatoes.com/browse/movies_in_theaters/?page=3',
        { headers: BROWSER_HEADERS },
        9000
      );
      const effectiveRes = res.ok
        ? res
        : await fetchWithTimeout(
            'https://www.rottentomatoes.com/browse/movies_in_theaters/',
            { headers: BROWSER_HEADERS },
            9000
          );
      if (!effectiveRes.ok) return map;
      const html = await effectiveRes.text();

      const tileRegex =
        /<a[^>]*data-qa="discovery-media-list-item-caption"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      for (const match of html.matchAll(tileRegex)) {
        const href = match[1];
        const inner = match[2];

        const titleMatch = inner.match(/data-qa="discovery-media-list-item-title"[^>]*>([\s\S]*?)<\/rt-text>/i);
        if (!titleMatch) continue;
        const matchedTitle = decodeEntities(titleMatch[1]);
        const key = normalizeKey(matchedTitle);
        if (!key) continue;

        const criticsScoreMatch = inner.match(/slot="criticsScore"[^>]*>([\s\S]*?)<\/rt-text>/i);
        const audienceScoreMatch = inner.match(/slot="audienceScore"[^>]*>([\s\S]*?)<\/rt-text>/i);
        const criticsCert = /<score-icon-critics[^>]*certified="true"/i.test(inner);
        const audienceCert = /<score-icon-audience[^>]*certified="true"/i.test(inner);

        const url = href.startsWith('http') ? href : `https://www.rottentomatoes.com${href}`;
        map.set(key, {
          criticsScore: parsePercent(criticsScoreMatch?.[1]),
          criticsCertified: criticsCert,
          criticsReviewCount: null,
          audienceScore: parsePercent(audienceScoreMatch?.[1]),
          audienceCertified: audienceCert,
          audienceRatingCount: null,
          consensus: null,
          url,
          matchedTitle,
        });
      }
    } catch {
      // Return empty map on error
    }
    return map;
  });
}

async function fetchScorecardFromMoviePage(
  movieUrl: string,
  fallbackTitle: string,
  fallbackCritics: number | null,
  fallbackCertified: boolean
): Promise<RottenTomatoesInfo> {
  try {
    const res = await fetchWithTimeout(movieUrl, { headers: BROWSER_HEADERS }, 7000);
    if (!res.ok) {
      return {
        ...EMPTY_RT,
        criticsScore: fallbackCritics,
        criticsCertified: fallbackCertified,
        url: movieUrl,
        matchedTitle: fallbackTitle,
      };
    }

    const html = await res.text();
    const scMatch = html.match(/<script[^>]*id="media-scorecard-json"[^>]*>([\s\S]*?)<\/script>/i);
    let consensus: string | null = null;
    const consensusMatch =
      html.match(/<p[^>]*slot="criticsConsensus"[^>]*>([\s\S]*?)<\/p>/i) ||
      html.match(/id="critics-consensus"[^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i);
    if (consensusMatch) {
      const cleaned = decodeEntities(consensusMatch[1].replace(/<[^>]+>/g, ''));
      if (cleaned) consensus = cleaned;
    }

    if (scMatch) {
      const parsed = JSON.parse(scMatch[1]) as {
        criticsScore?: {
          scorePercent?: string;
          certified?: boolean;
          reviewCount?: number;
        };
        audienceScore?: {
          scorePercent?: string;
          certified?: boolean;
          bandedRatingCount?: string;
        };
      };

      const criticsScore = parsePercent(parsed.criticsScore?.scorePercent) ?? fallbackCritics;
      const audienceScore = parsePercent(parsed.audienceScore?.scorePercent);

      return {
        criticsScore,
        criticsCertified: Boolean(parsed.criticsScore?.certified ?? fallbackCertified),
        criticsReviewCount:
          typeof parsed.criticsScore?.reviewCount === 'number' ? parsed.criticsScore.reviewCount : null,
        audienceScore,
        audienceCertified: Boolean(parsed.audienceScore?.certified),
        audienceRatingCount: parsed.audienceScore?.bandedRatingCount || null,
        consensus,
        url: movieUrl,
        matchedTitle: fallbackTitle,
      };
    }

    return {
      ...EMPTY_RT,
      criticsScore: fallbackCritics,
      criticsCertified: fallbackCertified,
      consensus,
      url: movieUrl,
      matchedTitle: fallbackTitle,
    };
  } catch {
    return {
      ...EMPTY_RT,
      criticsScore: fallbackCritics,
      criticsCertified: fallbackCertified,
      url: movieUrl,
      matchedTitle: fallbackTitle,
    };
  }
}

async function searchRottenTomatoes(
  cleanTitle: string,
  releaseYear: number | null,
  allowDetailFetch: boolean
): Promise<RottenTomatoesInfo> {
  const query = encodeURIComponent(cleanTitle);
  const res = await fetchWithTimeout(
    `https://www.rottentomatoes.com/search?search=${query}`,
    { headers: BROWSER_HEADERS },
    7000
  );
  if (!res.ok) return EMPTY_RT;
  const html = await res.text();

  const rowRegex = /<search-page-media-row([^>]*)>([\s\S]*?)<\/search-page-media-row>/gi;
  let bestCandidate: {
    score: number;
    url: string;
    title: string;
    criticsScore: number | null;
    certified: boolean;
  } | null = null;

  for (const match of html.matchAll(rowRegex)) {
    const attrs = match[1];
    const body = match[2];

    const linkMatch =
      body.match(/href="(https:\/\/www\.rottentomatoes\.com\/m\/[^"]+)"/i) ||
      body.match(/href="(\/m\/[^"]+)"/i);
    if (!linkMatch) continue;

    const url = linkMatch[1].startsWith('http')
      ? linkMatch[1]
      : `https://www.rottentomatoes.com${linkMatch[1]}`;

    const titleSlotMatch =
      body.match(/slot="title"[^>]*>([\s\S]*?)<\/a>/i) || body.match(/<img[^>]*alt="([^"]+)"/i);
    if (!titleSlotMatch) continue;
    const candidateTitle = decodeEntities(titleSlotMatch[1].replace(/<[^>]+>/g, ''));

    const yearAttr = attrs.match(/release-year="(\d{4})"/i);
    const candidateYear = yearAttr ? Number(yearAttr[1]) : null;

    const scoreAttr = attrs.match(/tomatometer-score="(\d+)"/i);
    const certAttr = attrs.match(/tomatometer-is-certified="(true|false)"/i);

    let similarity = tokenOverlapScore(cleanTitle, candidateTitle);
    if (similarity < 0.55) continue;

    if (releaseYear && candidateYear) {
      const diff = Math.abs(releaseYear - candidateYear);
      if (diff === 0) similarity += 0.35;
      else if (diff === 1) similarity += 0.2;
      else if (diff <= 3) similarity += 0.05;
      else similarity -= 0.4;
    } else if (releaseYear && !candidateYear) {
      similarity -= 0.05;
    }

    if (scoreAttr) similarity += 0.03;

    if (!bestCandidate || similarity > bestCandidate.score) {
      bestCandidate = {
        score: similarity,
        url,
        title: candidateTitle,
        criticsScore: scoreAttr ? parsePercent(scoreAttr[1]) : null,
        certified: certAttr?.[1] === 'true',
      };
    }
  }

  if (!bestCandidate || bestCandidate.score < 0.6) {
    return EMPTY_RT;
  }

  if (!allowDetailFetch) {
    return {
      ...EMPTY_RT,
      criticsScore: bestCandidate.criticsScore,
      criticsCertified: bestCandidate.certified,
      url: bestCandidate.url,
      matchedTitle: bestCandidate.title,
    };
  }

  return fetchScorecardFromMoviePage(
    bestCandidate.url,
    bestCandidate.title,
    bestCandidate.criticsScore,
    bestCandidate.certified
  );
}

function matchFromBrowseMap(
  browseMap: Map<string, RottenTomatoesInfo>,
  cleanTitle: string
): RottenTomatoesInfo | null {
  const candidatesToTry = [cleanTitle];
  const withoutPrefix = stripStudioPrefix(cleanTitle);
  if (withoutPrefix && withoutPrefix !== cleanTitle) {
    candidatesToTry.push(withoutPrefix);
  }
  const simplified = stripStudioPrefix(cleanTitle).replace(/"[^"]*"/g, '').replace(/\s+/g, ' ').trim();
  if (simplified && !candidatesToTry.includes(simplified)) {
    candidatesToTry.push(simplified);
  }

  for (const candidate of candidatesToTry) {
    const cNorm = normalizeKey(candidate);
    const exact = browseMap.get(cNorm);
    if (exact) return exact;

    let best: { sim: number; info: RottenTomatoesInfo } | null = null;
    for (const [bKey, info] of browseMap.entries()) {
      const sim = tokenOverlapScore(cNorm, bKey);
      if (sim >= 0.85 && (!best || sim > best.sim)) {
        best = { sim, info };
      }
    }
    if (best) return best.info;
  }

  return null;
}

export async function enrichMoviesWithRottenTomatoes<
  T extends { cleanTitle: string; releaseYear: number | null; rt: RottenTomatoesInfo; showings: unknown[] }
>(movies: T[], concurrency = 5, opts: { browseOnly?: boolean } = {}): Promise<void> {
  const browseMap = await getBrowseInTheatersMap();

  // Prioritize movies playing at the most theaters so budget goes to main releases first
  const sortedForLookup = [...movies].sort((a, b) => b.showings.length - a.showings.length);
  const needsRemote: T[] = [];

  for (const movie of sortedForLookup) {
    const key = `${normalizeKey(movie.cleanTitle)}::${movie.releaseYear ?? ''}`;
    const cached = movieRtCache.get(key);
    if (cached) {
      movie.rt = cached;
      continue;
    }

    const fromBrowse = matchFromBrowseMap(browseMap, movie.cleanTitle);
    if (fromBrowse) {
      movie.rt = fromBrowse;
      movieRtCache.set(key, fromBrowse);
      continue;
    }

    needsRemote.push(movie);
  }

  if (opts.browseOnly) return;

  // Keep total subrequests safely within Cloudflare Workers Free Plan's 50-subrequest limit
  let remainingSearchBudget = 16;
  let remainingDetailBudget = 10;

  const queue = [...needsRemote];
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length > 0) {
      const movie = queue.shift();
      if (!movie) break;
      if (remainingSearchBudget <= 0) break;
      remainingSearchBudget--;

      const allowDetail = remainingDetailBudget > 0;
      if (allowDetail) remainingDetailBudget--;

      const key = `${normalizeKey(movie.cleanTitle)}::${movie.releaseYear ?? ''}`;
      try {
        const stripped = stripStudioPrefix(movie.cleanTitle).replace(/"[^"]*"/g, '').replace(/\s+/g, ' ').trim();
        const queryTitle = stripped || movie.cleanTitle;
        const result = await searchRottenTomatoes(queryTitle, movie.releaseYear, allowDetail);
        movie.rt = result;
        movieRtCache.set(key, result);
      } catch {
        movie.rt = EMPTY_RT;
      }
    }
  });

  await Promise.all(workers);
}
