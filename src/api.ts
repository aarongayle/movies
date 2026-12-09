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
  const res = await fetch(url, init);
  const body = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return body;
}

export async function fetchSwipeBootstrap(token: string, adminKey?: string): Promise<SwipeBootstrapResponse> {
  const params = new URLSearchParams();
  if (token) params.set('token', token);
  const headers: Record<string, string> = {};
  if (adminKey) headers['x-admin-key'] = adminKey;
  return swipeFetch<SwipeBootstrapResponse>(`/api/swipe/bootstrap?${params.toString()}`, { headers });
}

export async function createSwipeProfile(
  payload: { name: string; avatarColor?: string; services?: string[]; pairWithIds?: string[]; token?: string },
  adminKey?: string
): Promise<{ profile: SwipeProfile }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (adminKey) headers['x-admin-key'] = adminKey;
  return swipeFetch('/api/swipe/profiles', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
}

export async function updateSwipeProfileServices(
  profileId: string,
  services: string[],
  token: string,
  adminKey?: string
): Promise<{ profile: SwipeProfile }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (adminKey) headers['x-admin-key'] = adminKey;
  return swipeFetch(`/api/swipe/profiles/${encodeURIComponent(profileId)}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ services, token }),
  });
}

export async function deleteSwipeProfile(profileId: string, token: string, adminKey?: string): Promise<void> {
  const headers: Record<string, string> = {};
  if (adminKey) headers['x-admin-key'] = adminKey;
  await swipeFetch(`/api/swipe/profiles/${encodeURIComponent(profileId)}?token=${encodeURIComponent(token)}`, {
    method: 'DELETE',
    headers,
  });
}

export async function setPartnerPairing(
  userAId: string,
  userBId: string,
  paired: boolean,
  token: string,
  adminKey?: string
): Promise<{ link?: PartnerLink; ok?: boolean }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (adminKey) headers['x-admin-key'] = adminKey;
  return swipeFetch('/api/swipe/partners', {
    method: paired ? 'POST' : 'DELETE',
    headers,
    body: JSON.stringify({ userAId, userBId, token }),
  });
}

export async function fetchSwipeDeck(opts: {
  token: string;
  zip: string;
  source: DeckSourceFilter;
  availability: AvailabilityFilter;
  service: string;
  signal?: AbortSignal;
}): Promise<SwipeDeckResponse> {
  const params = new URLSearchParams({
    token: opts.token,
    zip: opts.zip,
    source: opts.source,
    availability: opts.availability,
    service: opts.service,
    limit: '40',
  });
  return swipeFetch<SwipeDeckResponse>(`/api/swipe/deck?${params.toString()}`, { signal: opts.signal });
}

export async function submitSwipeVote(opts: {
  token: string;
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

export async function undoSwipeVote(token: string, movieId: string): Promise<void> {
  const params = new URLSearchParams({ token, movieId });
  await swipeFetch(`/api/swipe/vote?${params.toString()}`, { method: 'DELETE' });
}

export async function fetchSwipeMatches(
  token: string,
  zip: string,
  signal?: AbortSignal
): Promise<SwipeMatchesResponse> {
  const params = new URLSearchParams({ token, zip });
  return swipeFetch<SwipeMatchesResponse>(`/api/swipe/matches?${params.toString()}`, { signal });
}

export async function fetchMovieTrailer(movie: SwipeMovie, signal?: AbortSignal): Promise<TrailerResolution> {
  const params = new URLSearchParams({ id: movie.id, title: movie.title });
  if (movie.trailerPublicId) params.set('publicId', movie.trailerPublicId);
  if (movie.releaseYear) params.set('year', String(movie.releaseYear));
  if (movie.rtUrl) params.set('rtUrl', movie.rtUrl);
  return swipeFetch<TrailerResolution>(`/api/swipe/trailer?${params.toString()}`, { signal });
}
