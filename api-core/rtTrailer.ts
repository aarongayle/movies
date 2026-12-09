import { TTLCache, fetchWithTimeout } from './cache.js';
import { RT_HEADERS, RT_ORIGIN } from './rtBrowse.js';
import type { MovieAvailability, TrailerResolution } from './types.js';

const detailCache = new TTLCache<RtRichDetail>(6 * 60 * 60 * 1000);
const mp4Cache = new TTLCache<string | null>(4 * 60 * 60 * 1000);

export interface RtRichDetail {
  movieId: string;
  title: string | null;
  releaseYear: number | null;
  rating: string | null;
  runtimeMinutes: number | null;
  genres: string[];
  director: string | null;
  cast: string[];
  distributor: string | null;
  language: string | null;
  boxOfficeUsd: number | null;
  synopsis: string | null;
  consensus: string | null;
  posterUrl: string | null;
  backdropUrl: string | null;
  criticsScore: number | null;
  criticsCertified: boolean;
  audienceScore: number | null;
  audienceCertified: boolean;
  trailerPublicId: string | null;
  trailerDurationSeconds: number | null;
  availability: MovieAvailability;
}

const SUBSCRIPTION_SERVICE_MAP: Record<string, string> = {
  netflix: 'Netflix',
  'netflix-us': 'Netflix',
  hulu: 'Hulu',
  'hulu-us': 'Hulu',
  max: 'Max',
  'max-us': 'Max',
  'hbo-max': 'Max',
  'hbo-max-us': 'Max',
  'disney-plus': 'Disney+',
  'disney-plus-us': 'Disney+',
  'prime-video': 'Prime Video',
  'amazon-prime-video-us': 'Prime Video',
  'apple-tv-plus': 'Apple TV+',
  'apple-tv-plus-us': 'Apple TV+',
  peacock: 'Peacock',
  'peacock-us': 'Peacock',
  'paramount-plus': 'Paramount+',
  'paramount-plus-us': 'Paramount+',
  'mgm-plus': 'MGM+',
  'mgm-plus-us': 'MGM+',
  starz: 'Starz',
  'starz-us': 'Starz',
  showtime: 'Showtime',
  tubi: 'Tubi',
  'tubi-us': 'Tubi',
  'pluto-tv': 'Pluto TV',
  'pluto-tv-us': 'Pluto TV',
  'criterion-channel': 'Criterion Channel',
  mubi: 'MUBI',
  shudder: 'Shudder',
  kanopy: 'Kanopy',
  hoopla: 'Hoopla',
  'roku-channel': 'Roku Channel',
  freevee: 'Freevee',
};

const PAID_SERVICE_MAP: Record<string, string> = {
  fandango: 'Fandango at Home',
  vudu: 'Fandango at Home',
  'apple-tv': 'Apple TV',
  'apple-tv-us': 'Apple TV',
  'itunes-us': 'Apple TV',
  'amazon-prime-video-us': 'Prime Video Rent/Buy',
  'amazon-video': 'Prime Video Rent/Buy',
  'google-play': 'Google TV',
  'youtube-us': 'YouTube',
};

