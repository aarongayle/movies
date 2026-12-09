import type { SwipeMovie } from './types.js';

/**
 * Fast 384-dim quantized int8 embedding math (zero dependencies, runs natively
 * on Cloudflare Workers and Node 22) + lightweight lexical theme similarity
 * for brand-new theater/streaming movies without a neural vector yet.
 */

const decodedCache = new Map<string, Float32Array>();

export function decodeInt8Embedding(b64: string): Float32Array | null {
  if (!b64) return null;
  const cached = decodedCache.get(b64);
  if (cached) return cached;
  try {
    const bin = atob(b64);
    const len = bin.length;
    if (len < 16) return null;
    const out = new Float32Array(len);
    let normSq = 0;
    for (let i = 0; i < len; i++) {
      let byte = bin.charCodeAt(i);
      if (byte > 127) byte -= 256; // unsigned -> signed int8
      out[i] = byte;
      normSq += byte * byte;
    }
    const norm = Math.sqrt(normSq) || 1;
    for (let i = 0; i < len; i++) out[i] /= norm;
    decodedCache.set(b64, out);
    return out;
  } catch {
    return null;
  }
}

export function dotProduct(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) sum += a[i] * b[i];
  return sum;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'over', 'after',
  'when', 'where', 'while', 'their', 'they', 'them', 'his', 'her', 'she', 'him',
  'who', 'whom', 'whose', 'what', 'which', 'about', 'against', 'between', 'under',
  'through', 'before', 'during', 'must', 'will', 'have', 'has', 'had', 'been',
  'being', 'are', 'was', 'were', 'not', 'but', 'all', 'one', 'two', 'three',
  'new', 'old', 'man', 'woman', 'young', 'life', 'world', 'story', 'film', 'movie',
  'finds', 'takes', 'becomes', 'tries', 'discovers', 'begins', 'turns', 'makes',
  'more', 'most', 'only', 'just', 'than', 'then', 'very', 'also', 'out', 'off',
  'back', 'down', 'own', 'way', 'day', 'time', 'years', 'year', 'its', 'you', 'your',
]);

/** Extracts high-signal plot/theme tokens from synopsis, consensus, genres & distributor. */
export function extractThemeTokens(movie: SwipeMovie): string[] {
  const raw = [
    ...(movie.genres ?? []),
    movie.distributor ?? '',
    movie.synopsis ?? '',
    movie.consensus ?? '',
  ]
    .join(' ')
    .toLowerCase();

  if (!raw.trim()) return [];
  const tokens = raw.match(/[a-z]{4,}/g) ?? [];
  const uniq = new Set<string>();
  for (const t of tokens) {
    if (!STOP_WORDS.has(t)) uniq.add(t);
  }
  return [...uniq];
}
