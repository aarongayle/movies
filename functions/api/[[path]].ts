import { handleApiRequest } from '../../api-core/router.js';
import type { CfGeoHint } from '../../api-core/location.js';

interface PagesContext {
  request: Request & { cf?: CfGeoHint };
  waitUntil: (promise: Promise<unknown>) => void;
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request } = context;
  const url = new URL(request.url);
  const isCacheable =
    request.method === 'GET' &&
    (url.pathname === '/api/showtimes' || url.pathname === '/api/streaming');

  const cache = isCacheable && typeof caches !== 'undefined' ? (caches as unknown as { default?: Cache }).default : undefined;
  const cacheKey = isCacheable ? new Request(url.toString(), { method: 'GET' }) : undefined;

  if (cache && cacheKey) {
    const cached = await cache.match(cacheKey);
    if (cached) {
      return cached;
    }
  }

  const response = await handleApiRequest(request, request.cf);

  if (cache && cacheKey && response.ok) {
    context.waitUntil(cache.put(cacheKey, response.clone()));
  }

  return response;
}