function decodeHtml(str: string): string {
  return str
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRuntimeMinutes(raw?: string | null): number | null {
  if (!raw) return null;
  const h = raw.match(/(\d+)\s*h/i);
  const m = raw.match(/(\d+)\s*m/i);
  const total = (h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0);
  return total > 0 ? total : null;
}

function upgradePosterUrl(url?: string | null): string | null {
  if (!url) return null;
  // Turn RT tiny 68x102 or 206x305 poster into crisp 412x610 portrait poster
  return url.replace(/\/\d+x\d+\/v2\//, '/412x610/v2/');
}

function parseScore(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const m = String(val).match(/(\d{1,3})/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

export function normalizeAvailabilityFromAffiliates(
  affiliates: Array<{ name?: string; slug?: string; subtext?: string[]; text?: string }> | undefined,
  inTheaters = false,
  theaterNames: string[] = []
): MovieAvailability {
  const freeStreaming = new Set<string>();
  const paidStreaming = new Set<string>();

  for (const aff of affiliates ?? []) {
    const slug = (aff.slug || '').toLowerCase().trim();
    const rawName = (aff.name || aff.text || '').trim();
    const subtext = (aff.subtext ?? []).join(' ').toLowerCase();

    const isSubscription = /\b(subscription|free|included|ads|stream with)\b/i.test(subtext);
    const isRentBuy = /\b(rent|buy)\b/i.test(subtext);

    if (isSubscription) {
      const label = SUBSCRIPTION_SERVICE_MAP[slug] || rawName;
      if (label) freeStreaming.add(label);
    } else if (isRentBuy) {
      const label = PAID_SERVICE_MAP[slug] || (rawName === 'Fandango' ? 'Fandango at Home' : rawName) || 'Digital';
      paidStreaming.add(label);
    } else if (slug in SUBSCRIPTION_SERVICE_MAP) {
      freeStreaming.add(SUBSCRIPTION_SERVICE_MAP[slug]);
    } else if (slug in PAID_SERVICE_MAP) {
      paidStreaming.add(PAID_SERVICE_MAP[slug]);
    }
  }

  return {
    inTheaters,
    theaterNames,
    freeStreaming: [...freeStreaming],
    paidStreaming: [...paidStreaming],
  };
}

export function parseRtRichPage(movieId: string, html: string): RtRichDetail {
  let title: string | null = null;
  let releaseYear: number | null = null;
  let rating: string | null = null;
  let runtimeMinutes: number | null = null;
  let genres: string[] = [];
  let posterUrl: string | null = null;
  let backdropUrl: string | null = null;
  let trailerPublicId: string | null = null;
  let trailerDurationSeconds: number | null = null;

  const heroMatch = html.match(/<script[^>]*id="media-hero-json"[^>]*>([\s\S]*?)<\/script>/i);
  if (heroMatch) {
    try {
      const hero = JSON.parse(heroMatch[1]) as {
        iconic?: { srcDesktop?: string; srcMobile?: string };
        content?: {
          title?: string;
          metadataGenres?: string[];
          metadataProps?: string[];
          posterSrc?: string;
          primaryVideo?: { publicId?: string; durationInSeconds?: string | number };
        };
      };
      title = hero.content?.title?.trim() || null;
      genres = (hero.content?.metadataGenres ?? []).map((g) => g.trim()).filter(Boolean);
      posterUrl = upgradePosterUrl(hero.content?.posterSrc);
      backdropUrl = hero.iconic?.srcDesktop || hero.iconic?.srcMobile || null;
      trailerPublicId = hero.content?.primaryVideo?.publicId || null;
      const dur = Number(hero.content?.primaryVideo?.durationInSeconds);
      trailerDurationSeconds = Number.isFinite(dur) && dur > 0 ? Math.round(dur) : null;

      for (const prop of hero.content?.metadataProps ?? []) {
        const trimmed = prop.trim();
        if (/^(G|PG|PG-13|R|NC-17|NR|TV-[A-Z0-9-]+)$/i.test(trimmed)) {
          rating = trimmed;
        } else if (/^\d{4}$/.test(trimmed)) {
          releaseYear = Number(trimmed);
        } else if (/\d+\s*[hm]/i.test(trimmed)) {
          runtimeMinutes = parseRuntimeMinutes(trimmed);
        }
      }
    } catch {
      // Ignore malformed JSON
    }
  }

  let director: string | null = null;
  let availability: MovieAvailability = {
    inTheaters: false,
    theaterNames: [],
    freeStreaming: [],
    paidStreaming: [],
  };

  const wtwMatch = html.match(/<script[^>]*id="where-to-watch-json"[^>]*>([\s\S]*?)<\/script>/i);
  if (wtwMatch) {
    try {
      const wtw = JSON.parse(wtwMatch[1]) as {
        director?: string;
        releaseYear?: string | number;
        affiliates?: Array<{ name?: string; slug?: string; subtext?: string[]; text?: string }>;
      };
      if (wtw.director) director = wtw.director.trim();
      if (!releaseYear && wtw.releaseYear) {
        const y = Number(wtw.releaseYear);
        if (Number.isFinite(y) && y > 1900 && y < 2100) releaseYear = y;
      }
      availability = normalizeAvailabilityFromAffiliates(wtw.affiliates, false, []);
    } catch {
      // Ignore malformed JSON
    }
  }

  let criticsScore: number | null = null;
  let criticsCertified = false;
  let audienceScore: number | null = null;
  let audienceCertified = false;

  const scMatch = html.match(/<script[^>]*id="media-scorecard-json"[^>]*>([\s\S]*?)<\/script>/i);
  if (scMatch) {
    try {
      const sc = JSON.parse(scMatch[1]) as {
        criticsScore?: { scorePercent?: string; score?: string; certified?: boolean };
        audienceScore?: { scorePercent?: string; score?: string; certified?: boolean };
      };
      criticsScore = parseScore(sc.criticsScore?.scorePercent ?? sc.criticsScore?.score);
      criticsCertified = Boolean(sc.criticsScore?.certified);
      audienceScore = parseScore(sc.audienceScore?.scorePercent ?? sc.audienceScore?.score);
      audienceCertified = Boolean(sc.audienceScore?.certified);
    } catch {
      // Ignore malformed JSON
    }
  }

  let synopsis: string | null = null;
  const synMatch =
    html.match(/slot="description"[^>]*>[\s\S]*?<rt-text[^>]*slot="content"[^>]*>([\s\S]*?)<\/rt-text>/i) ||
    html.match(/data-qa="synopsis-value"[^>]*>([\s\S]*?)<\/p>/i);
  if (synMatch) {
    const cleaned = decodeHtml(synMatch[1]);
    if (cleaned.length > 20) synopsis = cleaned;
  }

  let consensus: string | null = null;
  const conMatch =
    html.match(/<p[^>]*slot="criticsConsensus"[^>]*>([\s\S]*?)<\/p>/i) ||
    html.match(/id="critics-consensus"[^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i);
  if (conMatch) {
    const cleaned = decodeHtml(conMatch[1]);
    if (cleaned.length > 10) consensus = cleaned;
  }

  // Extract top billed cast names from cast tiles if present
  const cast: string[] = [];
  const castRe = /data-qa="person-name"[^>]*>([\s\S]*?)<\/(?:p|rt-text|span)>/gi;
  let cm: RegExpExecArray | null;
  while ((cm = castRe.exec(html)) && cast.length < 5) {
    const name = decodeHtml(cm[1]);
    if (name && name !== director && !cast.includes(name)) {
      cast.push(name);
    }
  }

  // Extract Movie Info key/value metadata (Distributor, Original Language, Box Office)
  const infoMap = new Map<string, string>();
  const infoRe =
    /data-qa="item-label"[^>]*>([\s\S]*?)<\/rt-text>[\s\S]*?<dd[^>]*data-qa="item-value-group"[^>]*>([\s\S]*?)<\/dd>/gi;
  let im: RegExpExecArray | null;
  while ((im = infoRe.exec(html))) {
    const label = decodeHtml(im[1]);
    if (label && !infoMap.has(label)) infoMap.set(label, decodeHtml(im[2]).replace(/\s+,/g, ','));
  }
  const distributor = infoMap.get('Distributor')?.split(',')[0].trim() || null;
  const language = infoMap.get('Original Language')?.split(',')[0].trim() || null;
  const rawBo = infoMap.get('Box Office (Gross USA)');
  let boxOfficeUsd: number | null = null;
  if (rawBo) {
    const bm = rawBo.replace(/,/g, '').match(/\$\s*([\d.]+)\s*([KMB])?/i);
    if (bm) {
      const n = Number(bm[1]);
      const mult = { K: 1e3, M: 1e6, B: 1e9 }[(bm[2] || '').toUpperCase() as 'K' | 'M' | 'B'] ?? 1;
      if (Number.isFinite(n)) boxOfficeUsd = Math.round(n * mult);
    }
  }

  return {
    movieId,
    title,
    releaseYear,
    rating,
    runtimeMinutes,
    genres,
    director,
    cast,
    distributor,
    language,
    boxOfficeUsd,
    synopsis,
    consensus,
    posterUrl,
    backdropUrl,
    criticsScore,
    criticsCertified,
    audienceScore,
    audienceCertified,
    trailerPublicId,
    trailerDurationSeconds,
    availability,
  };
}

export async function fetchRtRichDetail(movieId: string, timeoutMs = 9000): Promise<RtRichDetail | null> {
  if (!movieId.startsWith('/m/')) return null;
  return detailCache.getOrLoad(movieId, async () => {
    const res = await fetchWithTimeout(`${RT_ORIGIN}${movieId}`, { headers: RT_HEADERS }, timeoutMs);
    if (!res.ok) throw new Error(`RT ${movieId}: HTTP ${res.status}`);
    const html = await res.text();
    return parseRtRichPage(movieId, html);
  }).catch(() => null);
}

/**
 * Resolves a Rotten Tomatoes / Fandango MPX publicId into a direct, ad-free
 * 720p/540p MP4 trailer URL suitable for instant HTML5 <video> portrait playback.
 */
export async function resolveMpxTrailerMp4(publicId: string): Promise<string | null> {
  if (!publicId) return null;
  return mp4Cache.getOrLoad(publicId, async () => {
    const smilUrl = `https://link.theplatform.com/s/NGweTC/media/${encodeURIComponent(publicId)}?format=SMIL`;
    const res = await fetchWithTimeout(smilUrl, { headers: { Accept: 'application/smil+xml, text/xml, */*' } }, 7000);
    if (!res.ok) return null;
    const smil = await res.text();
    const candidates: Array<{ url: string; height: number; bitrate: number }> = [];
    const re = /<video\s+([^>]+)\/?>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(smil))) {
      const attrs = m[1];
      const src = attrs.match(/src="([^"]+\.mp4[^"]*)"/i)?.[1];
      if (!src) continue;
      const height = Number(attrs.match(/height="(\d+)"/i)?.[1] ?? 0);
      const bitrate = Number(attrs.match(/system-bitrate="(\d+)"/i)?.[1] ?? 0);
      candidates.push({ url: src, height, bitrate });
    }
    if (candidates.length === 0) return null;

    // Prefer 720p (fast start + crisp on portrait phone/desktop), then 540p/480p, then 1080p, then anything
    const preferHost = (list: typeof candidates) =>
      list.find((c) => c.url.includes('video.fandango.com')) || list[0];

    const h720 = candidates.filter((c) => c.height >= 640 && c.height <= 760);
    if (h720.length) return preferHost(h720).url;

    const hMid = candidates.filter((c) => c.height >= 420 && c.height < 640).sort((a, b) => b.height - a.height);
    if (hMid.length) return preferHost(hMid).url;

    const h1080 = candidates.filter((c) => c.height > 760).sort((a, b) => a.bitrate - b.bitrate);
    if (h1080.length) return preferHost(h1080).url;

    return candidates.sort((a, b) => b.height - a.height)[0].url;
  }).catch(() => null);
}

/** Optional TMDB YouTube trailer lookup when TMDB_API_KEY is configured. */
async function resolveTmdbYoutubeTrailer(
  title: string,
  year: number | null,
  tmdbApiKey?: string
): Promise<string | null> {
  if (!tmdbApiKey || !title) return null;
  try {
    const q = new URLSearchParams({ api_key: tmdbApiKey, query: title });
    if (year) q.set('year', String(year));
    const searchRes = await fetchWithTimeout(`https://api.themoviedb.org/3/search/movie?${q.toString()}`, {}, 5000);
    if (!searchRes.ok) return null;
    const search = (await searchRes.json()) as { results?: Array<{ id?: number }> };
    const tmdbId = search.results?.[0]?.id;
    if (!tmdbId) return null;

    const vidRes = await fetchWithTimeout(
      `https://api.themoviedb.org/3/movie/${tmdbId}/videos?api_key=${encodeURIComponent(tmdbApiKey)}`,
      {},
      5000
    );
    if (!vidRes.ok) return null;
    const vids = (await vidRes.json()) as {
      results?: Array<{ site?: string; type?: string; key?: string; official?: boolean }>;
    };
    const yt = (vids.results ?? []).filter((v) => v.site === 'YouTube' && v.key);
    const best =
      yt.find((v) => v.type === 'Trailer' && v.official) ||
      yt.find((v) => v.type === 'Trailer') ||
      yt.find((v) => v.type === 'Teaser') ||
      yt[0];
    return best?.key ?? null;
  } catch {
    return null;
  }
}

export async function resolveTrailerAndDetail(opts: {
  movieId: string;
  title?: string;
  year?: number | null;
  knownPublicId?: string | null;
  rtUrl?: string | null;
  tmdbApiKey?: string;
}): Promise<TrailerResolution> {
  let rtId = opts.movieId.startsWith('/m/') ? opts.movieId : null;
  if (!rtId && opts.rtUrl) {
    const m = opts.rtUrl.match(/rottentomatoes\.com(\/m\/[^/?#]+)/i);
    if (m) rtId = m[1];
  }

  let publicId = opts.knownPublicId || null;
  let detail: RtRichDetail | null = null;

  if (rtId) {
    detail = await fetchRtRichDetail(rtId);
    if (detail?.trailerPublicId) {
      publicId = detail.trailerPublicId;
    }
  }

  let trailerUrl: string | null = null;
  if (publicId) {
    trailerUrl = await resolveMpxTrailerMp4(publicId);
  }

  let youtubeId: string | null = null;
  if (!trailerUrl && opts.tmdbApiKey && (opts.title || detail?.title)) {
    youtubeId = await resolveTmdbYoutubeTrailer(
      opts.title || detail?.title || '',
      opts.year ?? detail?.releaseYear ?? null,
      opts.tmdbApiKey
    );
  }

  return {
    movieId: opts.movieId,
    trailerUrl,
    youtubeId,
    posterUrl: detail?.posterUrl ?? null,
    backdropUrl: detail?.backdropUrl ?? null,
    synopsis: detail?.synopsis ?? null,
    consensus: detail?.consensus ?? null,
    director: detail?.director ?? null,
    cast: detail?.cast ?? [],
    rating: detail?.rating ?? null,
    runtimeMinutes: detail?.runtimeMinutes ?? null,
    releaseYear: detail?.releaseYear ?? null,
    genres: detail?.genres ?? [],
    availability: detail?.availability ?? null,
    durationSeconds: detail?.trailerDurationSeconds ?? null,
  };
}
