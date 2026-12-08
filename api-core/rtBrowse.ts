import { fetchWithTimeout } from './cache.js';

/**
 * Rotten Tomatoes "movies at home" browse data via RT's own JSON endpoint
 * (the one its "Load more" button uses). 30 titles per page; the cursor is just
 * base64 of the zero-based offset of the last item on the previous page, so
 * pages can be fetched in parallel. Much more reliable than the HTML ?page=N
 * pages, which 404 at random depths.
 */

export const RT_ORIGIN = 'https://www.rottentomatoes.com';
export const BROWSE_PAGE_SIZE = 30;

export const RT_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/html;q=0.9',
  'Accept-Language': 'en-US,en;q=0.9',
};

/** Display name -> RT affiliate slug. Order is the display order in the UI. */
export const STREAMING_SERVICES: { name: string; slug: string }[] = [
  { name: 'Netflix', slug: 'netflix' },
  { name: 'Hulu', slug: 'hulu' },
  { name: 'Max', slug: 'max' },
  { name: 'Disney+', slug: 'disney-plus' },
  { name: 'Prime Video', slug: 'prime-video' },
  { name: 'Apple TV+', slug: 'apple-tv-plus' },
  { name: 'Peacock', slug: 'peacock' },
  { name: 'Paramount+', slug: 'paramount-plus' },
  { name: 'Digital', slug: 'fandango' },
];

export const SERVICE_ORDER = STREAMING_SERVICES.map((s) => s.name);

export interface BrowseTile {
  id: string; // RT path, e.g. "/m/the_odyssey_2026"
  title: string;
  streamingDate: string | null; // ISO
  streamingDateLabel: string | null; // "Nov 17, 2026"
  posterUrl: string | null;
  rtUrl: string;
  criticsScore: number | null;
  criticsCertified: boolean;
  audienceScore: number | null;
  audienceCertified: boolean;
}

export interface BrowsePage {
  tiles: BrowseTile[];
  hasNextPage: boolean;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** "Streaming Nov 17, 2026" / "Jul 17, 2026" -> { iso, label } */
export function parseRtDate(raw?: string | null): { iso: string; label: string } | null {
  if (!raw) return null;
  const cleaned = raw.replace(/^Streaming\s+/i, '').replace(/\s+/g, ' ').trim();
  const m = cleaned.match(/([A-Za-z]{3,9})\s+(\d{1,2}),\s*(\d{4})/);
  if (!m) return null;
  const month = MONTHS[m[1].slice(0, 3).toLowerCase()];
  if (!month) return null;
  const iso = `${m[3]}-${String(month).padStart(2, '0')}-${String(Number(m[2])).padStart(2, '0')}`;
  return { iso, label: `${m[1].slice(0, 3)} ${Number(m[2])}, ${m[3]}` };
}

function toScore(raw: unknown): number | null {
  const n = Number(raw);
  return raw !== null && raw !== undefined && raw !== '' && Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

/** Upgrade RT's tiny 164x246 browse poster to something crisp on retina. */
function biggerPoster(uri?: string | null): string | null {
  if (!uri) return null;
  return uri.replace(/\/\d+x\d+\/v2\//, '/206x305/v2/');
}

interface CnapiItem {
  title?: string;
  mediaUrl?: string;
  posterUri?: string;
  releaseDateText?: string;
  type?: string;
  criticsScore?: { score?: string; certified?: boolean };
  audienceScore?: { score?: string; certified?: boolean };
}

export function browseUrl(filter: string, pageIndex: number): string {
  const base = `${RT_ORIGIN}/cnapi/browse/movies_at_home/${filter}`;
  if (pageIndex <= 0) return base;
  const after = btoa(String(pageIndex * BROWSE_PAGE_SIZE - 1));
  return `${base}?after=${encodeURIComponent(after)}`;
}

/** Fetch one 30-item page of an RT at-home list, e.g. filter "affiliates:netflix~sort:newest". */
export async function fetchBrowsePage(
  filter: string,
  pageIndex: number,
  opts: { timeoutMs?: number; retries?: number } = {}
): Promise<BrowsePage> {
  const { timeoutMs = 10000, retries = 1 } = opts;
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchWithTimeout(browseUrl(filter, pageIndex), { headers: RT_HEADERS }, timeoutMs);
      if (res.status === 404) return { tiles: [], hasNextPage: false };
      if (!res.ok) throw new Error(`RT browse ${filter} p${pageIndex}: HTTP ${res.status}`);
      const body = (await res.json()) as { grid?: { list?: CnapiItem[] }; pageInfo?: { hasNextPage?: boolean } };
      const tiles: BrowseTile[] = [];
      for (const item of body.grid?.list ?? []) {
        if (!item.mediaUrl || !item.title || (item.type && item.type !== 'Movie')) continue;
        const id = item.mediaUrl.replace(/^https?:\/\/[^/]+/, '').replace(/\/$/, '');
        const date = parseRtDate(item.releaseDateText);
        tiles.push({
          id,
          title: item.title.trim(),
          streamingDate: date?.iso ?? null,
          streamingDateLabel: date?.label ?? null,
          posterUrl: biggerPoster(item.posterUri),
          rtUrl: `${RT_ORIGIN}${id}`,
          criticsScore: toScore(item.criticsScore?.score),
          criticsCertified: Boolean(item.criticsScore?.certified),
          audienceScore: toScore(item.audienceScore?.score),
          audienceCertified: Boolean(item.audienceScore?.certified),
        });
      }
      return { tiles, hasNextPage: Boolean(body.pageInfo?.hasNextPage) };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}
