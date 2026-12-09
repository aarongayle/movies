/**
 * Cryptographic verification of Cloudflare Access JWTs (Google federated login).
 * Uses Web Crypto API (works natively in Cloudflare Pages Functions and Node 22).
 */

export interface VerifiedGoogleUser {
  email: string;
  sub: string;
  defaultName: string;
}

export interface CfAccessConfig {
  teamDomain?: string; // e.g. "white-waterfall-d54a.cloudflareaccess.com"
  aud?: string; // Cloudflare Access Application AUD tag
  devEmail?: string; // Local dev only when teamDomain/aud are not configured
}

interface JwkKey extends JsonWebKey {
  kid?: string;
}

interface JwksCacheEntry {
  keys: JwkKey[];
  fetchedAt: number;
}

const jwksCache = new Map<string, JwksCacheEntry>();
const JWKS_TTL_MS = 60 * 60 * 1000;

function base64UrlToUint8Array(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function decodeJwtPart<T>(part: string): T | null {
  try {
    const bytes = base64UrlToUint8Array(part);
    const text = new TextDecoder().decode(bytes);
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

export function extractCookie(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function extractAccessJwt(request: Request): string | null {
  const headerJwt = request.headers.get('cf-access-jwt-assertion')?.trim();
  if (headerJwt) return headerJwt;
  return extractCookie(request.headers.get('cookie'), 'CF_Authorization');
}

async function getJwks(teamDomain: string, forceRefresh = false): Promise<JwkKey[]> {
  const cached = jwksCache.get(teamDomain);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < JWKS_TTL_MS) {
    return cached.keys;
  }
  const url = `https://${teamDomain}/cdn-cgi/access/certs`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Failed to fetch Cloudflare Access certs (${res.status})`);
  const body = (await res.json()) as { keys?: JwkKey[] };
  const keys = Array.isArray(body.keys) ? body.keys : [];
  jwksCache.set(teamDomain, { keys, fetchedAt: Date.now() });
  return keys;
}

export function defaultDisplayNameFromEmail(email: string): string {
  const local = email.split('@')[0] || 'Movie Fan';
  const cleaned = local
    .replace(/[._+-]+/g, ' ')
    .replace(/\d+$/g, '')
    .trim();
  const base = cleaned || local;
  return base
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.slice(0, 1).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ')
    .slice(0, 40);
}

export async function verifyCloudflareAccessRequest(
  request: Request,
  config: CfAccessConfig
): Promise<VerifiedGoogleUser | null> {
  // Local dev convenience only when CF Access is not configured
  if (!config.teamDomain || !config.aud) {
    const devHeader = request.headers.get('x-dev-email')?.trim().toLowerCase();
    const email = devHeader || config.devEmail?.trim().toLowerCase();
    if (!email || !email.includes('@')) return null;
    return {
      email,
      sub: `dev:${email}`,
      defaultName: defaultDisplayNameFromEmail(email),
    };
  }

  const jwt = extractAccessJwt(request);
  if (!jwt) return null;

  const segments = jwt.split('.');
  if (segments.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = segments;

  const header = decodeJwtPart<{ alg?: string; kid?: string }>(headerB64);
  const payload = decodeJwtPart<{
    aud?: string[] | string;
    email?: string;
    sub?: string;
    iss?: string;
    exp?: number;
    nbf?: number;
    name?: string;
  }>(payloadB64);

  if (!header || !payload || header.alg !== 'RS256' || !header.kid) return null;

  const now = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= now - 30) return null;
  if (payload.nbf && payload.nbf > now + 60) return null;

  const expectedIss = `https://${config.teamDomain}`;
  if (payload.iss !== expectedIss) return null;

  const audList = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
  if (!audList.includes(config.aud)) return null;

  const email = (payload.email || '').trim().toLowerCase();
  if (!email || !email.includes('@')) return null;

  // Find signing key (refresh once if key rotated)
  let keys = await getJwks(config.teamDomain, false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await getJwks(config.teamDomain, true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) return null;

  try {
    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const data = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const sig = base64UrlToUint8Array(sigB64);
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      sig.buffer as ArrayBuffer,
      data
    );
    if (!valid) return null;
  } catch {
    return null;
  }

  return {
    email,
    sub: payload.sub || email,
    defaultName: payload.name?.trim() || defaultDisplayNameFromEmail(email),
  };
}
