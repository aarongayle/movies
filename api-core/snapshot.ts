import type { BrowseTile } from './rtBrowse.js';
import type { RtMovieMeta } from './rtMoviePage.js';

/**
 * Nightly snapshot built by scripts/build-streaming-data.ts and published to the
 * repo's `data` branch. The live API reads it and layers fresh RT data on top.
 */
export const SNAPSHOT_URL = 'https://raw.githubusercontent.com/aarongayle/movies/data/streaming.json';

export interface SnapshotMovie extends BrowseTile {
  streamingDate: string;
  streamingDateLabel: string;
  services: string[];
  meta: RtMovieMeta | null;
  metaFetchedAt: string | null;
}

export interface StreamingSnapshot {
  version: 1;
  generatedAt: string;
  /** RT "popular at home" rank by movie id (1 = most popular). */
  popular: Record<string, number>;
  movies: SnapshotMovie[];
}

export function isSnapshot(x: unknown): x is StreamingSnapshot {
  const s = x as StreamingSnapshot;
  return Boolean(s && s.version === 1 && Array.isArray(s.movies) && s.popular && typeof s.popular === 'object');
}
