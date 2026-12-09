import type {
  AvailabilityFilter,
  DeckSourceFilter,
  LocationInfo,
  PartnerBadge,
  PartnerLink,
  ShowtimesResponse,
  StreamingResponse,
  SwipeBootstrapResponse,
  SwipeDecision,
  SwipeDeckResponse,
  SwipeMatchesResponse,
  SwipeMovie,
  SwipeProfile,
  TrailerResolution,
} from './types';

export const HOME_ZIP = '73071';

export async function fetchShowtimes(zip: string, date: string, signal?: AbortSignal): Promise<ShowtimesResponse> {
  const params = new URLSearchParams({ zip, date });
  const res = await fetch(`/api/showtimes?${params.toString()}`, { signal });
  const body = (await res.json()) as ShowtimesResponse & { error?: string };
  if (!res.ok) {
    throw new Error(body.error || `Could not load showtimes (${res.status})`);
  }
  return body;
}

export async function fetchStreamingMovies(signal?: AbortSignal): Promise<StreamingResponse> {
  const res = await fetch('/api/streaming', { signal });
  const body = (await res.json()) as StreamingResponse & { error?: string };
  if (!res.ok) {
    throw new Error(body.error || `Could not load streaming releases (${res.status})`);
  }
  return body;
}

export async function detectIpLocation(): Promise<LocationInfo> {
  const res = await fetch('/api/location/ip');
  const body = (await res.json()) as LocationInfo & { error?: string };
  if (!res.ok) {
    throw new Error(body.error || 'Could not detect location from IP');
  }
  return body;
}

export function getUpcomingDates(count = 7): Array<{ iso: string; shortDay: string; label: string }> {
  const result: Array<{ iso: string; shortDay: string; label: string }> = [];
  const base = new Date();
  for (let i = 0; i < count; i++) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const iso = `${y}-${m}-${day}`;
    const shortDay =
      i === 0
        ? 'Today'
        : i === 1
          ? 'Tomorrow'
          : d.toLocaleDateString('en-US', { weekday: 'short' });
    const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    result.push({ iso, shortDay, label });
  }
  return result;
}

/* ── Movie Tinder API Client ── */

export const AVAILABLE_STREAMING_SERVICES = [
  'Netflix',
  'Max',
  'Hulu',
  'Disney+',
  'Prime Video',
  'Apple TV+',
  'Peacock',
  'Paramount+',
];

async function swipeFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'same-origin', ...init });
  const text = await res.text();
  let body: (T & { error?: string }) | null = null;
  try {
    body = text ? (JSON.parse(text) as T & { error?: string }) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    throw new Error(body?.error || `Request failed (${res.status})`);
  }
  if (!body) {
    throw new Error('Unexpected empty response from server.');
  }
  return body;
}

export async function fetchSwipeBootstrap(): Promise<SwipeBootstrapResponse> {
  return swipeFetch<SwipeBootstrapResponse>('/api/swipe/bootstrap');
}

export async function updateMyProfile(payload: {
  name?: string;
  avatarColor?: string;
  services?: string[];
}): Promise<{ profile: SwipeProfile }> {
  return swipeFetch('/api/swipe/me', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function pairPartnerByEmail(payload: {
  partnerEmail: string;
  partnerName?: string;
}): Promise<{ link: PartnerLink; partner: SwipeProfile }> {
  return swipeFetch('/api/swipe/partners', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export async function setPartnerPairing(
  userAId: string,
  userBId: string,
  paired: boolean
): Promise<{ link?: PartnerLink; ok?: boolean }> {
  return swipeFetch('/api/swipe/partners', {
    method: paired ? 'POST' : 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ userAId, userBId }),
  });
}

export async function deleteSwipeProfile(profileId: string): Promise<void> {
  await swipeFetch(`/api/swipe/profiles/${encodeURIComponent(profileId)}`, {
    method: 'DELETE',
  });
}

export async function fetchSwipeDeck(opts: {
  zip: string;
  source: DeckSourceFilter;
  availability: AvailabilityFilter;
  service: string;
  signal?: AbortSignal;
}): Promise<SwipeDeckResponse> {
  const params = new URLSearchParams({
    zip: opts.zip,
    source: opts.source,
    availability: opts.availability,
    service: opts.service,
    limit: '40',
  });
  return swipeFetch<SwipeDeckResponse>(`/api/swipe/deck?${params.toString()}`, { signal: opts.signal });
}

export async function submitSwipeVote(opts: {
  movieId: string;
  decision: SwipeDecision;
  movie?: SwipeMovie;
}): Promise<{ ok: boolean; instantMatches: PartnerBadge[] }> {
  return swipeFetch('/api/swipe/vote', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  });
}

export async function undoSwipeVote(movieId: string): Promise<void> {
  const params = new URLSearchParams({ movieId });
  await swipeFetch(`/api/swipe/vote?${params.toString()}`, { method: 'DELETE' });
}

export async function fetchSwipeMatches(
  zip: string,
  signal?: AbortSignal
): Promise<SwipeMatchesResponse> {
  const params = new URLSearchParams({ zip });
  return swipeFetch<SwipeMatchesResponse>(`/api/swipe/matches?${params.toString()}`, { signal });
}

export async function fetchMovieTrailer(movie: SwipeMovie, signal?: AbortSignal): Promise<TrailerResolution> {
  const params = new URLSearchParams({ id: movie.id, title: movie.title });
  if (movie.trailerPublicId) params.set('publicId', movie.trailerPublicId);
  if (movie.releaseYear) params.set('year', String(movie.releaseYear));
  if (movie.rtUrl) params.set('rtUrl', movie.rtUrl);
  return swipeFetch<TrailerResolution>(`/api/swipe/trailer?${params.toString()}`, { signal });
}
