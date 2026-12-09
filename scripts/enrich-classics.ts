/**
 * Enriches the built-in All-Time Greats catalog (api-core/allTimeClassics.ts)
 * with verified Rotten Tomatoes high-res posters, trailer MPX publicIds,
 * critics consensus, and current subscription vs rent/buy availability.
 *
 * Usage: npx tsx scripts/enrich-classics.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLASSIC_SEEDS } from '../api-core/allTimeClassics.js';
import { fetchRtRichDetail } from '../api-core/rtTrailer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, '../api-core/classicsEnriched.json');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  let existing: Record<string, Record<string, unknown>> = {};
  try {
    existing = JSON.parse(readFileSync(OUT_PATH, 'utf8'));
  } catch {
    existing = {};
  }

  const refreshAll = process.argv.includes('--refresh');
  const queue = CLASSIC_SEEDS.filter((s) => refreshAll || !existing[s.id]?.posterUrl);
  console.log(`Enriching ${queue.length} of ${CLASSIC_SEEDS.length} classic movies...`);

  let ok = 0;
  let failed = 0;
  let next = 0;
  const concurrency = 4;

  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (next < queue.length) {
        const seed = queue[next++];
        try {
          const detail = await fetchRtRichDetail(seed.id, 10000);
          if (detail && (detail.posterUrl || detail.trailerPublicId)) {
            existing[seed.id] = {
              posterUrl: detail.posterUrl,
              backdropUrl: detail.backdropUrl,
              trailerPublicId: detail.trailerPublicId,
              synopsis: detail.synopsis || seed.synopsis,
              consensus: detail.consensus,
              freeStreaming: detail.availability.freeStreaming,
              paidStreaming: detail.availability.paidStreaming,
              criticsScore: detail.criticsScore ?? seed.criticsScore,
              audienceScore: detail.audienceScore ?? seed.audienceScore,
              director: detail.director || seed.director,
              cast: detail.cast.length ? detail.cast : seed.cast,
              genres: detail.genres.length ? detail.genres : seed.genres,
            };
            ok++;
            if (ok % 15 === 0) {
              writeFileSync(OUT_PATH, JSON.stringify(existing, null, 2));
              console.log(`  checkpoint: ${ok}/${queue.length} enriched`);
            }
          } else {
            failed++;
            console.warn(`  miss: ${seed.id} (${seed.title})`);
          }
        } catch (err) {
          failed++;
          console.warn(`  fail: ${seed.id}: ${err instanceof Error ? err.message : err}`);
        }
        await sleep(320);
      }
    })
  );

  writeFileSync(OUT_PATH, JSON.stringify(existing, null, 2));
  console.log(`Done! Enriched ${ok}, failed ${failed}. Total in file: ${Object.keys(existing).length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
