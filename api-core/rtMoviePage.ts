import { RT_HEADERS, RT_ORIGIN, parseRtDate } from './rtBrowse.js';
import { fetchWithTimeout } from './cache.js';

/** "How big is this movie" signals scraped from an RT movie page. */
export interface RtMovieMeta {
  criticReviewCount: number | null;
  /** Lower bound of RT's banded audience count ("25,000+ Verified Ratings" -> 25000). */
  audienceRatingCount: number | null;
  /** Verified ratings require a ticket purchase, i.e. a real theatrical run. */
  audienceVerified: boolean;
  boxOfficeUsd: number | null;
  theatricalRelease: 'wide' | 'limited' | null;
  theatricalDate: string | null; // ISO
  distributor: string | null;
  genres: string[];
  // Extended taste-learning metadata (populated incrementally by nightly snapshot)
  director?: string | null;
  cast?: string[];
  runtimeMinutes?: number | null;
  rating?: string | null;
  language?: string | null;
  synopsis?: string | null;
  consensus?: string | null;
  trailerPublicId?: string | null;
}

function decode(str: string): string {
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

/** "$624.9M" -> 624900000, "$850K" -> 850000, "$1.2B" -> 1.2e9 */
export function parseMoney(raw?: string | null): number | null {
  if (!raw) return null;
  const m = raw.replace(/,/g, '').match(/\$\s*([\d.]+)\s*([KMB])?/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n)) return null;
  const mult = { K: 1e3, M: 1e6, B: 1e9 }[(m[2] || '').toUpperCase() as 'K' | 'M' | 'B'] ?? 1;
  return Math.round(n * mult);
}

/** "25,000+ Verified Ratings" -> { count: 25000, verified: true } */
export function parseBandedCount(raw?: string | null): { count: number | null; verified: boolean } {
  if (!raw) return { count: null, verified: false };
  const m = raw.replace(/,/g, '').match(/(\d+)/);
  return { count: m ? Number(m[1]) : null, verified: /verified/i.test(raw) };
}

/** Label -> plain-text value for the "Movie Info" key/value list. */
function parseInfoItems(html: string): Map<string, string> {
  const items = new Map<string, string>();
  const re = /data-qa="item-label"[^>]*>([\s\S]*?)<\/rt-text>[\s\S]*?<dd[^>]*data-qa="item-value-group"[^>]*>([\s\S]*?)<\/dd>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const label = decode(m[1]);
    if (label && !items.has(label)) items.set(label, decode(m[2]).replace(/\s+,/g, ','));
  }
  return items;
}

export function parseMoviePage(html: string): RtMovieMeta {
  let criticReviewCount: number | null = null;
  let audience = { count: null as number | null, verified: false };

  const sc = html.match(/<script[^>]*id="media-scorecard-json"[^>]*>([\s\S]*?)<\/script>/i);
  if (sc) {
    try {
      const data = JSON.parse(sc[1]) as {
        criticsScore?: { reviewCount?: number | string };
        audienceScore?: { bandedRatingCount?: string };
      };
      const rc = Number(data.criticsScore?.reviewCount);
      criticReviewCount = Number.isFinite(rc) && rc > 0 ? rc : null;
      audience = parseBandedCount(data.audienceScore?.bandedRatingCount);
    } catch {
      /* ignore malformed scorecard */
    }
  }

  const info = parseInfoItems(html);
  const theaters = info.get('Release Date (Theaters)') ?? null;
  const theatricalDate = parseRtDate(theaters)?.iso ?? null;
  const theatricalRelease = theaters
    ? /\bwide\b/i.test(theaters)
      ? 'wide'
      : /\blimited\b/i.test(theaters)
        ? 'limited'
        : null
    : null;

  // Extract extended taste-learning features from the exact same RT HTML page
  let director: string | null = info.get('Director')?.split(',')[0].trim() || null;
  const wtw = html.match(/<script[^>]*id="where-to-watch-json"[^>]*>([\s\S]*?)<\/script>/i);
  if (!director && wtw) {
    try {
      const parsed = JSON.parse(wtw[1]) as { director?: string };
      if (parsed.director) director = parsed.director.trim();
    } catch {
      /* ignore */
    }
  }

  let runtimeMinutes: number | null = null;
  let rating: string | null = null;
  let trailerPublicId: string | null = null;
  const hero = html.match(/<script[^>]*id="media-hero-json"[^>]*>([\s\S]*?)<\/script>/i);
  if (hero) {
    try {
      const parsed = JSON.parse(hero[1]) as {
        content?: { metadataProps?: string[]; primaryVideo?: { publicId?: string } };
      };
      trailerPublicId = parsed.content?.primaryVideo?.publicId || null;
      for (const prop of parsed.content?.metadataProps ?? []) {
        const t = prop.trim();
        if (/^(G|PG|PG-13|R|NC-17|NR|TV-[A-Z0-9-]+)$/i.test(t)) rating = t;
        else if (/\d+\s*[hm]/i.test(t)) {
          const h = t.match(/(\d+)\s*h/i);
          const m = t.match(/(\d+)\s*m/i);
          const tot = (h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0);
          if (tot > 0) runtimeMinutes = tot;
        }
      }
    } catch {
      /* ignore */
    }
  }

  const cast: string[] = [];
  const castRe = /data-qa="person-name"[^>]*>([\s\S]*?)<\/(?:p|rt-text|span)>/gi;
  let cm: RegExpExecArray | null;
  while ((cm = castRe.exec(html)) && cast.length < 5) {
    const name = decode(cm[1]);
    if (name && name !== director && !cast.includes(name)) cast.push(name);
  }

  let synopsis: string | null = null;
  const synM =
    html.match(/slot="description"[^>]*>[\s\S]*?<rt-text[^>]*slot="content"[^>]*>([\s\S]*?)<\/rt-text>/i) ||
    html.match(/data-qa="synopsis-value"[^>]*>([\s\S]*?)<\/p>/i);
  if (synM) {
    const cleaned = decode(synM[1]);
    if (cleaned.length > 20) synopsis = cleaned;
  }

  let consensus: string | null = null;
  const conM =
    html.match(/<p[^>]*slot="criticsConsensus"[^>]*>([\s\S]*?)<\/p>/i) ||
    html.match(/id="critics-consensus"[^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i);
  if (conM) {
    const cleaned = decode(conM[1]);
    if (cleaned.length > 10) consensus = cleaned;
  }

  return {
    criticReviewCount,
    audienceRatingCount: audience.count,
    audienceVerified: audience.verified,
    boxOfficeUsd: parseMoney(info.get('Box Office (Gross USA)')),
    theatricalRelease,
    theatricalDate,
    distributor: info.get('Distributor')?.split(',')[0].trim() || null,
    genres: (info.get('Genre') ?? '')
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean),
    director,
    cast,
    runtimeMinutes,
    rating,
    language: info.get('Original Language')?.split(',')[0].trim() || null,
    synopsis,
    consensus,
    trailerPublicId,
  };
}

export async function fetchMovieMeta(id: string, timeoutMs = 15000): Promise<RtMovieMeta | null> {
  const res = await fetchWithTimeout(`${RT_ORIGIN}${id}`, { headers: RT_HEADERS }, timeoutMs);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`RT ${id}: HTTP ${res.status}`);
  return parseMoviePage(await res.text());
}
