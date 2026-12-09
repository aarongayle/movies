import { TTLCache, fetchWithTimeout } from './cache.js';
import { lookupZip } from './location.js';
import { cleanDisplayTitle, enrichMoviesWithRottenTomatoes } from './rottenTomatoes.js';
import type {
  Chain,
  FormatGroup,
  MovieEntry,
  ShowtimeEntry,
  ShowtimesResponse,
  TheaterShowing,
  TheaterSummary,
} from './types.js';

const FANDANGO_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json',
};

const showtimesCache = new TTLCache<ShowtimesResponse>(10 * 60 * 1000);

interface RawShowtime {
  id?: number | string;
  date?: string;
  ticketingDate?: string;
  expired?: boolean;
  isSoldOut?: boolean;
  ticketingJumpPageURL?: string;
}

interface RawAmenityGroup {
  amenities?: Array<{ name?: string }>;
  showtimes?: RawShowtime[];
}

interface RawVariant {
  filmFormatHeader?: string;
  amenityGroups?: RawAmenityGroup[];
}

interface RawMovie {
  id: number | string;
  title: string;
  runtime?: number | null;
  releaseDate?: string | null;
  rating?: string | null;
  genres?: string[];
  poster?: {
    size?: Record<string, string>;
  };
  mopURI?: string | null;
  variants?: RawVariant[];
}

interface RawTheater {
  id: string;
  name: string;
  chainCode?: string;
  chainName?: string;
  address1?: string;
  city?: string;
  state?: string;
  zip?: string;
  distance?: number;
  isOpen?: boolean;
  isTemporarilyClosed?: boolean;
  theaterPageUrl?: string;
  promotedAmenities?: Array<{ name?: string }>;
  amenities?: Array<{ name?: string }>;
  movies?: RawMovie[];
}

function detectChain(theater: RawTheater): Chain | null {
  const code = (theater.chainCode || '').toUpperCase();
  const name = theater.name || '';
  if (code === 'AMC' || /\bAMC\b/i.test(name)) return 'AMC';
  if (code === 'REGL' || /\bRegal\b/i.test(name)) return 'Regal';
  return null;
}

function formatMpaaRating(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned || cleaned === 'NR' || cleaned === 'NOT RATED') return 'NR';
  if (cleaned === 'PG13') return 'PG-13';
  if (cleaned === 'NC17') return 'NC-17';
  return cleaned;
}

function parseTimeToDisplay(rawDate: string, ticketingDate?: string): { display: string; minutes: number; iso: string } {
  if (ticketingDate) {
    const m = ticketingDate.match(/^(\d{4}-\d{2}-\d{2})\+(\d{2}):(\d{2})/);
    if (m) {
      const hour = Number(m[2]);
      const min = Number(m[3]);
      const suffix = hour >= 12 ? 'PM' : 'AM';
      const hour12 = hour % 12 === 0 ? 12 : hour % 12;
      return {
        display: `${hour12}:${String(min).padStart(2, '0')} ${suffix}`,
        minutes: hour * 60 + min,
        iso: `${m[1]}T${m[2]}:${m[3]}:00`,
      };
    }
  }

  const m = rawDate.trim().match(/^(\d{1,2}):(\d{2})\s*([ap])m?$/i);
  if (m) {
    let hour = Number(m[1]);
    const min = Number(m[2]);
    const isPm = m[3].toLowerCase() === 'p';
    if (isPm && hour !== 12) hour += 12;
    if (!isPm && hour === 12) hour = 0;
    const suffix = isPm ? 'PM' : 'AM';
    const hour12 = hour % 12 === 0 ? 12 : hour % 12;
    return {
      display: `${hour12}:${String(min).padStart(2, '0')} ${suffix}`,
      minutes: hour * 60 + min,
      iso: '',
    };
  }

  return { display: rawDate, minutes: 0, iso: '' };
}

function buildChainSiteUrl(chain: Chain, theaterName: string): string {
  const slug = theaterName
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  if (chain === 'AMC') {
    return `https://www.amctheatres.com/movie-theatres?q=${encodeURIComponent(theaterName)}`;
  }
  return `https://www.regmovies.com/theatres/${slug}`;
}

