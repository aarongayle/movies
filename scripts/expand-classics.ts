/**
 * Expands and enriches the All-Time Greats catalog (~320+ movies) from Rotten Tomatoes,
 * and computes 384-dim quantized int8 neural embeddings via Cloudflare Workers AI
 * (@cf/baai/bge-small-en-v1.5) for semantic vibe matching.
 *
 * Usage:
 *   set -a; . ~/dev/.env; set +a
 *   npx tsx scripts/expand-classics.ts
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLASSIC_SEEDS } from '../api-core/allTimeClassics.js';
import { CLASSICS_ENRICHED, type ClassicEnrichedEntry } from '../api-core/classicsEnriched.js';
import { RT_HEADERS, RT_ORIGIN } from '../api-core/rtBrowse.js';
import { fetchRtRichDetail } from '../api-core/rtTrailer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENRICHED_OUT = path.resolve(__dirname, '../api-core/classicsEnriched.ts');
const EMBEDDINGS_OUT = path.resolve(__dirname, '../api-core/classicsEmbeddings.ts');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const EXTRA_CLASSICS: Array<{ title: string; year: number; pop?: number }> = [
  // Sci-Fi & Mind-Benders
  { title: 'Blade Runner', year: 1982, pop: 91 },
  { title: 'District 9', year: 2009, pop: 89 },
  { title: 'Looper', year: 2012, pop: 86 },
  { title: 'Minority Report', year: 2002, pop: 89 },
  { title: 'Gattaca', year: 1997, pop: 86 },
  { title: 'Moon', year: 2009, pop: 84 },
  { title: 'Annihilation', year: 2018, pop: 86 },
  { title: '12 Monkeys', year: 1995, pop: 86 },
  { title: 'Snowpiercer', year: 2013, pop: 86 },
  { title: 'Akira', year: 1988, pop: 87 },
  { title: 'Ghost in the Shell', year: 1995, pop: 85 },
  { title: 'Aliens', year: 1986, pop: 92 },
  { title: 'The Fifth Element', year: 1997, pop: 89 },
  { title: 'Starship Troopers', year: 1997, pop: 86 },
  { title: 'Contact', year: 1997, pop: 85 },
  { title: 'Predator', year: 1987, pop: 89 },
  { title: 'Close Encounters of the Third Kind', year: 1977, pop: 87 },
  { title: 'E.T. the Extra-Terrestrial', year: 1982, pop: 93 },
  { title: 'Gravity', year: 2013, pop: 89 },
  { title: 'RoboCop', year: 1987, pop: 87 },
  { title: 'Total Recall', year: 1990, pop: 87 },
  { title: 'Dredd', year: 2012, pop: 85 },
  { title: 'Upgrade', year: 2018, pop: 83 },
  { title: 'Coherence', year: 2013, pop: 82 },
  { title: 'Donnie Darko', year: 2001, pop: 88 },
  { title: 'Source Code', year: 2011, pop: 84 },
  { title: 'A Clockwork Orange', year: 1971, pop: 88 },
  { title: 'Dunkirk', year: 2017, pop: 90 },
  { title: 'Batman Begins', year: 2005, pop: 92 },
  { title: 'The Dark Knight Rises', year: 2012, pop: 92 },

  // Crime, Heists & Thrillers
  { title: 'The Godfather Part II', year: 1974, pop: 96 },
  { title: 'Casino', year: 1995, pop: 90 },
  { title: 'The Usual Suspects', year: 1995, pop: 91 },
  { title: 'L.A. Confidential', year: 1997, pop: 89 },
  { title: 'Collateral', year: 2004, pop: 87 },
  { title: 'Training Day', year: 2001, pop: 89 },
  { title: 'Inside Man', year: 2006, pop: 87 },
  { title: 'The Town', year: 2010, pop: 88 },
  { title: 'Hell or High Water', year: 2016, pop: 87 },
  { title: 'Wind River', year: 2017, pop: 86 },
  { title: 'Green Room', year: 2015, pop: 83 },
  { title: 'Good Time', year: 2017, pop: 84 },
  { title: 'Mystic River', year: 2003, pop: 87 },
  { title: 'The Girl with the Dragon Tattoo', year: 2011, pop: 88 },
  { title: 'Black Swan', year: 2010, pop: 89 },
  { title: 'Requiem for a Dream', year: 2000, pop: 88 },
  { title: 'The Handmaiden', year: 2016, pop: 85 },
  { title: 'Decision to Leave', year: 2022, pop: 82 },
  { title: 'A History of Violence', year: 2005, pop: 84 },
  { title: 'Eastern Promises', year: 2007, pop: 84 },
  { title: 'Primal Fear', year: 1996, pop: 85 },
  { title: 'The Fugitive', year: 1993, pop: 89 },
  { title: 'Speed', year: 1994, pop: 89 },
  { title: 'Point Break', year: 1991, pop: 87 },
  { title: 'Logan Lucky', year: 2017, pop: 84 },
  { title: 'Snatch', year: 2000, pop: 90 },
  { title: 'Lock, Stock and Two Smoking Barrels', year: 1998, pop: 87 },
  { title: 'In Bruges', year: 2008, pop: 88 },
  { title: 'Three Billboards Outside Ebbing, Missouri', year: 2017, pop: 88 },
  { title: 'True Romance', year: 1993, pop: 87 },
  { title: 'Kill Bill: Vol. 1', year: 2003, pop: 92 },
  { title: 'Kill Bill: Vol. 2', year: 2004, pop: 90 },
  { title: 'Once Upon a Time in Hollywood', year: 2019, pop: 92 },
  { title: 'Jackie Brown', year: 1997, pop: 86 },
  { title: 'Psycho', year: 1960, pop: 91 },
  { title: 'Vertigo', year: 1958, pop: 89 },
  { title: 'North by Northwest', year: 1959, pop: 88 },
  { title: 'Double Indemnity', year: 1944, pop: 84 },
  { title: 'Dog Day Afternoon', year: 1975, pop: 87 },
  { title: 'Scarface', year: 1983, pop: 92 },
  { title: 'The Untouchables', year: 1987, pop: 88 },
  { title: 'American Gangster', year: 2007, pop: 88 },
  { title: 'Michael Clayton', year: 2007, pop: 85 },
  { title: 'The Lives of Others', year: 2006, pop: 86 },
  { title: 'Incendies', year: 2010, pop: 84 },

  // Drama, Biopics & Prestige
  { title: 'One Flew Over the Cuckoo\'s Nest', year: 1975, pop: 92 },
  { title: 'All the President\'s Men', year: 1976, pop: 86 },
  { title: 'Raging Bull', year: 1980, pop: 88 },
  { title: 'Full Metal Jacket', year: 1987, pop: 90 },
  { title: 'Lawrence of Arabia', year: 1962, pop: 88 },
  { title: 'Paths of Glory', year: 1957, pop: 84 },
  { title: '12 Years a Slave', year: 2013, pop: 89 },
  { title: 'Manchester by the Sea', year: 2016, pop: 87 },
  { title: 'Marriage Story', year: 2019, pop: 87 },
  { title: 'Room', year: 2015, pop: 86 },
  { title: 'Birdman', year: 2014, pop: 87 },
  { title: 'The Revenant', year: 2015, pop: 91 },
  { title: 'The Wrestler', year: 2008, pop: 85 },
  { title: 'Warrior', year: 2011, pop: 87 },
  { title: 'Rocky', year: 1976, pop: 93 },
  { title: 'Creed', year: 2015, pop: 89 },
  { title: 'Rush', year: 2013, pop: 87 },
  { title: 'Remember the Titans', year: 2000, pop: 89 },
  { title: 'Slumdog Millionaire', year: 2008, pop: 89 },
  { title: 'Life of Pi', year: 2012, pop: 88 },
  { title: 'Sound of Metal', year: 2020, pop: 85 },
  { title: 'Killers of the Flower Moon', year: 2023, pop: 90 },
  { title: 'The Zone of Interest', year: 2023, pop: 85 },
  { title: 'Minari', year: 2020, pop: 84 },
  { title: 'The Father', year: 2020, pop: 85 },
  { title: 'Promising Young Woman', year: 2020, pop: 86 },
  { title: 'Jojo Rabbit', year: 2019, pop: 89 },
  { title: 'Boogie Nights', year: 1997, pop: 88 },
  { title: 'Phantom Thread', year: 2017, pop: 84 },
  { title: 'Inside Llewyn Davis', year: 2013, pop: 84 },
  { title: 'True Grit', year: 2010, pop: 88 },
  { title: 'A Beautiful Mind', year: 2001, pop: 90 },
  { title: 'The Imitation Game', year: 2014, pop: 90 },
  { title: 'The King\'s Speech', year: 2010, pop: 88 },
  { title: 'Argo', year: 2012, pop: 89 },
  { title: 'Zero Dark Thirty', year: 2012, pop: 86 },
  { title: 'The Hurt Locker', year: 2008, pop: 87 },
  { title: 'American History X', year: 1998, pop: 90 },
  { title: 'Cinema Paradiso', year: 1988, pop: 86 },
  { title: 'Life Is Beautiful', year: 1997, pop: 89 },
  { title: 'The Intouchables', year: 2011, pop: 89 },
  { title: 'Another Round', year: 2020, pop: 85 },
  { title: 'The Worst Person in the World', year: 2021, pop: 84 },
  { title: 'Drive My Car', year: 2021, pop: 83 },
  { title: 'Seven Samurai', year: 1954, pop: 88 },

  // Action, Adventure & Epics
  { title: 'The Lord of the Rings: The Two Towers', year: 2002, pop: 96 },
  { title: 'The Lord of the Rings: The Return of the King', year: 2003, pop: 97 },
  { title: 'Star Wars: Episode IV - A New Hope', year: 1977, pop: 97 },
  { title: 'Star Wars: Episode V - The Empire Strikes Back', year: 1980, pop: 97 },
  { title: 'Rogue One: A Star Wars Story', year: 2016, pop: 93 },
  { title: 'Indiana Jones and the Last Crusade', year: 1989, pop: 92 },
  { title: 'Master and Commander: The Far Side of the World', year: 2003, pop: 86 },
  { title: 'Braveheart', year: 1995, pop: 92 },
  { title: 'The Last of the Mohicans', year: 1992, pop: 87 },
  { title: 'Kung Fu Hustle', year: 2004, pop: 86 },
  { title: 'The Raid: Redemption', year: 2011, pop: 86 },
  { title: 'John Wick: Chapter 4', year: 2023, pop: 93 },
  { title: 'Mission: Impossible - Fallout', year: 2018, pop: 92 },
  { title: 'Skyfall', year: 2012, pop: 92 },
  { title: 'Casino Royale', year: 2006, pop: 92 },
  { title: 'The Bourne Identity', year: 2002, pop: 91 },
  { title: 'The Bourne Ultimatum', year: 2007, pop: 90 },
  { title: 'True Lies', year: 1994, pop: 88 },
  { title: 'The Rock', year: 1996, pop: 88 },
  { title: 'RRR', year: 2022, pop: 89 },
  { title: 'Pirates of the Caribbean: The Curse of the Black Pearl', year: 2003, pop: 95 },
  { title: 'The Mummy', year: 1999, pop: 90 },
  { title: 'Titanic', year: 1997, pop: 96 },
  { title: 'Unforgiven', year: 1992, pop: 89 },
  { title: 'Butch Cassidy and the Sundance Kid', year: 1969, pop: 87 },
  { title: '3:10 to Yuma', year: 2007, pop: 86 },
  { title: 'Logan', year: 2017, pop: 94 },
  { title: 'Avengers: Infinity War', year: 2018, pop: 97 },
  { title: 'Avengers: Endgame', year: 2019, pop: 97 },
  { title: 'Guardians of the Galaxy', year: 2014, pop: 95 },
  { title: 'Iron Man', year: 2008, pop: 95 },
  { title: 'Captain America: The Winter Soldier', year: 2014, pop: 93 },
  { title: 'Thor: Ragnarok', year: 2017, pop: 93 },
  { title: 'Spider-Man 2', year: 2004, pop: 93 },
  { title: 'The Batman', year: 2022, pop: 94 },

  // Comedy, Rom-Com & Feel-Good
  { title: 'The 40-Year-Old Virgin', year: 2005, pop: 89 },
  { title: 'Step Brothers', year: 2008, pop: 91 },
  { title: 'Anchorman: The Legend of Ron Burgundy', year: 2004, pop: 90 },
  { title: 'Tropic Thunder', year: 2008, pop: 90 },
  { title: '21 Jump Street', year: 2012, pop: 91 },
  { title: 'Forgetting Sarah Marshall', year: 2008, pop: 87 },
  { title: 'Bridesmaids', year: 2011, pop: 89 },
  { title: 'Mean Girls', year: 2004, pop: 91 },
  { title: 'Clueless', year: 1995, pop: 89 },
  { title: '10 Things I Hate About You', year: 1999, pop: 89 },
  { title: 'School of Rock', year: 2003, pop: 90 },
  { title: 'Home Alone', year: 1990, pop: 93 },
  { title: 'Ghostbusters', year: 1984, pop: 92 },
  { title: 'Airplane!', year: 1980, pop: 89 },
  { title: 'Blazing Saddles', year: 1974, pop: 88 },
  { title: 'Young Frankenstein', year: 1974, pop: 87 },
  { title: 'Office Space', year: 1999, pop: 90 },
  { title: 'Scott Pilgrim vs. the World', year: 2010, pop: 89 },
  { title: 'Zombieland', year: 2009, pop: 90 },
  { title: 'What We Do in the Shadows', year: 2014, pop: 87 },
  { title: 'Hunt for the Wilderpeople', year: 2016, pop: 85 },
  { title: 'Moonrise Kingdom', year: 2012, pop: 87 },
  { title: 'The Royal Tenenbaums', year: 2001, pop: 87 },
  { title: 'Dazed and Confused', year: 1993, pop: 88 },
  { title: 'Before Sunset', year: 2004, pop: 85 },
  { title: '500 Days of Summer', year: 2009, pop: 88 },
  { title: 'About Time', year: 2013, pop: 88 },
  { title: 'Crazy Rich Asians', year: 2018, pop: 89 },
  { title: 'The Big Sick', year: 2017, pop: 86 },
  { title: 'Silver Linings Playbook', year: 2012, pop: 89 },
  { title: 'Lost in Translation', year: 2003, pop: 88 },
  { title: 'Amelie', year: 2001, pop: 88 },
  { title: 'Chef', year: 2014, pop: 87 },
  { title: 'The Secret Life of Walter Mitty', year: 2013, pop: 87 },
  { title: 'Little Women', year: 2019, pop: 89 },
  { title: 'The Devil Wears Prada', year: 2006, pop: 90 },
  { title: 'My Cousin Vinny', year: 1992, pop: 89 },
  { title: 'Planes, Trains and Automobiles', year: 1987, pop: 88 },
  { title: 'Coming to America', year: 1988, pop: 88 },
  { title: 'Dumb and Dumber', year: 1994, pop: 90 },
  { title: 'Dr. Strangelove', year: 1964, pop: 87 },
  { title: 'Some Like It Hot', year: 1959, pop: 86 },

  // Horror & Supernatural
  { title: 'The Exorcist', year: 1973, pop: 91 },
  { title: 'Halloween', year: 1978, pop: 91 },
  { title: 'Scream', year: 1996, pop: 91 },
  { title: 'The Witch', year: 2015, pop: 86 },
  { title: 'It Follows', year: 2014, pop: 86 },
  { title: 'Talk to Me', year: 2023, pop: 87 },
  { title: 'The Conjuring', year: 2013, pop: 90 },
  { title: '28 Days Later', year: 2002, pop: 89 },
  { title: 'The Descent', year: 2005, pop: 85 },
  { title: 'Evil Dead II', year: 1987, pop: 85 },
  { title: 'Misery', year: 1990, pop: 87 },
  { title: 'Us', year: 2019, pop: 88 },
  { title: 'It', year: 2017, pop: 91 },
  { title: '10 Cloverfield Lane', year: 2016, pop: 87 },
  { title: 'Ready or Not', year: 2019, pop: 85 },

  // Animation & Family
  { title: 'Toy Story', year: 1995, pop: 95 },
  { title: 'Toy Story 3', year: 2010, pop: 93 },
  { title: 'Finding Nemo', year: 2003, pop: 94 },
  { title: 'Monsters, Inc.', year: 2001, pop: 93 },
  { title: 'Up', year: 2009, pop: 94 },
  { title: 'Inside Out', year: 2015, pop: 93 },
  { title: 'Soul', year: 2020, pop: 90 },
  { title: 'How to Train Your Dragon', year: 2010, pop: 92 },
  { title: 'Kung Fu Panda', year: 2008, pop: 91 },
  { title: 'Shrek', year: 2001, pop: 94 },
  { title: 'Puss in Boots: The Last Wish', year: 2022, pop: 92 },
  { title: 'The Mitchells vs. the Machines', year: 2021, pop: 87 },
  { title: 'Klaus', year: 2019, pop: 88 },
  { title: 'The Lego Movie', year: 2014, pop: 90 },
  { title: 'Coraline', year: 2009, pop: 89 },
  { title: 'Howl\'s Moving Castle', year: 2004, pop: 90 },
  { title: 'My Neighbor Totoro', year: 1988, pop: 90 },
  { title: 'Kiki\'s Delivery Service', year: 1989, pop: 87 },
  { title: 'Your Name', year: 2016, pop: 89 },
  { title: 'The Lion King', year: 1994, pop: 95 },
  { title: 'Aladdin', year: 1992, pop: 92 },
  { title: 'Zootopia', year: 2016, pop: 92 },
  { title: 'Moana', year: 2016, pop: 92 },

  // Documentaries
  { title: 'Jiro Dreams of Sushi', year: 2011, pop: 83 },
  { title: 'Man on Wire', year: 2008, pop: 83 },
  { title: 'Searching for Sugar Man', year: 2012, pop: 82 },
  { title: 'Blackfish', year: 2013, pop: 84 },
  { title: 'Icarus', year: 2017, pop: 83 },
  { title: 'Summer of Soul', year: 2021, pop: 83 },
  { title: 'Three Identical Strangers', year: 2018, pop: 84 },
  { title: 'Apollo 11', year: 2019, pop: 84 },
];

function slugifyTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

async function resolveRtSlug(title: string, year: number): Promise<string | null> {
  // Fast check: try RT search HTML for exact match with year
  const q = encodeURIComponent(title);
  const res = await fetch(`${RT_ORIGIN}/search?search=${q}`, { headers: RT_HEADERS });
  if (!res.ok) return null;
  const html = await res.text();
  const rowRe = /<search-page-media-row([^>]*)>([\s\S]*?)<\/search-page-media-row>/gi;
  let best: { id: string; score: number } | null = null;
  const normTarget = slugifyTitle(title);

  for (const m of html.matchAll(rowRe)) {
    const attrs = m[1];
    const body = m[2];
    const hrefMatch = body.match(/href="(?:https:\/\/www\.rottentomatoes\.com)?(\/m\/[^"?#]+)"/i);
    if (!hrefMatch) continue;
    const id = hrefMatch[1].replace(/\/$/, '');
    const yearAttr = attrs.match(/release-year="(\d{4})"/i);
    const candYear = yearAttr ? Number(yearAttr[1]) : null;
    const titleMatch = body.match(/slot="title"[^>]*>([\s\S]*?)<\/a>/i);
    const candTitle = titleMatch ? titleMatch[1].replace(/<[^>]+>/g, '').trim() : '';
    const normCand = slugifyTitle(candTitle);

    let score = 0;
    if (normCand === normTarget) score += 10;
    else if (normCand.includes(normTarget) || normTarget.includes(normCand)) score += 6;
    else continue;

    if (candYear === year) score += 10;
    else if (candYear && Math.abs(candYear - year) === 1) score += 6;
    else if (candYear && Math.abs(candYear - year) > 3) score -= 12;

    if (!best || score > best.score) best = { id, score };
  }
  return best && best.score >= 10 ? best.id : null;
}

function writeEnrichedTs(data: Record<string, ClassicEnrichedEntry>): void {
  const ts = `// Auto-generated by scripts/expand-classics.ts
export interface ClassicEnrichedEntry {
  title?: string | null;
  releaseYear?: number | null;
  rating?: string | null;
  runtimeMinutes?: number | null;
  popularity?: number | null;
  posterUrl?: string | null;
  backdropUrl?: string | null;
  trailerPublicId?: string | null;
  synopsis?: string | null;
  consensus?: string | null;
  freeStreaming?: string[];
  paidStreaming?: string[];
  criticsScore?: number | null;
  audienceScore?: number | null;
  director?: string | null;
  cast?: string[];
  genres?: string[];
  distributor?: string | null;
  language?: string | null;
  boxOfficeUsd?: number | null;
}

export const CLASSICS_ENRICHED: Record<string, ClassicEnrichedEntry> = ${JSON.stringify(data, null, 2)};
`;
  writeFileSync(ENRICHED_OUT, ts);
}

async function computeEmbeddings(
  entries: Array<{ id: string; text: string }>
): Promise<Record<string, string>> {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !accountId) {
    console.warn('Skipping embeddings (CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID unset).');
    return {};
  }

  const out: Record<string, string> = {};
  const batchSize = 32;
  console.log(`Computing 384-dim neural embeddings for ${entries.length} classics via Workers AI...`);

  for (let i = 0; i < entries.length; i += batchSize) {
    const batch = entries.slice(i, i + batchSize);
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/@cf/baai/bge-small-en-v1.5`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ text: batch.map((b) => b.text) }),
      }
    );
    const body = (await res.json()) as { success?: boolean; result?: { data?: number[][] }; errors?: unknown };
    if (!body.success || !body.result?.data) {
      throw new Error(`Workers AI error: ${JSON.stringify(body.errors)}`);
    }
    body.result.data.forEach((vec, idx) => {
      // L2 normalize then quantize to compact int8 base64 (~512 chars per 384-dim vector)
      let norm = 0;
      for (const v of vec) norm += v * v;
      norm = Math.sqrt(norm) || 1;
      const bytes = new Uint8Array(vec.length);
      for (let j = 0; j < vec.length; j++) {
        const q = Math.max(-127, Math.min(127, Math.round((vec[j] / norm) * 127)));
        bytes[j] = q & 0xff;
      }
      out[batch[idx].id] = Buffer.from(bytes).toString('base64');
    });
    if ((i + batch.length) % 96 === 0 || i + batch.length === entries.length) {
      console.log(`  embedded ${i + batch.length}/${entries.length}`);
    }
  }
  return out;
}

async function main() {
  const existing: Record<string, ClassicEnrichedEntry> = { ...CLASSICS_ENRICHED };
  const seedTitleSet = new Set(
    [
      ...CLASSIC_SEEDS.map((s) => `${slugifyTitle(s.title)}::${s.releaseYear}`),
      ...Object.values(existing).map((e) => `${slugifyTitle(e.title || '')}::${e.releaseYear || ''}`),
    ]
  );

  // 1. Backfill distributor/language/boxOffice on existing 150 seeds that lack distributor
  const backfillIds = Object.keys(existing).filter((id) => existing[id].distributor === undefined);
  console.log(`Backfilling distributor/language on ${backfillIds.length} existing classics...`);
  let bfDone = 0;
  let bfNext = 0;
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      while (bfNext < backfillIds.length) {
        const id = backfillIds[bfNext++];
        try {
          const detail = await fetchRtRichDetail(id, 9000);
          if (detail) {
            existing[id] = {
              ...existing[id],
              title: existing[id].title || detail.title,
              releaseYear: existing[id].releaseYear || detail.releaseYear,
              rating: existing[id].rating || detail.rating,
              runtimeMinutes: existing[id].runtimeMinutes || detail.runtimeMinutes,
              distributor: detail.distributor,
              language: detail.language,
              boxOfficeUsd: detail.boxOfficeUsd,
              trailerPublicId: existing[id].trailerPublicId || detail.trailerPublicId,
            };
          } else {
            existing[id].distributor = null;
          }
        } catch {
          existing[id].distributor = null;
        }
        bfDone++;
        if (bfDone % 40 === 0) {
          writeEnrichedTs(existing);
          console.log(`  backfilled ${bfDone}/${backfillIds.length}`);
        }
        await sleep(160);
      }
    })
  );
  writeEnrichedTs(existing);

  // 2. Resolve & enrich all new EXTRA_CLASSICS
  const toAdd = EXTRA_CLASSICS.filter((c) => !seedTitleSet.has(`${slugifyTitle(c.title)}::${c.year}`));
  console.log(`Resolving & enriching ${toAdd.length} new all-time greats...`);
  let added = 0;
  let missed = 0;
  let nextIdx = 0;

  await Promise.all(
    Array.from({ length: 5 }, async () => {
      while (nextIdx < toAdd.length) {
        const item = toAdd[nextIdx++];
        try {
          const id = await resolveRtSlug(item.title, item.year);
          if (!id || existing[id]) {
            if (!id) {
              missed++;
              console.warn(`  slug miss: ${item.title} (${item.year})`);
            }
            continue;
          }
          const detail = await fetchRtRichDetail(id, 10000);
          if (detail && detail.posterUrl) {
            existing[id] = {
              title: detail.title || item.title,
              releaseYear: detail.releaseYear || item.year,
              rating: detail.rating,
              runtimeMinutes: detail.runtimeMinutes,
              popularity: item.pop ?? 86,
              posterUrl: detail.posterUrl,
              backdropUrl: detail.backdropUrl,
              trailerPublicId: detail.trailerPublicId,
              synopsis: detail.synopsis,
              consensus: detail.consensus,
              freeStreaming: detail.availability.freeStreaming,
              paidStreaming: detail.availability.paidStreaming,
              criticsScore: detail.criticsScore,
              audienceScore: detail.audienceScore,
              director: detail.director,
              cast: detail.cast,
              genres: detail.genres,
              distributor: detail.distributor,
              language: detail.language,
              boxOfficeUsd: detail.boxOfficeUsd,
            };
            added++;
            if (added % 25 === 0) {
              writeEnrichedTs(existing);
              console.log(`  added ${added}/${toAdd.length} (total classics: ${Object.keys(existing).length})`);
            }
          } else {
            missed++;
          }
        } catch (err) {
          missed++;
          console.warn(`  fail ${item.title}: ${err instanceof Error ? err.message : err}`);
        }
        await sleep(220);
      }
    })
  );

  writeEnrichedTs(existing);
  console.log(`Classics enrichment done: added ${added}, missed ${missed}, total ${Object.keys(existing).length}`);

  // 3. Build 384-dim semantic vibe embeddings for all classics
  const seedById = new Map(CLASSIC_SEEDS.map((s) => [s.id, s]));
  const embedInputs: Array<{ id: string; text: string }> = [];
  for (const [id, entry] of Object.entries(existing)) {
    const seed = seedById.get(id);
    const title = entry.title || seed?.title || id;
    const year = entry.releaseYear || seed?.releaseYear || '';
    const genres = (entry.genres?.length ? entry.genres : seed?.genres ?? []).join(', ');
    const director = entry.director || seed?.director || '';
    const cast = (entry.cast?.length ? entry.cast : seed?.cast ?? []).slice(0, 4).join(', ');
    const studio = entry.distributor || '';
    const syn = entry.synopsis || seed?.synopsis || '';
    const con = entry.consensus || '';
    const text = [
      `${title} (${year}).`,
      genres ? `Genres: ${genres}.` : '',
      director ? `Directed by ${director}.` : '',
      cast ? `Starring: ${cast}.` : '',
      studio ? `Studio: ${studio}.` : '',
      syn ? `Synopsis: ${syn}` : '',
      con ? `Critics consensus: ${con}` : '',
    ]
      .filter(Boolean)
      .join(' ')
      .slice(0, 1200);
    embedInputs.push({ id, text });
  }

  const embeddings = await computeEmbeddings(embedInputs);
  if (Object.keys(embeddings).length > 0) {
    const embTs = `// Auto-generated quantized int8 384-dim embeddings (@cf/baai/bge-small-en-v1.5)
export const CLASSICS_EMBEDDINGS: Record<string, string> = ${JSON.stringify(embeddings)};
`;
    writeFileSync(EMBEDDINGS_OUT, embTs);
    console.log(`Wrote ${EMBEDDINGS_OUT} (${Object.keys(embeddings).length} vectors).`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
