import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Flame,
  Heart,
  Info,
  Loader2,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  AVAILABLE_STREAMING_SERVICES,
  createSwipeProfile,
  fetchMovieTrailer,
  fetchSwipeBootstrap,
  fetchSwipeDeck,
  fetchSwipeMatches,
  submitSwipeVote,
  undoSwipeVote,
} from '../api';
import type {
  AvailabilityFilter,
  DeckSourceFilter,
  PartnerBadge,
  SwipeBootstrapResponse,
  SwipeMatchesResponse,
  SwipeMovie,
  SwipeSubTab,
  TasteSummary,
  TrailerResolution,
} from '../types';
import { MatchesListView, SoloWatchListView } from './MatchAndSoloViews';
import { MovieDetailModal } from './MovieDetailModal';
import { PartnersSetup } from './PartnersSetup';
import { SwipeCard } from './SwipeCard';

const TOKEN_STORAGE_KEY = 'movies:swipeToken';
const ADMIN_KEY_STORAGE_KEY = 'movies:swipeAdminKey';

interface SwipeViewProps {
  zip: string;
}

function getInitialToken(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get('u')?.trim();
    if (urlToken) {
      window.localStorage.setItem(TOKEN_STORAGE_KEY, urlToken);
      return urlToken;
    }
    return window.localStorage.getItem(TOKEN_STORAGE_KEY)?.trim() || '';
  } catch {
    return '';
  }
}

