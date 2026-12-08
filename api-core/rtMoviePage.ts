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
  };
}

export async function fetchMovieMeta(id: string, timeoutMs = 15000): Promise<RtMovieMeta | null> {
  const res = await fetchWithTimeout(`${RT_ORIGIN}${id}`, { headers: RT_HEADERS }, timeoutMs);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`RT ${id}: HTTP ${res.status}`);
  return parseMoviePage(await res.text());
}