function pickNotableAmenities(rawAmenities?: Array<{ name?: string }>): string[] {
  if (!rawAmenities?.length) return [];
  const keep = ['Recliner Seats', 'Reserved seating', 'IMAX', 'Dolby', '4DX', 'RPX', 'ScreenX', 'Dine-In', 'Laser'];
  const result: string[] = [];
  for (const a of rawAmenities) {
    const name = a.name?.trim();
    if (!name) continue;
    if (keep.some((k) => name.toLowerCase().includes(k.toLowerCase()))) {
      const short = name === 'Recliner Seats' ? 'Recliners' : name === 'Reserved seating' ? 'Reserved' : name;
      if (!result.includes(short)) result.push(short);
    }
  }
  return result.slice(0, 3);
}

function pickDefaultTheaters(theaters: TheaterSummary[]): string[] {
  if (theaters.length === 0) return [];
  const selected = new Set<string>();

  const nearestAmc = theaters.find((t) => t.chain === 'AMC');
  const nearestRegal = theaters.find((t) => t.chain === 'Regal');
  if (nearestAmc) selected.add(nearestAmc.code);
  if (nearestRegal) selected.add(nearestRegal.code);

  for (const t of theaters) {
    if (selected.size >= 4) break;
    if (t.distanceMiles !== null && t.distanceMiles <= 10) {
      selected.add(t.code);
    }
  }

  return [...selected];
}

