import type { DbAdapter } from './db.js';
import { DEFAULT_ZIP, detectLocationByIp, isValidUsZip, lookupZip, type CfGeoHint } from './location.js';
import { getShowtimesForZip, getTodayLocalDate } from './showtimes.js';
import { getStreamingMovies } from './streaming.js';
import { handleSwipeRequest, type SwipeApiEnv } from './swipeApi.js';

export interface ApiContext {
  cfGeo?: CfGeoHint;
  db?: DbAdapter | null;
  env?: SwipeApiEnv;
}

function jsonResponse(body: unknown, status = 200, cacheControl?: string): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
  };
  if (cacheControl) {
    headers['Cache-Control'] = cacheControl;
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export async function handleApiRequest(
  request: Request,
  cfGeoOrCtx?: CfGeoHint | ApiContext
): Promise<Response> {
  const ctx: ApiContext =
    cfGeoOrCtx && ('db' in cfGeoOrCtx || 'cfGeo' in cfGeoOrCtx || 'env' in cfGeoOrCtx)
      ? (cfGeoOrCtx as ApiContext)
      : { cfGeo: cfGeoOrCtx as CfGeoHint | undefined };
  const cfGeo = ctx.cfGeo;

  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '');

  if (pathname.startsWith('/api/swipe/')) {
    try {
      return await handleSwipeRequest(request, pathname, ctx.db ?? null, ctx.env ?? {});
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Swipe API error' },
        500
      );
    }
  }

  if (request.method !== 'GET') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  if (pathname === '/api/health') {
    return jsonResponse({ ok: true, app: 'movies', defaultZip: DEFAULT_ZIP, today: getTodayLocalDate() });
  }

  if (pathname === '/api/location/ip') {
    try {
      const clientIp =
        request.headers.get('cf-connecting-ip') ||
        request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
        undefined;
      const location = await detectLocationByIp(clientIp, cfGeo);
      return jsonResponse(location, 200, 'private, max-age=300');
    } catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : 'Failed to detect location' }, 500);
    }
  }

  const zipMatch = pathname.match(/^\/api\/location\/zip\/([^/]+)$/);
  if (zipMatch) {
    try {
      const zip = decodeURIComponent(zipMatch[1]);
      if (!isValidUsZip(zip)) {
        return jsonResponse({ error: 'Please enter a valid 5-digit US ZIP code.' }, 400);
      }
      const location = await lookupZip(zip, 'zip');
      return jsonResponse(location, 200, 'public, max-age=86400');
    } catch (err) {
      return jsonResponse({ error: err instanceof Error ? err.message : 'ZIP code not found' }, 404);
    }
  }

  if (pathname === '/api/showtimes') {
    try {
      const zipParam = (url.searchParams.get('zip') || '').trim();
      const dateParam = (url.searchParams.get('date') || '').trim() || getTodayLocalDate();
      const useIp = url.searchParams.get('auto') === '1';

      let zip = DEFAULT_ZIP;
      let source: 'zip' | 'ip' | 'default' = 'default';

      if (zipParam) {
        if (!isValidUsZip(zipParam)) {
          return jsonResponse({ error: 'Please enter a valid 5-digit US ZIP code.' }, 400);
        }
        zip = zipParam;
        source = zip === DEFAULT_ZIP ? 'default' : 'zip';
      } else if (useIp) {
        const clientIp =
          request.headers.get('cf-connecting-ip') ||
          request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
          undefined;
        const loc = await detectLocationByIp(clientIp, cfGeo);
        zip = loc.zip;
        source = loc.source;
      }

      const data = await getShowtimesForZip(zip, dateParam, source);
      return jsonResponse(data, 200, 'public, max-age=300, s-maxage=600');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load showtimes';
      const status = message.includes('not found') || message.includes('Invalid') ? 400 : 502;
      return jsonResponse({ error: message }, status);
    }
  }

  if (pathname === '/api/streaming') {
    try {
      const data = await getStreamingMovies();
      return jsonResponse(data, 200, 'public, max-age=600, s-maxage=3600');
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Failed to load streaming releases' },
        502
      );
    }
  }

  return jsonResponse({ error: 'Not found' }, 404);
}
