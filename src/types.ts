export type Chain = 'AMC' | 'Regal';

export interface LocationInfo {
  zip: string;
  city: string;
  state: string;
  stateCode: string;
  lat: number | null;
  lng: number | null;
  source: 'zip' | 'ip' | 'default';
}

export interface TheaterSummary {
  id: string;
  code: string;
  name: string;
  chain: Chain;
  address: string;
  city: string;
  state: string;
  zip: string;
  distanceMiles: number | null;
  theaterPageUrl: string;
  chainSiteUrl: string;
  amenities: string[];
  movieCount: number;
}

export interface ShowtimeEntry {
  id: string;
  time: string;
  minutesFromMidnight: number;
  isoDateTime: string;
  expired: boolean;
  isSoldOut: boolean;
  ticketUrl: string;
}

export interface FormatGroup {
  format: string;
  amenities: string[];
  showtimes: ShowtimeEntry[];
}

export interface TheaterShowing {
  theaterCode: string;
  theaterName: string;
  chain: Chain;
  distanceMiles: number | null;
  theaterPageUrl: string;
  chainSiteUrl: string;
  formats: FormatGroup[];
}

export interface RottenTomatoesInfo {
  criticsScore: number | null;
  criticsCertified: boolean;
  criticsReviewCount: number | null;
  audienceScore: number | null;
  audienceCertified: boolean;
  audienceRatingCount: string | null;
  consensus: string | null;
  url: string | null;
  matchedTitle: string | null;
}

export interface MovieEntry {
  id: string;
  title: string;
  cleanTitle: string;
  releaseYear: number | null;
  rating: string | null;
  runtimeMinutes: number | null;
  genres: string[];
  posterUrl: string | null;
  fandangoUrl: string | null;
  rt: RottenTomatoesInfo;
  showings: TheaterShowing[];
}

export interface ShowtimesResponse {
  location: LocationInfo;
  date: string;
  fetchedAt: string;
  theaters: TheaterSummary[];
  defaultTheaterCodes: string[];
  movies: MovieEntry[];
}

export interface StreamingMovie {
  id: string;
  title: string;
  streamingDate: string; // ISO YYYY-MM-DD
  streamingDateLabel: string; // e.g. "Nov 18, 2026"
  posterUrl: string | null;
  rtUrl: string;
  criticsScore: number | null;
  criticsCertified: boolean;
  audienceScore: number | null;
  audienceCertified: boolean;
  services: string[];
  // "How big is this movie" signals (from the nightly RT snapshot; null until enriched)
  criticReviewCount: number | null;
  audienceRatingCount: number | null; // lower bound of RT's band, e.g. 25000 for "25,000+"
  audienceVerified: boolean;
  boxOfficeUsd: number | null;
  theatricalRelease: 'wide' | 'limited' | null;
  theatricalDate: string | null; // ISO
  distributor: string | null;
  genres: string[];
  popularRank: number | null; // rank on RT's "popular at home" list (1 = most popular)
  // Derived
  popularity: number; // 0-100 "likely to want to watch" score
  lesserKnown: boolean;
  missedInTheaters: boolean; // had a real theatrical run (wide release or $10M+)
}

export interface StreamingResponse {
  today: string;
  fetchedAt: string;
  dataGeneratedAt: string | null; // when the nightly RT snapshot was built
  services: string[];
  movies: StreamingMovie[];
}

export type AppTab = 'theaters' | 'streaming';
export type ChainFilter = 'all' | 'AMC' | 'Regal';
export type TimeFilter = 'all' | 'matinee' | 'evening';
export type SortBy = 'critics' | 'audience' | 'next' | 'title';
export type StreamingSortBy = 'popular' | 'boxOffice' | 'critics' | 'audience' | 'newest' | 'title';