export function SwipeView({ zip }: SwipeViewProps) {
  const [token, setToken] = useState<string>(getInitialToken);
  const [adminKey] = useState<string>(() => {
    try {
      return window.localStorage.getItem(ADMIN_KEY_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });

  const [subTab, setSubTab] = useState<SwipeSubTab>('deck');
  const [bootstrap, setBootstrap] = useState<SwipeBootstrapResponse | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  // Onboarding state when no profile exists yet
  const [firstName, setFirstName] = useState('');
  const [partnerName, setPartnerName] = useState('');
  const [creatingInitial, setCreatingInitial] = useState(false);

  // Deck state
  const [sourceFilter, setSourceFilter] = useState<DeckSourceFilter>('all');
  const [availFilter, setAvailFilter] = useState<AvailabilityFilter>('all');
  const [serviceFilter, setServiceFilter] = useState<string>('all');
  const [showFilters, setShowFilters] = useState(false);
  const [deck, setDeck] = useState<SwipeMovie[]>([]);
  const [deckLoading, setDeckLoading] = useState(false);
  const [deckError, setDeckError] = useState<string | null>(null);
  const [taste, setTaste] = useState<TasteSummary | null>(null);
  const [showTastePanel, setShowTastePanel] = useState(false);
  const [history, setHistory] = useState<Array<{ movie: SwipeMovie; decision: 'like' | 'dislike' }>>([]);
  const [externalTrigger, setExternalTrigger] = useState<'left' | 'right' | null>(null);

  // Matches & Solo state
  const [matchesData, setMatchesData] = useState<SwipeMatchesResponse | null>(null);
  const [matchesLoading, setMatchesLoading] = useState(false);

  // Instant Match celebration toast
  const [matchToast, setMatchToast] = useState<{ movie: SwipeMovie; partners: PartnerBadge[] } | null>(null);

  // Trailer & detail cache (preloads top 2 cards for instant press-and-hold!)
  const [trailers, setTrailers] = useState<Record<string, TrailerResolution>>({});
  const [loadingTrailers, setLoadingTrailers] = useState<Record<string, boolean>>({});
  const trailersRef = useRef<Record<string, TrailerResolution>>({});
  const inflightRef = useRef<Set<string>>(new Set());

  // Detail modal
  const [detailMovie, setDetailMovie] = useState<SwipeMovie | null>(null);
  const [detailAutoPlay, setDetailAutoPlay] = useState(false);

  const selectToken = useCallback((nextToken: string) => {
    setToken(nextToken);
    try {
      if (nextToken) {
        window.localStorage.setItem(TOKEN_STORAGE_KEY, nextToken);
      } else {
        window.localStorage.removeItem(TOKEN_STORAGE_KEY);
      }
      const url = new URL(window.location.href);
      if (nextToken) url.searchParams.set('u', nextToken);
      else url.searchParams.delete('u');
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore
    }
  }, []);

  const loadBootstrap = useCallback(async () => {
    setBootLoading(true);
    setBootError(null);
    try {
      const res = await fetchSwipeBootstrap(token, adminKey);
      // If no token selected yet but profiles exist with tokens (admin/local dev), pick the first one
      if (!res.currentProfile && !token && res.profiles.length > 0 && res.profiles[0].token) {
        selectToken(res.profiles[0].token);
        const res2 = await fetchSwipeBootstrap(res.profiles[0].token, adminKey);
        setBootstrap(res2);
      } else {
        setBootstrap(res);
      }
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Failed to load Swipe backend.');
    } finally {
      setBootLoading(false);
    }
  }, [token, adminKey, selectToken]);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  const currentProfile = bootstrap?.currentProfile ?? null;

  const loadDeck = useCallback(async () => {
    if (!currentProfile || !token) return;
    setDeckLoading(true);
    setDeckError(null);
    try {
      const res = await fetchSwipeDeck({
        token,
        zip,
        source: sourceFilter,
        availability: availFilter,
        service: serviceFilter,
      });
      setDeck(res.deck);
      setTaste(res.taste);
    } catch (err) {
      setDeckError(err instanceof Error ? err.message : 'Failed to load swipe deck.');
    } finally {
      setDeckLoading(false);
    }
  }, [currentProfile, token, zip, sourceFilter, availFilter, serviceFilter]);

  const loadMatches = useCallback(async () => {
    if (!currentProfile || !token) return;
    setMatchesLoading(true);
    try {
      const res = await fetchSwipeMatches(token, zip);
      setMatchesData(res);
      setTaste(res.taste);
    } catch {
      // non-fatal
    } finally {
      setMatchesLoading(false);
    }
  }, [currentProfile, token, zip]);

  useEffect(() => {
    if (currentProfile) {
      loadDeck();
      loadMatches();
    }
  }, [currentProfile?.id, zip, sourceFilter, availFilter, serviceFilter, loadDeck, loadMatches]);

  // Trailer & rich detail fetcher + preloader
  const ensureTrailer = useCallback((movie: SwipeMovie) => {
    if (trailersRef.current[movie.id] || inflightRef.current.has(movie.id)) return;
    inflightRef.current.add(movie.id);
    setLoadingTrailers((prev) => ({ ...prev, [movie.id]: true }));
    fetchMovieTrailer(movie)
      .then((res) => {
        trailersRef.current[movie.id] = res;
        setTrailers((prev) => ({ ...prev, [movie.id]: res }));
      })
      .catch(() => {
        // ignore trailer miss
      })
      .finally(() => {
        inflightRef.current.delete(movie.id);
        setLoadingTrailers((prev) => ({ ...prev, [movie.id]: false }));
      });
  }, []);

  // Automatically preload trailer MP4s for the top 2 cards in the deck so hold-to-preview is instant!
  useEffect(() => {
    if (subTab !== 'deck') return;
    deck.slice(0, 2).forEach((m) => ensureTrailer(m));
  }, [deck, subTab, ensureTrailer]);

  const handleSwipeComplete = useCallback(
    async (direction: 'left' | 'right') => {
      const top = deck[0];
      if (!top || !token) return;

      const decision: 'like' | 'dislike' = direction === 'right' ? 'like' : 'dislike';
      setExternalTrigger(null);
      setDeck((prev) => prev.slice(1));
      setHistory((prev) => [{ movie: top, decision }, ...prev].slice(0, 25));

      try {
        const enriched = trailersRef.current[top.id];
        const snapshotMovie: SwipeMovie = enriched
          ? {
              ...top,
              synopsis: top.synopsis ?? enriched.synopsis,
              consensus: top.consensus ?? enriched.consensus,
              director: top.director ?? enriched.director,
              cast: top.cast.length ? top.cast : enriched.cast,
              posterUrl: top.posterUrl ?? enriched.posterUrl,
              trailerUrl: enriched.trailerUrl ?? top.trailerUrl,
              availability: enriched.availability
                ? {
                    inTheaters: top.availability.inTheaters || enriched.availability.inTheaters,
                    theaterNames: top.availability.theaterNames,
                    freeStreaming: top.availability.freeStreaming.length
                      ? top.availability.freeStreaming
                      : enriched.availability.freeStreaming,
                    paidStreaming: top.availability.paidStreaming.length
                      ? top.availability.paidStreaming
                      : enriched.availability.paidStreaming,
                  }
                : top.availability,
            }
          : top;

        const res = await submitSwipeVote({
          token,
          movieId: top.id,
          decision,
          movie: snapshotMovie,
        });

        if (res.instantMatches && res.instantMatches.length > 0) {
          setMatchToast({ movie: snapshotMovie, partners: res.instantMatches });
          window.setTimeout(() => {
            setMatchToast((cur) => (cur?.movie.id === snapshotMovie.id ? null : cur));
          }, 5500);
        }

        // Refresh matches + taste profile periodically, or reload deck when getting low
        loadMatches();
        if (deck.length <= 5) {
          loadDeck();
        }
      } catch {
        // Put card back if network fails
        setDeck((prev) => [top, ...prev]);
      }
    },
    [deck, token, loadMatches, loadDeck]
  );

  const handleUndo = useCallback(async () => {
    const last = history[0];
    if (!last || !token) return;
    setHistory((prev) => prev.slice(1));
    setDeck((prev) => [last.movie, ...prev]);
    try {
      await undoSwipeVote(token, last.movie.id);
      loadMatches();
    } catch {
      // ignore
    }
  }, [history, token, loadMatches]);

  const handleMarkWatched = useCallback(
    async (movie: SwipeMovie) => {
      if (!token) return;
      setDeck((prev) => prev.filter((m) => m.id !== movie.id));
      await submitSwipeVote({ token, movieId: movie.id, decision: 'watched', movie });
      loadMatches();
    },
    [token, loadMatches]
  );

  // Keyboard shortcuts on desktop when on Swipe deck
  useEffect(() => {
    if (subTab !== 'deck' || detailMovie || !deck[0]) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setExternalTrigger('left');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setExternalTrigger('right');
      } else if ((e.key === 'z' || e.key === 'Z') && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        handleUndo();
      } else if (e.key === 'i' || e.key === 'I') {
        e.preventDefault();
        ensureTrailer(deck[0]);
        setDetailAutoPlay(false);
        setDetailMovie(deck[0]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [subTab, detailMovie, deck, handleUndo, ensureTrailer]);

  const handleQuickSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    const myName = firstName.trim();
    if (!myName) return;
    setCreatingInitial(true);
    setBootError(null);
    try {
      const me = await createSwipeProfile({ name: myName }, adminKey);
      const myToken = me.profile.token || '';
      if (partnerName.trim()) {
        await createSwipeProfile(
          {
            name: partnerName.trim(),
            pairWithIds: [me.profile.id],
            token: myToken,
          },
          adminKey
        );
      }
      if (myToken) selectToken(myToken);
      await loadBootstrap();
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Failed to create profile.');
    } finally {
      setCreatingInitial(false);
    }
  };

  const openModal = (movie: SwipeMovie, autoPlay = false) => {
    ensureTrailer(movie);
    setDetailAutoPlay(autoPlay);
    setDetailMovie(movie);
  };

  if (bootLoading) {
    return (
      <div className="swipe-loading-box">
        <Loader2 size={20} className="spin" />
        <span>Loading Movie Tinder…</span>
      </div>
    );
  }

  if (bootError && !bootstrap) {
    return (
      <div className="error-banner" role="alert">
        <span>{bootError}</span>
        <button type="button" className="btn-plain" onClick={loadBootstrap}>
          Retry
        </button>
      </div>
    );
  }

  // First-run onboarding when no profile exists yet
  if (!currentProfile) {
    return (
      <section className="onboarding-card">
        <div className="onboarding-badge">
          <Sparkles size={13} />
          <span>Movie Tinder</span>
        </div>
        <h2 className="onboarding-title">Swipe movies. Match with your watch partners.</h2>
        <p className="onboarding-sub">
          Swipe right on movies you want to watch, press &amp; hold any poster for a portrait preview, and pair with as
          many watch partners as you want. We’ll learn your taste across new releases and all-time greats.
        </p>

        <form className="onboarding-form" onSubmit={handleQuickSetup}>
          <label className="field-group">
            <span>Your name</span>
            <input
              type="text"
              className="setup-input"
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              placeholder="e.g. Aaron"
              required
              autoFocus
            />
          </label>
          <label className="field-group">
            <span>First watch partner (optional — you can add more anytime)</span>
            <input
              type="text"
              className="setup-input"
              value={partnerName}
              onChange={(e) => setPartnerName(e.target.value)}
              placeholder="e.g. Sarah"
            />
          </label>
          {bootError && <p className="zip-error">{bootError}</p>}
          <button type="submit" className="btn-solid onboarding-submit" disabled={creatingInitial || !firstName.trim()}>
            {creatingInitial ? 'Setting up…' : 'Start swiping'}
          </button>
        </form>
      </section>
    );
  }

  const matchCount = matchesData?.matches.length ?? 0;
  const soloPassedCount = matchesData?.solo.filter((s) => s.dislikedBy.length > 0).length ?? 0;
  const topMovie = deck[0] ?? null;
  const nextMovie = deck[1] ?? null;

  return (
    <div className="swipe-root">
      {/* Sub-navigation bar + Active Profile indicator */}
      <div className="swipe-subbar">
        <div className="segmented" role="tablist" aria-label="Swipe sections">
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'deck'}
            className={`seg-btn ${subTab === 'deck' ? 'active' : ''}`}
            onClick={() => setSubTab('deck')}
          >
            <Flame size={13} />
            <span>Swipe</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'matches'}
            className={`seg-btn ${subTab === 'matches' ? 'active' : ''}`}
            onClick={() => {
              setSubTab('matches');
              loadMatches();
            }}
          >
            <Heart size={13} />
            <span>Matches</span>
            {matchCount > 0 && <span className="subtab-count">{matchCount}</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'solo'}
            className={`seg-btn ${subTab === 'solo' ? 'active' : ''}`}
            onClick={() => {
              setSubTab('solo');
              loadMatches();
            }}
          >
            <User size={13} />
            <span>Solo Watch</span>
            {soloPassedCount > 0 && <span className="subtab-count muted">{soloPassedCount}</span>}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'partners'}
            className={`seg-btn ${subTab === 'partners' ? 'active' : ''}`}
            onClick={() => setSubTab('partners')}
          >
            <Users size={13} />
            <span>Partners</span>
            {bootstrap && bootstrap.partners.length > 0 && (
              <span className="subtab-count muted">{bootstrap.partners.length}</span>
            )}
          </button>
        </div>

        <div className="swipe-profile-bar">
          {bootstrap && bootstrap.profiles.filter((p) => p.token).length > 1 ? (
            <label className="profile-switcher" title="Switch active profile">
              <span className="mini-dot" style={{ background: currentProfile.avatarColor }} />
              <select
                className="profile-select"
                value={currentProfile.token || ''}
                onChange={(e) => selectToken(e.target.value)}
                aria-label="Active profile"
              >
                {bootstrap.profiles
                  .filter((p) => p.token)
                  .map((p) => (
                    <option key={p.id} value={p.token}>
                      Swiping as {p.name}
                    </option>
                  ))}
              </select>
            </label>
          ) : (
            <span className="active-profile-pill">
              <span className="mini-dot" style={{ background: currentProfile.avatarColor }} />
              <span>{currentProfile.name}</span>
            </span>
          )}
        </div>
      </div>

      {/* Instant Match Celebration Banner */}
      {matchToast && (
        <div className="match-toast" role="status">
          <div className="match-toast-icon">
            <Heart size={18} fill="currentColor" />
          </div>
          <div className="match-toast-body">
            <strong>
              It’s a Match with {matchToast.partners.map((p) => p.name).join(' & ')}!
            </strong>
            <span>{matchToast.movie.title}</span>
          </div>
          <button
            type="button"
            className="btn-solid"
            onClick={() => {
              setMatchToast(null);
              setSubTab('matches');
            }}
          >
            View matches
          </button>
          <button
            type="button"
            className="toast-close"
            onClick={() => setMatchToast(null)}
            aria-label="Dismiss"
          >
            <X size={15} />
          </button>
        </div>
      )}

      {/* SUBTAB 1: SWIPE DECK */}
      {subTab === 'deck' && (
        <div className="deck-stage">
          {/* Compact Deck Controls & Taste Insight Trigger */}
          <div className="deck-toolbar">
            <div className="segmented" role="group" aria-label="Movie pool">
              {(
                [
                  ['all', 'All'],
                  ['new', 'New Releases'],
                  ['theaters', 'In Theaters'],
                  ['classics', 'All-Time Greats'],
                ] as Array<[DeckSourceFilter, string]>
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  className={`seg-btn ${sourceFilter === val ? 'active' : ''}`}
                  onClick={() => setSourceFilter(val)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="deck-toolbar-right">
              <button
                type="button"
                className={`btn-plain ${showTastePanel ? 'active-btn' : ''}`}
                onClick={() => setShowTastePanel((v) => !v)}
              >
                <Sparkles size={13} />
                <span>{taste?.ready ? 'Your Taste' : `Learning (${taste?.totalSwipes ?? 0}/4)`}</span>
              </button>
              <button
                type="button"
                className={`btn-plain ${showFilters || availFilter !== 'all' || serviceFilter !== 'all' ? 'active-btn' : ''}`}
                onClick={() => setShowFilters((v) => !v)}
              >
                <SlidersHorizontal size={13} />
                <span>Availability</span>
              </button>
            </div>
          </div>

          {/* Expandable Availability & Service Filter */}
          {showFilters && (
            <div className="deck-filter-drawer">
              <div className="segmented" role="group" aria-label="Availability">
                {(
                  [
                    ['all', 'Anywhere'],
                    ['theaters', 'In Theaters'],
                    ['free_streaming', 'Included Streaming'],
                    ...(currentProfile.services.length > 0 ? ([['my_services', 'My Services']] as const) : []),
                    ['paid_streaming', 'Paid / Rent'],
                  ] as Array<[AvailabilityFilter, string]>
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    className={`seg-btn ${availFilter === val && serviceFilter === 'all' ? 'active' : ''}`}
                    onClick={() => {
                      setAvailFilter(val);
                      setServiceFilter('all');
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="theaters-strip">
                <span className="theaters-label">Service:</span>
                <button
                  type="button"
                  className={`theater-chip ${serviceFilter === 'all' ? 'selected' : ''}`}
                  onClick={() => setServiceFilter('all')}
                >
                  Any
                </button>
                {AVAILABLE_STREAMING_SERVICES.map((svc) => (
                  <button
                    key={svc}
                    type="button"
                    className={`theater-chip ${serviceFilter === svc ? 'selected' : ''}`}
                    onClick={() => {
                      const next = serviceFilter === svc ? 'all' : svc;
                      setServiceFilter(next);
                      if (next !== 'all') setAvailFilter('all');
                    }}
                  >
                    {svc}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Expandable Learned Taste Panel */}
          {showTastePanel && taste && (
            <div className="taste-drawer">
              {taste.ready ? (
                <div className="taste-grid">
                  <div>
                    <div className="taste-label">Top Genres</div>
                    <div className="taste-tags">
                      {taste.topGenres.length > 0 ? (
                        taste.topGenres.map((g) => (
                          <span key={g.name} className="taste-chip positive">
                            {g.name}
                          </span>
                        ))
                      ) : (
                        <span className="taste-muted">Swipe a few more to sharpen</span>
                      )}
                    </div>
                  </div>
                  {taste.topDirectors.length > 0 && (
                    <div>
                      <div className="taste-label">Directors You Like</div>
                      <div className="taste-tags">
                        {taste.topDirectors.map((d) => (
                          <span key={d.name} className="taste-chip">
                            {d.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  <div>
                    <div className="taste-label">Taste Profile</div>
                    <div className="taste-meta">
                      {taste.preferredEra && <span>Era: <strong>{taste.preferredEra}</strong></span>}
                      <span>
                        Style:{' '}
                        <strong>
                          {taste.criticsAffinity === 'critics'
                            ? 'Critics’ picks'
                            : taste.criticsAffinity === 'crowd'
                              ? 'Crowd-pleasers'
                              : 'Balanced'}
                        </strong>
                      </span>
                      <span>
                        {taste.likeCount} likes · {taste.dislikeCount} passes
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="taste-muted">
                  Swipe at least {Math.max(1, 4 - taste.totalSwipes)} more{' '}
                  {4 - taste.totalSwipes === 1 ? 'movie' : 'movies'} — we’ll learn your favorite genres, directors,
                  eras, and score profile across both new releases and all-time greats.
                </p>
              )}
            </div>
          )}

          {deckError && (
            <div className="error-banner" role="alert">
              <span>{deckError}</span>
              <button type="button" className="btn-plain" onClick={loadDeck}>
                Retry
              </button>
            </div>
          )}

          {/* The Portrait Swipe Card Stack */}
          {deckLoading && deck.length === 0 ? (
            <div className="deck-skeleton">
              <Loader2 size={24} className="spin" />
              <span>Building your personalized deck…</span>
            </div>
          ) : topMovie ? (
            <>
              <div className="swipe-stack">
                {nextMovie && (
                  <SwipeCard
                    key={nextMovie.id}
                    movie={nextMovie}
                    isTop={false}
                    trailer={trailers[nextMovie.id] ?? null}
                    onSwipe={() => {}}
                    onOpenInfo={(m) => openModal(m, false)}
                    onRequestTrailer={ensureTrailer}
                  />
                )}
                <SwipeCard
                  key={topMovie.id}
                  movie={topMovie}
                  isTop
                  trailer={trailers[topMovie.id] ?? null}
                  trailerLoading={Boolean(loadingTrailers[topMovie.id])}
                  onSwipe={handleSwipeComplete}
                  onOpenInfo={(m) => openModal(m, false)}
                  onRequestTrailer={ensureTrailer}
                  externalTrigger={externalTrigger}
                  showHoldHint={history.length < 3}
                />
              </div>

              {/* Action Controls */}
              <div className="swipe-actions" aria-label="Swipe controls">
                <button
                  type="button"
                  className="swipe-btn small"
                  onClick={handleUndo}
                  disabled={history.length === 0}
                  title="Undo last swipe (Z)"
                  aria-label="Undo last swipe"
                >
                  <RotateCcw size={18} />
                </button>

                <button
                  type="button"
                  className="swipe-btn pass"
                  onClick={() => setExternalTrigger('left')}
                  title="Pass (Left arrow)"
                  aria-label="Pass on movie"
                >
                  <X size={26} strokeWidth={2.4} />
                </button>

                <button
                  type="button"
                  className="swipe-btn small"
                  onClick={() => handleMarkWatched(topMovie)}
                  title="Already watched"
                  aria-label="Mark as already watched"
                >
                  <Check size={18} />
                </button>

                <button
                  type="button"
                  className="swipe-btn like"
                  onClick={() => setExternalTrigger('right')}
                  title="Like / Want to watch (Right arrow)"
                  aria-label="Like movie"
                >
                  <Heart size={25} fill="currentColor" />
                </button>

                <button
                  type="button"
                  className="swipe-btn small"
                  onClick={() => openModal(topMovie, false)}
                  title="Details & synopsis (I)"
                  aria-label="Movie details"
                >
                  <Info size={18} />
                </button>
              </div>

              <p className="swipe-hint">
                Swipe left or right · <strong>Press &amp; hold poster</strong> for portrait preview · Tap for details
              </p>
            </>
          ) : (
            <div className="empty-state">
              <h2>You’ve swiped through this deck!</h2>
              <p>Try switching to All movies or loosening the availability filter to discover more picks.</p>
              <button
                type="button"
                className="btn-solid"
                onClick={() => {
                  setSourceFilter('all');
                  setAvailFilter('all');
                  setServiceFilter('all');
                }}
              >
                Show all movies
              </button>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 2: SHARED MATCHES */}
      {subTab === 'matches' && (
        matchesLoading && !matchesData ? (
          <div className="swipe-loading-box">
            <Loader2 size={18} className="spin" />
            <span>Loading matches…</span>
          </div>
        ) : (
          <MatchesListView
            partners={matchesData?.partners ?? []}
            matches={matchesData?.matches ?? []}
            userServices={currentProfile.services}
            onPreview={(m) => openModal(m, true)}
            onMarkWatched={handleMarkWatched}
            onGoToPartners={() => setSubTab('partners')}
            onGoToDeck={() => setSubTab('deck')}
          />
        )
      )}

      {/* SUBTAB 3: SOLO WATCHLIST */}
      {subTab === 'solo' && (
        matchesLoading && !matchesData ? (
          <div className="swipe-loading-box">
            <Loader2 size={18} className="spin" />
            <span>Loading solo picks…</span>
          </div>
        ) : (
          <SoloWatchListView
            partners={matchesData?.partners ?? []}
            solo={matchesData?.solo ?? []}
            userServices={currentProfile.services}
            onPreview={(m) => openModal(m, true)}
            onMarkWatched={handleMarkWatched}
            onGoToPartners={() => setSubTab('partners')}
            onGoToDeck={() => setSubTab('deck')}
          />
        )
      )}

      {/* SUBTAB 4: PARTNERS & BACKEND SETUP */}
      {subTab === 'partners' && bootstrap && (
        <PartnersSetup
          bootstrap={bootstrap}
          activeToken={token}
          adminKey={adminKey}
          onSelectToken={selectToken}
          onRefresh={async () => {
            await loadBootstrap();
            await loadMatches();
          }}
        />
      )}

      {/* Movie Detail + Portrait Preview Modal */}
      <MovieDetailModal
        movie={detailMovie}
        trailer={detailMovie ? trailers[detailMovie.id] ?? null : null}
        loadingTrailer={detailMovie ? Boolean(loadingTrailers[detailMovie.id]) : false}
        autoPlayPreview={detailAutoPlay}
        onClose={() => setDetailMovie(null)}
        onMarkWatched={handleMarkWatched}
        onLike={
          subTab === 'deck' && detailMovie?.id === topMovie?.id
            ? () => setExternalTrigger('right')
            : undefined
        }
        onDislike={
          subTab === 'deck' && detailMovie?.id === topMovie?.id
            ? () => setExternalTrigger('left')
            : undefined
        }
      />
    </div>
  );
}
