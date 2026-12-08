/**
 * Builds the streaming snapshot (see api-core/snapshot.ts).
 *
 *   npx tsx scripts/build-streaming-data.ts [out.json] [--prev prev.json] [--months 36]
 *
 * 1. Pages through each service's RT "newest at home" list back `months` months.
 * 2. Records RT's "popular at home" ranking (600 deep).
 * 3. Fetches RT movie pages for size signals (review/rating counts, box office,
 *    wide vs limited). Reuses the previous snapshot's data and only refetches
 *    stale entries, so nightly runs stay light on RT.
 *
 * Runs in GitHub Actions (.github/workflows/streaming-data.yml); no Cloudflare
 * subrequest limits apply here.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { STREAMING_SERVICES, fetchBrowsePage, type BrowseTile } from '../api-core/rtBrowse.js';
import { fetchMovieMeta } from '../api-core/rtMoviePage.js';
import { POPULAR_LIST_DEPTH } from '../api-core/popularity.js';
import { SNAPSHOT_URL, isSnapshot, type SnapshotMovie, type StreamingSnapshot } from '../api-core/snapshot.js';

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const prevPath = flag('--prev');
const months = Number(flag('--months') ?? 36);
const maxMetaFetches = Number(flag('--max-fetches') ?? 800);
const outPath = args[0] ?? 'streaming.json';

const MAX_PAGES_PER_SERVICE = 150; // 4,500 titles; a safety cap only
const META_CONCURRENCY = 2;
const META_GAP_MS = 700;

const DAY = 24 * 60 * 60 * 1000;
const now = new Date();
const todayIso = new Date(now.getTime() - 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
const cutoffIso = (() => {
  const d = new Date(`${todayIso}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
})();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function pool<T>(items: T[], n: number, fn: (item: T, i: number) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i], i);
      }
    })
  );
}

async function withRetry<T>(label: string, fn: () => Promise<T>, tries = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= tries) throw err;
      console.warn(`  retry ${attempt} ${label}: ${err instanceof Error ? err.message : err}`);
      await sleep(1500 * attempt);
    }
  }
}

async function loadPrevious(): Promise<StreamingSnapshot | null> {
  try {
    const raw = prevPath
      ? readFileSync(prevPath, 'utf8')
      : await fetch(SNAPSHOT_URL).then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))));
    const parsed = JSON.parse(raw);
    return isSnapshot(parsed) ? parsed : null;
  } catch (err) {
    console.warn(`No previous snapshot (${err instanceof Error ? err.message : err}); starting fresh.`);
    return null;
  }
}

/** Page newest-first until we pass the cutoff date. */
async function collectService(slug: string): Promise<BrowseTile[]> {
  const out: BrowseTile[] = [];
  for (let page = 0; page < MAX_PAGES_PER_SERVICE; page += 3) {
    const batch = await Promise.all(
      [page, page + 1, page + 2].map((p) =>
        withRetry(`${slug} p${p}`, () => fetchBrowsePage(`affiliates:${slug}~sort:newest`, p, { retries: 0 }))
      )
    );
    let done = false;
    for (const { tiles, hasNextPage } of batch) {
      for (const t of tiles) {
        if (t.streamingDate && t.streamingDate < cutoffIso) done = true;
        else out.push(t);
      }
      if (!hasNextPage) done = true;
    }
    if (done) break;
  }
  return out;
}

