/**
 * Clears Cloudflare Access auth cookie and redirects through Cloudflare Access logout.
 */

export async function onRequest(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url);
  const headers = new Headers({
    Location: `${url.origin}/cdn-cgi/access/logout`,
  });
  headers.append(
    'Set-Cookie',
    'CF_Authorization=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax'
  );
  return new Response(null, { status: 302, headers });
}
