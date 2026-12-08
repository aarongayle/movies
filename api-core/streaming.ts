import { TTLCache, fetchWithTimeout } from './cache.js';
import type { StreamingMovie, StreamingResponse } from './types.js';

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-US,en;q=0.9',
};

const streamingCache = new TTLCache<StreamingResponse>(2 * 60 * 60 * 1000);

interface StreamingSource {
  url: string;
  service: string | null;
}

const STREAMING_SOURCES: StreamingSource[] = [
  { url: 'https://www.rottentomatoes.com/browse/movies_at_home/sort:newest?page=5', service: null },
  { url: 'https://www.rottentomatoes.com/browse/movies_at_home/critics:certified_fresh~sort:newest', service: null },
  { url: 'https://www.rottentomatoes.com/browse/movies_at_home/sort:popular', service: null },
  { url: 'https://www.rottentomatoes.com/browse/movies_at_home/affiliates:netflix~sort:newest?page=5', service: 'Netflix' },
  { url: 'https://www.rottentomatoes.com/browse/movies_at_home/affiliates:hulu~sort:newest?page=5', service: 'Hulu' },
  { url: 'https://www.rottentomatoes.com/browse/movies_at_home/affiliates:max~sort:newest?page=5', service: 'Max' },
  { url: 'https://www.rottentomatoes.com/browse/movies_at_home/affiliates:disney-plus~sort:newest', service: 'Disney+' },
  { url: 'https://www.rottentomatoes.com/browse/movies_at_home/affiliates:prime-video~sort:newest', service: 'Prime Video' },
  { url: 'https://www.rottentomatoes.com/browse/movies_at_home/affiliates:apple-tv-plus~sort:newest', service: 'Apple TV+' },
  { url: 'https://www.rottentomatoes.com/browse/movies_at_home/affiliates:peacock~sort:newest', service: 'Peacock' },
  { url: 'https://www.rottentomatoes.com/browse/movies_at_home/affiliates:paramount-plus~sort:newest', service: 'Paramount+' },
  { url: 'https://www.rottentomatoes.com/browse/movies_at_home/affiliates:fandango~sort:newest?page=5', service: 'Digital' },
];

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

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

function parsePercent(raw?: string | null): number | null {
  if (!raw) return null;
  const m = raw.match(/(\d{1,3})/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

function parseStreamingDate(raw?: string | null): { iso: string; label: string } | null {
  if (!raw) return null;
  const cleaned = decodeEntities(raw).replace(/^Streaming\s+/i, '').trim();
  const m = cleaned.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),\s*(\d{4})$/);
  if (!m) return null;
  const monthNum = MONTHS[m[1].slice(0, 3).toLowerCase()];
  const day = Number(m[2]);
  const year = Number(m[3]);
  if (!monthNum || !day || !year) return null;
  const iso = `${year}-${String(monthNum).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { iso, label: cleaned };
}

function getTodayUtcIso(): string {
  const now = new Date();
  // Use US Central offset (-6h) as safe US theatrical/streaming day boundary
  const shifted = new Date(now.getTime() - 6 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

interface ParsedTile {
  id: string;
  title: string;
  streamingDate: string;
  streamingDateLabel: string;
  posterUrl: string | null;
  rtUrl: string;
  criticsScore: number | null;
  criticsCertified: boolean;
  audienceScore: number | null;
  audienceCertified: boolean;
}

function parseBrowseHtml(html: string): ParsedTile[] {
  const results: ParsedTile[] = [];
  // Split around discovery-media-list-item blocks so we capture both the thumbnail poster and the caption link
  const chunks = html.split(/data-qa="discovery-media-list-item"/i).slice(1);

  for (const chunk of chunks) {
    const captionMatch = chunk.match(
      /<a[^>]*data-qa="discovery-media-list-item-caption"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i
    );
    if (!captionMatch) continue;

    const href = captionMatch[1];
    const inner = captionMatch[2];

    const titleMatch = inner.match(/data-qa="discovery-media-list-item-title"[^>]*>([\s\S]*?)<\/rt-text>/i);
    if (!titleMatch) continue;
    const title = decodeEntities(titleMatch[1]);
    if (!title) continue;

    const dateMatch = inner.match(/data-qa="discovery-media-list-item-start-date"[^>]*>([\s\S]*?)<\/rt-text>/i);
    const parsedDate = parseStreamingDate(dateMatch?.[1]);
    if (!parsedDate) continue;

    const criticsMatch = inner.match(/slot="criticsScore"[^>]*>([\s\S]*?)<\/rt-text>/i);
    const audienceMatch = inner.match(/slot="audienceScore"[^>]*>([\s\S]*?)<\/rt-text>/i);
    const criticsCertified = /<score-icon-critics[^>]*certified="true"/i.test(inner);
    const audienceCertified = /<score-icon-audience[^>]*certified="true"/i.test(inner);

    // Poster lives before the caption link inside the same tile chunk
    const beforeCaption = chunk.slice(0, captionMatch.index ?? 0);
    const posterMatch =
      beforeCaption.match(/<rt-img[^>]*class="posterImage"[^>]*src="([^"]+)"/i) ||
      beforeCaption.match(/<rt-img[^>]*src="([^"]+)"[^>]*class="posterImage"/i) ||
      beforeCaption.match(/<rt-img[^>]*slot="thumbnail"[^>]*src="([^"]+)"/i) ||
      beforeCaption.match(/<rt-img[^>]*src="([^"]+)"/i);

    const rtUrl = href.startsWith('http') ? href : `https://www.rottentomatoes.com${href}`;
    const slug = href.replace(/^https?:\/\/[^/]+/, '').replace(/\/$/, '');

    results.push({
      id: slug,
      title,
      streamingDate: parsedDate.iso,
      streamingDateLabel: parsedDate.label,
      posterUrl: posterMatch?.[1] || null,
      rtUrl,
      criticsScore: parsePercent(criticsMatch?.[1]),
      criticsCertified,
      audienceScore: parsePercent(audienceMatch?.[1]),
      audienceCertified,
    });
  }

  return results;
}

