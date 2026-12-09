import { createD1Adapter, type D1DatabaseLike } from '../../api-core/db.js';
import { handleApiRequest } from '../../api-core/router.js';
import type { CfGeoHint } from '../../api-core/location.js';

interface PagesEnv {
  DB?: D1DatabaseLike;
  TMDB_API_KEY?: string;
  SWIPE_ADMIN_KEY?: string;
}

interface PagesContext {
  request: Request & { cf?: CfGeoHint };
  env?: PagesEnv;
  waitUntil: (promise: Promise<unknown>) => void;
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  const url = new URL(request.url);
  const isCacheable =
    request.method === 'GET' &&
    (url.pathname === '/api/showtimes' ||
      url.pathname === '/api/streaming' ||
      url.pathname === '/api/swipe/trailer');

  const cache =
    isCacheable && typeof caches !== 'undefined'
      ? (caches as unknown as { default?: Cache }).default
      : undefined;
  const cacheKey = isCacheable ? new Request(url.toString(), { method: 'GET' }) : undefined;

  if (cache && cacheKey) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return cached;
    }
  }

  const db = env?.DB ? createD1Adapter(env.DB) : null;
  const response = await handleApiRequest(request, {
    cfGeo: request.cf,
    db,
    env: {
      tmdbApiKey: env?.TMDB_API_KEY,
      adminKey: env?.SWIPE_ADMIN_KEY,
    },
  });

  if (cache && cacheKey && response.ok) {
    context.waitUntil(cache.put(cacheKey, response.clone()));
  }

  return response;
}