export function getTodayLocalDate(): string {
  // Shift by -6h (US Central) so UTC edge servers match US theatrical calendar days cleanly
  const shifted = new Date(Date.now() - 6 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}

export async function getShowtimesForZip(
  zip: string,
  date: string,
  source: 'zip' | 'ip' | 'default' = 'zip',
  opts: { lightRt?: boolean } = {}
): Promise<ShowtimesResponse> {
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : getTodayLocalDate();
  const fullCached = showtimesCache.get(`${zip}::${cleanDate}`);
  if (fullCached) {
    return { ...fullCached, location: { ...fullCached.location, source } };
  }
  const cacheKey = `${zip}::${cleanDate}${opts.lightRt ? '::light' : ''}`;

  const data = await showtimesCache.getOrLoad(cacheKey, async () => {
    const location = await lookupZip(zip, source);

    const url = `https://www.fandango.com/napi/theaterswithshowtimes?zipCode=${encodeURIComponent(zip)}&date=${encodeURIComponent(cleanDate)}&limit=30`;
    const res = await fetchWithTimeout(
      url,
      {
        headers: {
          ...FANDANGO_HEADERS,
          Referer: `https://www.fandango.com/${zip}_movietimes`,
        },
      },
      12000
    );

    if (!res.ok) {
      throw new Error(`Showtimes source returned HTTP ${res.status} for ZIP ${zip}`);
    }

    const payload = (await res.json()) as { theaters?: RawTheater[] };
    const rawTheaters = (payload.theaters || [])
      .filter((t) => !t.isTemporarilyClosed && t.isOpen !== false)
      .map((t) => ({ raw: t, chain: detectChain(t) }))
      .filter((x): x is { raw: RawTheater; chain: Chain } => x.chain !== null)
      .filter(({ raw }) => /\b(AMC|Regal)\b/i.test(raw.name) || (raw.distance ?? 999) <= 15)
      .sort((a, b) => (a.raw.distance ?? 999) - (b.raw.distance ?? 999))
      .slice(0, 12);

    const theaters: TheaterSummary[] = [];
    const movieMap = new Map<string, MovieEntry>();

    for (const { raw, chain } of rawTheaters) {
      const code = raw.id.toLowerCase();
      const distanceMiles = typeof raw.distance === 'number' ? Math.round(raw.distance * 10) / 10 : null;
      const theaterPageUrl = raw.theaterPageUrl
        ? `https://www.fandango.com${raw.theaterPageUrl}`
        : `https://www.fandango.com/${zip}_movietimes`;
      const chainSiteUrl = buildChainSiteUrl(chain, raw.name);

      const rawMovies = raw.movies || [];
      let activeMovieCount = 0;

      for (const rm of rawMovies) {
        const formats: FormatGroup[] = [];

        for (const variant of rm.variants || []) {
          const formatLabel = (variant.filmFormatHeader || 'Standard').trim() || 'Standard';
          const showtimeMap = new Map<string, ShowtimeEntry>();
          const amenitiesSet = new Set<string>();

          for (const group of variant.amenityGroups || []) {
            for (const a of pickNotableAmenities(group.amenities)) {
              amenitiesSet.add(a);
            }
            for (const st of group.showtimes || []) {
              if (!st.date && !st.ticketingDate) continue;
              const parsed = parseTimeToDisplay(st.date || '', st.ticketingDate);
              const id = String(st.id ?? `${code}-${rm.id}-${parsed.minutes}`);
              const ticketUrl = st.ticketingJumpPageURL || theaterPageUrl;
              const entry: ShowtimeEntry = {
                id,
                time: parsed.display,
                minutesFromMidnight: parsed.minutes,
                isoDateTime: parsed.iso,
                expired: Boolean(st.expired),
                isSoldOut: Boolean(st.isSoldOut),
                ticketUrl,
              };
              const dedupeKey = `${parsed.minutes}-${parsed.display}`;
              if (!showtimeMap.has(dedupeKey)) {
                showtimeMap.set(dedupeKey, entry);
              }
            }
          }

          const sortedShowtimes = [...showtimeMap.values()].sort(
            (a, b) => a.minutesFromMidnight - b.minutesFromMidnight
          );
          if (sortedShowtimes.length > 0) {
            formats.push({
              format: formatLabel,
              amenities: [...amenitiesSet].slice(0, 3),
              showtimes: sortedShowtimes,
            });
          }
        }

        if (formats.length === 0) continue;
        activeMovieCount++;

        const movieId = String(rm.id);
        let movie = movieMap.get(movieId);
        if (!movie) {
          const { cleanTitle, extractedYear, isReRelease } = cleanDisplayTitle(rm.title);
          const releaseYearFromDate = rm.releaseDate ? Number(rm.releaseDate.slice(0, 4)) : null;
          const releaseYear = isReRelease
            ? null
            : extractedYear || (Number.isFinite(releaseYearFromDate) ? releaseYearFromDate : null);

          const posterUrl =
            rm.poster?.size?.['300'] || rm.poster?.size?.['200'] || rm.poster?.size?.['400'] || null;

          movie = {
            id: movieId,
            title: rm.title,
            cleanTitle,
            releaseYear,
            rating: formatMpaaRating(rm.rating),
            runtimeMinutes: typeof rm.runtime === 'number' && rm.runtime > 0 ? rm.runtime : null,
            genres: (rm.genres || []).filter((g) => !/concert\/special events/i.test(g)).slice(0, 3),
            posterUrl,
            fandangoUrl: rm.mopURI ? `https://www.fandango.com${rm.mopURI}` : null,
            rt: {
              criticsScore: null,
              criticsCertified: false,
              criticsReviewCount: null,
              audienceScore: null,
              audienceCertified: false,
              audienceRatingCount: null,
              consensus: null,
              url: null,
              matchedTitle: null,
            },
            showings: [],
          };
          movieMap.set(movieId, movie);
        }

        const showing: TheaterShowing = {
          theaterCode: code,
          theaterName: raw.name,
          chain,
          distanceMiles,
          theaterPageUrl,
          chainSiteUrl,
          formats,
        };
        movie.showings.push(showing);
      }

      theaters.push({
        id: raw.id,
        code,
        name: raw.name,
        chain,
        address: raw.address1 || '',
        city: raw.city || '',
        state: raw.state || '',
        zip: raw.zip || '',
        distanceMiles,
        theaterPageUrl,
        chainSiteUrl,
        amenities: pickNotableAmenities(raw.promotedAmenities || raw.amenities),
        movieCount: activeMovieCount,
      });
    }

    const movies = [...movieMap.values()];
    for (const m of movies) {
      m.showings.sort((a, b) => (a.distanceMiles ?? 999) - (b.distanceMiles ?? 999));
    }

    await enrichMoviesWithRottenTomatoes(movies, 5, { browseOnly: opts.lightRt });

    return {
      location,
      date: cleanDate,
      fetchedAt: new Date().toISOString(),
      theaters,
      defaultTheaterCodes: pickDefaultTheaters(theaters),
      movies,
    };
  });

  return {
    ...data,
    location: {
      ...data.location,
      source,
    },
  };
}
