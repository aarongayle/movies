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
  streamingDate: string;
  streamingDateLabel: string;
  posterUrl: string | null;
  rtUrl: string;
  criticsScore: number | null;
  criticsCertified: boolean;
  audienceScore: number | null;
  audienceCertified: boolean;
  services: string[];
}

export interface StreamingResponse {
  today: string;
  fetchedAt: string;
  services: string[];
  movies: StreamingMovie[];
}

export type AppTab = 'theaters' | 'streaming';
export type ChainFilter = 'all' | 'AMC' | 'Regal';
export type TimeFilter = 'all' | 'matinee' | 'evening';
export type SortBy = 'critics' | 'audience' | 'next' | 'title';
export type StreamingSortBy = 'critics' | 'audience' | 'newest' | 'title';