async function main() {
  const started = Date.now();
  console.log(`Building streaming snapshot: ${cutoffIso} .. ${todayIso} (${months} months)`);
  const prev = await loadPrevious();
  const prevById = new Map(prev?.movies.map((m) => [m.id, m]) ?? []);

  // 1. Service lists
  const movies = new Map<string, SnapshotMovie>();
  const add = (t: BrowseTile, service: string | null) => {
    if (!t.streamingDate || !t.streamingDateLabel || t.streamingDate < cutoffIso || t.streamingDate > todayIso) return;
    let m = movies.get(t.id);
    if (!m) {
      m = { ...t, streamingDate: t.streamingDate, streamingDateLabel: t.streamingDateLabel, services: [], meta: null, metaFetchedAt: null };
      movies.set(t.id, m);
    }
    if (service && !m.services.includes(service)) m.services.push(service);
    // Earliest at-home date wins (Digital usually precedes a subscription service).
    if (t.streamingDate < m.streamingDate) {
      m.streamingDate = t.streamingDate;
      m.streamingDateLabel = t.streamingDateLabel;
    }
  };

  for (const svc of STREAMING_SERVICES) {
    const tiles = await collectService(svc.slug);
    tiles.forEach((t) => add(t, svc.name));
    console.log(`  ${svc.name.padEnd(12)} ${tiles.length} titles`);
  }

  // 2. Popularity ranking
  const popular: Record<string, number> = {};
  const pages = Math.ceil(POPULAR_LIST_DEPTH / 30);
  const popPages = new Array<BrowseTile[]>(pages);
  await pool([...Array(pages).keys()], 4, async (p) => {
    popPages[p] = (await withRetry(`popular p${p}`, () => fetchBrowsePage('sort:popular', p, { retries: 0 }))).tiles;
  });
  let rank = 0;
  for (const tile of popPages.flat()) {
    rank++;
    if (!(tile.id in popular)) popular[tile.id] = rank;
    add(tile, null); // popular titles on services we don't track still show up
  }
  console.log(`  popular      ${rank} ranked`);

  // 3. Movie-page enrichment (incremental)
  const isStale = (m: SnapshotMovie, prevM?: SnapshotMovie) => {
    if (!prevM?.metaFetchedAt || !prevM.meta) return true;
    const age = now.getTime() - Date.parse(prevM.metaFetchedAt);
    const ageOfRelease = now.getTime() - Date.parse(`${m.streamingDate}T12:00:00Z`);
    // Counts move fast right after release, then settle.
    const maxAge = ageOfRelease < 45 * DAY ? 1.5 * DAY : ageOfRelease < 180 * DAY ? 7 * DAY : 30 * DAY;
    return age > maxAge;
  };

  const toFetch: SnapshotMovie[] = [];
  for (const m of movies.values()) {
    const prevM = prevById.get(m.id);
    if (prevM?.meta) {
      m.meta = prevM.meta;
      m.metaFetchedAt = prevM.metaFetchedAt;
    }
    const worthIt = m.criticsScore !== null || m.audienceScore !== null || m.id in popular;
    if (worthIt && isStale(m, prevM)) toFetch.push(m);
  }
  // Most likely to matter first, in case we hit the cap.
  toFetch.sort((a, b) => (popular[a.id] ?? 1e6) - (popular[b.id] ?? 1e6) || b.streamingDate.localeCompare(a.streamingDate));
  const batch = toFetch.slice(0, maxMetaFetches);
  console.log(`Enriching ${batch.length} of ${toFetch.length} stale movies (${movies.size} total)…`);

  let ok = 0;
  let failed = 0;
  let blockedStreak = 0;
  let pauseUntil = 0;
  let aborted = false;

  const buildSnapshot = (): StreamingSnapshot => ({
    version: 1,
    generatedAt: new Date().toISOString(),
    popular,
    movies: [...movies.values()].sort((a, b) => b.streamingDate.localeCompare(a.streamingDate)),
  });

  // Be polite: RT's bot protection starts answering 403 if we go fast. Two
  // workers with a gap between requests, a shared long pause on any 403, and
  // give up for this run (keeping what we have) if 403s persist.
  await pool(batch, META_CONCURRENCY, async (m, i) => {
    if (aborted) return;
    const wait = pauseUntil - Date.now();
    if (wait > 0) await sleep(wait);
    if (aborted) return;
    try {
      const meta = await fetchMovieMeta(m.id);
      if (meta) {
        m.meta = meta;
        m.metaFetchedAt = new Date().toISOString();
      }
      ok++;
      blockedStreak = 0;
    } catch (err) {
      failed++;
      const msg = err instanceof Error ? err.message : String(err);
      if (/HTTP (403|429)/.test(msg)) {
        blockedStreak++;
        if (blockedStreak >= 6) {
          aborted = true;
          console.warn(`  RT keeps refusing (${msg}); stopping enrichment for this run.`);
          return;
        }
        pauseUntil = Math.max(pauseUntil, Date.now() + 90_000);
        console.warn(`  ${msg}; pausing 90s`);
      } else {
        console.warn(`  failed ${m.id}: ${msg}`);
      }
    }
    if ((i + 1) % 100 === 0) {
      console.log(`  …${i + 1}/${batch.length}`);
      writeFileSync(outPath, JSON.stringify(buildSnapshot())); // checkpoint
    }
    await sleep(META_GAP_MS + Math.random() * 300);
  });

  const snapshot = buildSnapshot();
  writeFileSync(outPath, JSON.stringify(snapshot));
  const enriched = snapshot.movies.filter((m) => m.meta).length;
  console.log(
    `Wrote ${outPath}: ${snapshot.movies.length} movies, ${enriched} enriched, ${ok} fetched, ${failed} failed${aborted ? ' (stopped early)' : ''}, ${Math.round((Date.now() - started) / 1000)}s`
  );
  if (snapshot.movies.length < 100) {
    console.error('Suspiciously few movies; refusing to publish.');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