export async function getStreamingMovies(): Promise<StreamingResponse> {
  return streamingCache.getOrLoad('streaming_all', async () => {
    const today = getTodayUtcIso();

    const settled = await Promise.allSettled(
      STREAMING_SOURCES.map(async (src) => {
        // RT 404s when ?page=N exceeds what a feed offers (e.g. Hulu and
        // Fandango at Home currently top out at page 4), so step down a page
        // at a time. Capped to stay well under the Workers subrequest limit.
        let url = src.url;
        for (let attempt = 0; attempt < 4; attempt++) {
          const res = await fetchWithTimeout(url, { headers: BROWSER_HEADERS }, 10000);
          if (res.ok) {
            const html = await res.text();
            return { service: src.service, tiles: parseBrowseHtml(html) };
          }
          const page = Number(new URL(url).searchParams.get('page') ?? '1');
          if (res.status !== 404 || page <= 1) break;
          url = url.replace(/([?&]page=)\d+/, `$1${page - 1}`);
        }
        return { service: src.service, tiles: [] as ParsedTile[] };
      })
    );

    const movieMap = new Map<string, StreamingMovie>();
    const allServices = new Set<string>();

    for (const outcome of settled) {
      if (outcome.status !== 'fulfilled') continue;
      const { service, tiles } = outcome.value;

      for (const tile of tiles) {
        // Only include movies that have already started streaming (on or before today)
        if (tile.streamingDate > today) continue;

        const existing = movieMap.get(tile.id);
        if (existing) {
          if (service && !existing.services.includes(service)) {
            existing.services.push(service);
            allServices.add(service);
          }
          if (existing.criticsScore === null && tile.criticsScore !== null) {
            existing.criticsScore = tile.criticsScore;
            existing.criticsCertified = tile.criticsCertified;
          }
          if (existing.audienceScore === null && tile.audienceScore !== null) {
            existing.audienceScore = tile.audienceScore;
            existing.audienceCertified = tile.audienceCertified;
          }
          if (!existing.posterUrl && tile.posterUrl) {
            existing.posterUrl = tile.posterUrl;
          }
        } else {
          const services: string[] = [];
          if (service) {
            services.push(service);
            allServices.add(service);
          }
          movieMap.set(tile.id, {
            id: tile.id,
            title: tile.title,
            streamingDate: tile.streamingDate,
            streamingDateLabel: tile.streamingDateLabel,
            posterUrl: tile.posterUrl,
            rtUrl: tile.rtUrl,
            criticsScore: tile.criticsScore,
            criticsCertified: tile.criticsCertified,
            audienceScore: tile.audienceScore,
            audienceCertified: tile.audienceCertified,
            services,
          });
        }
      }
    }

    const serviceOrder = [
      'Netflix',
      'Hulu',
      'Max',
      'Disney+',
      'Prime Video',
      'Apple TV+',
      'Peacock',
      'Paramount+',
      'Digital',
    ];

    const movies = [...movieMap.values()];
    for (const m of movies) {
      m.services.sort((a, b) => serviceOrder.indexOf(a) - serviceOrder.indexOf(b));
    }

    // Sort newest streaming first by default
    movies.sort((a, b) => {
      if (b.streamingDate !== a.streamingDate) {
        return b.streamingDate.localeCompare(a.streamingDate);
      }
      return (b.criticsScore ?? -1) - (a.criticsScore ?? -1);
    });

    const orderedServices = serviceOrder.filter((s) => allServices.has(s));

    return {
      today,
      fetchedAt: new Date().toISOString(),
      services: orderedServices,
      movies,
    };
  });
}
