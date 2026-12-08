import type { LocationInfo, ShowtimesResponse, StreamingResponse } from './types';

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
