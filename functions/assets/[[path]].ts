/**
 * Prevents Cloudflare Pages' SPA fallback from serving index.html (200 text/html)
 * when a browser requests a hashed JS/CSS asset from a previous deployment.
 */
export async function onRequest(context: { next: () => Promise<Response> }): Promise<Response> {
  const res = await context.next();
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('text/html')) {
    return new Response('Asset not found', {
      status: 404,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
  return res;
}
