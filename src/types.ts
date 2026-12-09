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

export type AppTab = 'theaters' | 'streaming' | 'swipe';
export type ChainFilter = 'all' | 'AMC' | 'Regal';
export type TimeFilter = 'all' | 'matinee' | 'evening';
export type SortBy = 'critics' | 'audience' | 'next' | 'title';
export type StreamingSortBy = 'popular' | 'boxOffice' | 'critics' | 'audience' | 'newest' | 'title';

/* ── Movie Tinder Types ── */

export type SwipeDecision = 'like' | 'dislike' | 'loved' | 'watched' | 'skip';
export type CatalogSource = 'theaters' | 'streaming' | 'classic' | 'tmdb';
export type SwipeSubTab = 'deck' | 'matches' | 'solo' | 'partners';
export type DeckSourceFilter = 'all' | 'new' | 'theaters' | 'streaming' | 'classics';
export type AvailabilityFilter = 'all' | 'theaters' | 'free_streaming' | 'my_services' | 'paid_streaming';

export interface MovieAvailability {
  inTheaters: boolean;
  theaterNames: string[];
  freeStreaming: string[];
  paidStreaming: string[];
}

export interface SwipeMovie {
  id: string;
  title: string;
  releaseYear: number | null;
  rating: string | null;
  runtimeMinutes: number | null;
  genres: string[];
  director: string | null;
  cast: string[];
  synopsis: string | null;
  consensus: string | null;
  posterUrl: string | null;
  backdropUrl: string | null;
  rtUrl: string | null;
  criticsScore: number | null;
  criticsCertified: boolean;
  audienceScore: number | null;
  audienceCertified: boolean;
  popularity: number;
  sources: CatalogSource[];
  availability: MovieAvailability;
  trailerPublicId?: string | null;
  trailerUrl?: string | null;
  youtubeId?: string | null;
  matchScore?: number;
  matchReason?: string | null;
}

export interface SwipeProfile {
  id: string;
  email: string | null;
  name: string;
  avatarColor: string;
  isAdmin: boolean;
  services: string[];
  likeCount: number;
  dislikeCount: number;
  watchedCount: number;
  createdAt: string;
}

export interface PartnerLink {
  userAId: string;
  userBId: string;
  label: string | null;
  createdAt: string;
}

export interface TasteSummary {
  totalSwipes: number;
  likeCount: number;
  dislikeCount: number;
  watchedCount: number;
  topGenres: Array<{ name: string; score: number }>;
  avoidGenres: Array<{ name: string; score: number }>;
  topDirectors: Array<{ name: string; score: number }>;
  topStudios?: Array<{ name: string; score: number }>;
  preferredEra: string | null;
  criticsAffinity: 'critics' | 'crowd' | 'balanced';
  vibeEnabled?: boolean;
  ready: boolean;
}

export interface PartnerBadge {
  id: string;
  name: string;
  avatarColor: string;
}

export interface MatchedMovie {
  movie: SwipeMovie;
  matchedWith: PartnerBadge[];
  likedAt: string;
}

export interface SoloMovie {
  movie: SwipeMovie;
  dislikedBy: PartnerBadge[];
  unswipedBy: PartnerBadge[];
  likedAt: string;
}

export interface SwipeBootstrapResponse {
  authenticated: boolean;
  authMode: 'google' | 'dev';
  loginUrl: string;
  logoutUrl: string;
  storageKind: 'd1' | 'sqlite' | 'memory';
  isAdmin: boolean;
  currentProfile: SwipeProfile | null;
  profiles: SwipeProfile[];
  partnerLinks: PartnerLink[];
  partners: SwipeProfile[];
}

export interface SwipeDeckResponse {
  deck: SwipeMovie[];
  taste: TasteSummary;
  totalCatalog: number;
  unswipedCount: number;
  matchCount?: number;
  soloPassedCount?: number;
}

export interface SwipeMatchesResponse {
  partners: PartnerBadge[];
  matches: MatchedMovie[];
  solo: SoloMovie[];
  myLikes: SwipeMovie[];
  watched: SwipeMovie[];
  taste: TasteSummary;
}

export interface TrailerResolution {
  movieId: string;
  trailerUrl: string | null;
  youtubeId: string | null;
  posterUrl: string | null;
  backdropUrl: string | null;
  synopsis: string | null;
  consensus: string | null;
  director: string | null;
  cast: string[];
  rating: string | null;
  runtimeMinutes: number | null;
  releaseYear: number | null;
  genres: string[];
  availability: MovieAvailability | null;
  durationSeconds: number | null;
}
