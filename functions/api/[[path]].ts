import { createD1Adapter, type D1DatabaseLike } from '../../api-core/db.js';
import { handleApiRequest } from '../../api-core/router.js';
import type { CfGeoHint } from '../../api-core/location.js';

interface PagesEnv {
  DB?: D1DatabaseLike;
  TMDB_API_KEY?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  ADMIN_EMAILS?: string;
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
      cfAccessTeamDomain: env?.CF_ACCESS_TEAM_DOMAIN || 'white-waterfall-d54a.cloudflareaccess.com',
      cfAccessAud:
        env?.CF_ACCESS_AUD || '476904266b049247a5be126aa2dfdd5bc3753e02c88fc54a8cad98bb214d94f1',
      adminEmails: env?.ADMIN_EMAILS || 'wyliga@gmail.com',
    },
  });

  if (cache && cacheKey && response.ok) {
    context.waitUntil(cache.put(cacheKey, response.clone()));
  }

  return response;
}
