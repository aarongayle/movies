/**
 * Protected by Cloudflare Access (Google Identity Provider).
 * After Google sign-in succeeds, Cloudflare sets the `CF_Authorization` cookie
 * on movies.gayle.dev and invokes this route, which redirects straight back into Swipe.
 */

export async function onRequest(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
  const rawNext = url.searchParams.get('next') || '/?tab=swipe';
  // Prevent open redirects: only allow same-origin relative paths
  const safeNext = rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/?tab=swipe';
  return Response.redirect(new URL(safeNext, url.origin).toString(), 302);
}
