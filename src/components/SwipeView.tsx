import { useCallback, useEffect, useRef, useState } from 'react';
import {
  EyeOff,
  Flame,
  Heart,
  Loader2,
  LogOut,
  RotateCcw,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Star,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  AVAILABLE_STREAMING_SERVICES,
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
  SwipeDecision,
  SwipeMatchesResponse,
  SwipeMovie,
  SwipeSubTab,
  TasteSummary,
  TrailerResolution,
} from '../types';
import { AvailabilityBadges } from './AvailabilityBadges';
import { MatchesListView, SoloWatchListView } from './MatchAndSoloViews';
import { MovieDetailModal } from './MovieDetailModal';
import { PartnersSetup } from './PartnersSetup';
import { SwipeCard, type DragFeedback, type ExternalSwipeTrigger, type SwipeDirection } from './SwipeCard';

interface SwipeViewProps {
  zip: string;
}

function GoogleGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

function directionToDecision(dir: SwipeDirection): SwipeDecision {
  if (dir === 'right') return 'like';
  if (dir === 'up') return 'loved';
  if (dir === 'down') return 'watched';
  if (dir === 'skip') return 'skip';
  return 'dislike';
}

export function SwipeView({ zip }: SwipeViewProps) {
  const [subTab, setSubTab] = useState<SwipeSubTab>('deck');
  const [bootstrap, setBootstrap] = useState<SwipeBootstrapResponse | null>(null);
  const [bootLoading, setBootLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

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
  const [history, setHistory] = useState<Array<{ movie: SwipeMovie; decision: SwipeDecision }>>([]);
  const [externalTrigger, setExternalTrigger] = useState<ExternalSwipeTrigger | null>(null);
  const triggerSeqRef = useRef(0);
  const fireTrigger = useCallback((dir: SwipeDirection) => {
    triggerSeqRef.current += 1;
    setExternalTrigger({ dir, seq: triggerSeqRef.current });
  }, []);
  const [dragFeedback, setDragFeedback] = useState<DragFeedback>({
    dx: 0,
    dy: 0,
    progress: 0,
    intent: null,
  });

  // Matches & Solo state
  const [matchesData, setMatchesData] = useState<SwipeMatchesResponse | null>(null);
  const [matchesLoading, setMatchesLoading] = useState(false);
  const [badgeCounts, setBadgeCounts] = useState<{ matches: number; solo: number }>({ matches: 0, solo: 0 });

  // Full-stage Tinder Match Celebration overlay
  const [matchOverlay, setMatchOverlay] = useState<{ movie: SwipeMovie; partners: PartnerBadge[] } | null>(null);

  // Trailer & detail cache (preloads top 2 cards for instant press-and-hold!)
  const [trailers, setTrailers] = useState<Record<string, TrailerResolution>>({});
  const [loadingTrailers, setLoadingTrailers] = useState<Record<string, boolean>>({});
  const trailersRef = useRef<Record<string, TrailerResolution>>({});
  const inflightRef = useRef<Set<string>>(new Set());

  // Detail modal
  const [detailMovie, setDetailMovie] = useState<SwipeMovie | null>(null);
  const [detailAutoPlay, setDetailAutoPlay] = useState(false);

  const loadBootstrap = useCallback(async () => {
    setBootLoading(true);
    setBootError(null);
    try {
      const res = await fetchSwipeBootstrap();
      setBootstrap(res);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Failed to load Movie Tinder.');
    } finally {
      setBootLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  const currentProfile = bootstrap?.authenticated ? bootstrap.currentProfile : null;

  const loadDeck = useCallback(async () => {
    if (!currentProfile) return;
    setDeckLoading(true);
    setDeckError(null);
    try {
      const res = await fetchSwipeDeck({
        zip,
        source: sourceFilter,
        availability: availFilter,
        service: serviceFilter,
      });
      setDeck(res.deck);
      setTaste(res.taste);
      if (typeof res.matchCount === 'number' || typeof res.soloPassedCount === 'number') {
        setBadgeCounts({
          matches: res.matchCount ?? 0,
          solo: res.soloPassedCount ?? 0,
        });
      }
    } catch (err) {
      setDeckError(err instanceof Error ? err.message : 'Failed to load swipe deck.');
    } finally {
      setDeckLoading(false);
    }
  }, [currentProfile, zip, sourceFilter, availFilter, serviceFilter]);

  const loadMatches = useCallback(async () => {
    if (!currentProfile) return;
    setMatchesLoading(true);
    try {
      const res = await fetchSwipeMatches(zip);
      setMatchesData(res);
      setTaste(res.taste);
    } catch {
      // non-fatal
    } finally {
      setMatchesLoading(false);
    }
  }, [currentProfile, zip]);

  useEffect(() => {
    if (currentProfile) {
      loadDeck();
    }
  }, [currentProfile?.id, zip, sourceFilter, availFilter, serviceFilter, loadDeck]);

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

  useEffect(() => {
    if (subTab !== 'deck') return;
    deck.slice(0, 2).forEach((m) => ensureTrailer(m));
  }, [deck, subTab, ensureTrailer]);

  const handleSwipeComplete = useCallback(
    async (direction: SwipeDirection) => {
      const top = deck[0];
      if (!top) return;

      const decision = directionToDecision(direction);
      setExternalTrigger(null);
      setDragFeedback({ dx: 0, dy: 0, progress: 0, intent: null });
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
          movieId: top.id,
          decision,
          movie: snapshotMovie,
        });

        if (res.instantMatches && res.instantMatches.length > 0) {
          setMatchOverlay({ movie: snapshotMovie, partners: res.instantMatches });
          setBadgeCounts((prev) => ({ ...prev, matches: prev.matches + 1 }));
        }

        if (deck.length <= 5) {
          loadDeck();
        }
      } catch {
        setDeck((prev) => [top, ...prev]);
      }
    },
    [deck, loadMatches, loadDeck]
  );

  const handleUndo = useCallback(async () => {
    const last = history[0];
    if (!last) return;
    setHistory((prev) => prev.slice(1));
    setDeck((prev) => [last.movie, ...prev]);
    try {
      await undoSwipeVote(last.movie.id);
      loadMatches();
    } catch {
      // ignore
    }
  }, [history, loadMatches]);

  const handleMarkWatchedFromList = useCallback(
    async (movie: SwipeMovie, decision: SwipeDecision = 'watched') => {
      setDeck((prev) => prev.filter((m) => m.id !== movie.id));
      await submitSwipeVote({ movieId: movie.id, decision, movie });
      loadMatches();
    },
    [loadMatches]
  );

  // Keyboard shortcuts on desktop when on Swipe deck
  useEffect(() => {
    if (subTab !== 'deck' || detailMovie || matchOverlay || !deck[0]) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        fireTrigger('left');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        fireTrigger('right');
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        fireTrigger('up');
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        fireTrigger('down');
      } else if ((e.key === 's' || e.key === 'S') && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        fireTrigger('skip');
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
  }, [subTab, detailMovie, matchOverlay, deck, handleUndo, ensureTrailer, fireTrigger]);

  const openModal = (movie: SwipeMovie, autoPlay = false) => {
    ensureTrailer(movie);
    setDetailAutoPlay(autoPlay);
    setDetailMovie(movie);
  };

  if (bootLoading) {
    return (
      <div className="tinder-shell">
        <div className="tinder-loading-box">
          <Loader2 size={22} className="spin" />
          <span>Loading Movie Tinder…</span>
        </div>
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

  // Google federated sign-in gate (sleek dark Tinder welcome card)
  if (!bootstrap?.authenticated || !currentProfile) {
    const loginHref = bootstrap?.loginUrl || '/auth/login?next=%2F%3Ftab%3Dswipe';
    return (
      <div className="tinder-shell">
        <section className="tinder-signin-card">
          <div className="tinder-flame-badge">
            <Flame size={22} fill="currentColor" />
          </div>
          <h2 className="tinder-signin-title">Movie Tinder</h2>
          <p className="tinder-signin-sub">
            Sign in with Google to swipe movies, match with your watch partners, and build your personal taste profile
            across new releases and all-time greats.
          </p>

          <a href={loginHref} className="google-signin-btn dark-card-btn">
            <GoogleGlyph />
            <span>Continue with Google</span>
          </a>

          <div className="tinder-legend-grid">
            <div className="legend-pill watch">
              <Heart size={13} fill="currentColor" />
              <span>Swipe right to watch</span>
            </div>
            <div className="legend-pill loved">
              <Star size={13} fill="currentColor" />
              <span>Swipe up if seen &amp; loved</span>
            </div>
            <div className="legend-pill nope">
              <X size={13} />
              <span>Swipe left to skip</span>
            </div>
            <div className="legend-pill hold">
              <Sparkles size={13} />
              <span>Hold poster for trailer</span>
            </div>
          </div>
        </section>
      </div>
    );
  }

  const matchCount = matchesData ? matchesData.matches.length : badgeCounts.matches;
  const soloPassedCount = matchesData
    ? matchesData.solo.filter((s) => s.dislikedBy.length > 0).length
    : badgeCounts.solo;
  const visibleStack = deck.slice(0, 3);
  const topMovie = deck[0] ?? null;
  const hasActiveFilter = sourceFilter !== 'all' || availFilter !== 'all' || serviceFilter !== 'all';

  // Ambient Tinder drag glow class
  const glowClass =
    dragFeedback.progress > 0.12 && dragFeedback.intent
      ? `glow-${dragFeedback.intent}`
      : '';

  return (
    <div className="swipe-root">
      {/* Dark Tinder-style Top Navigation Bar */}
      {subTab === 'deck' ? (
        <div className={`tinder-shell ${glowClass}`}>
          <div className="tinder-topbar">
            <div className="tinder-nav-pills" role="tablist" aria-label="Movie Tinder views">
              <button
                type="button"
                role="tab"
                aria-selected
                className="tinder-nav-pill active"
                onClick={() => setSubTab('deck')}
              >
                <Flame size={14} fill="currentColor" />
                <span>Swipe</span>
              </button>
              <button
                type="button"
                role="tab"
                className="tinder-nav-pill"
                onClick={() => {
                  setSubTab('matches');
                  loadMatches();
                }}
              >
                <Heart size={13} />
                <span>Matches</span>
                {matchCount > 0 && <span className="tinder-badge-dot">{matchCount}</span>}
              </button>
              <button
                type="button"
                role="tab"
                className="tinder-nav-pill"
                onClick={() => {
                  setSubTab('solo');
                  loadMatches();
                }}
              >
                <User size={13} />
                <span>Solo</span>
                {soloPassedCount > 0 && <span className="tinder-badge-dot muted">{soloPassedCount}</span>}
              </button>
              <button
                type="button"
                role="tab"
                className="tinder-nav-pill"
                onClick={() => setSubTab('partners')}
              >
                <Users size={13} />
                <span>Partners</span>
              </button>
            </div>

            <div className="tinder-topbar-actions">
              <button
                type="button"
                className={`tinder-icon-pill ${showTastePanel ? 'active' : ''}`}
                onClick={() => {
                  setShowTastePanel((v) => !v);
                  setShowFilters(false);
                }}
                title="Your learned taste profile"
              >
                <Sparkles size={14} />
                <span className="hide-xs">{taste?.ready ? 'Taste' : `${taste?.totalSwipes ?? 0}/4`}</span>
              </button>

              <button
                type="button"
                className={`tinder-icon-pill ${showFilters || hasActiveFilter ? 'active' : ''}`}
                onClick={() => {
                  setShowFilters((v) => !v);
                  setShowTastePanel(false);
                }}
                title="Filter deck by release era or streaming service"
              >
                <SlidersHorizontal size={14} />
                {hasActiveFilter && <span className="filter-dot" />}
              </button>

              <button
                type="button"
                className="tinder-avatar-btn"
                style={{ background: currentProfile.avatarColor }}
                onClick={() => setSubTab('partners')}
                title={`Signed in as ${currentProfile.email ?? currentProfile.name}`}
                aria-label="Account and watch partners"
              >
                {currentProfile.name.slice(0, 1).toUpperCase()}
              </button>
            </div>
          </div>

          {/* Sleek Dark Glass Filter Popover */}
          {showFilters && (
            <div className="tinder-popover">
              <div className="tinder-popover-row">
                <span className="tinder-popover-label">Movies</span>
                <div className="tinder-chip-group">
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
                      className={`tinder-filter-chip ${sourceFilter === val ? 'active' : ''}`}
                      onClick={() => setSourceFilter(val)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tinder-popover-row">
                <span className="tinder-popover-label">Watch on</span>
                <div className="tinder-chip-group">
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
                      className={`tinder-filter-chip ${availFilter === val && serviceFilter === 'all' ? 'active' : ''}`}
                      onClick={() => {
                        setAvailFilter(val);
                        setServiceFilter('all');
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="tinder-popover-row">
                <span className="tinder-popover-label">Service</span>
                <div className="tinder-chip-group">
                  <button
                    type="button"
                    className={`tinder-filter-chip ${serviceFilter === 'all' ? 'active' : ''}`}
                    onClick={() => setServiceFilter('all')}
                  >
                    Any
                  </button>
                  {AVAILABLE_STREAMING_SERVICES.map((svc) => (
                    <button
                      key={svc}
                      type="button"
                      className={`tinder-filter-chip ${serviceFilter === svc ? 'active' : ''}`}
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
            </div>
          )}

          {/* Sleek Dark Glass Learned Taste Popover */}
          {showTastePanel && taste && (
            <div className="tinder-popover">
              {taste.ready ? (
                <div className="taste-grid dark">
                  <div>
                    <div className="tinder-popover-label">Top Genres</div>
                    <div className="tinder-chip-group">
                      {taste.topGenres.length > 0 ? (
                        taste.topGenres.map((g) => (
                          <span key={g.name} className="tinder-taste-pill positive">
                            {g.name}
                          </span>
                        ))
                      ) : (
                        <span className="tinder-muted">Swipe a few more to sharpen</span>
                      )}
                    </div>
                  </div>
                  {taste.topDirectors.length > 0 && (
                    <div>
                      <div className="tinder-popover-label">Favorite Directors</div>
                      <div className="tinder-chip-group">
                        {taste.topDirectors.map((d) => (
                          <span key={d.name} className="tinder-taste-pill">
                            {d.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {taste.topStudios && taste.topStudios.length > 0 && (
                    <div>
                      <div className="tinder-popover-label">Favorite Studios</div>
                      <div className="tinder-chip-group">
                        {taste.topStudios.map((s) => (
                          <span key={s.name} className="tinder-taste-pill">
                            {s.name}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  <div>
                    <div className="tinder-popover-label">Your Profile</div>
                    <div className="tinder-taste-stats">
                      {taste.vibeEnabled && <span>Neural Vibe Matching: <strong>Active</strong></span>}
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
                        {taste.likeCount} watchlist · {taste.watchedCount} seen · {taste.dislikeCount} nope
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="tinder-muted">
                  Swipe {Math.max(1, 4 - taste.totalSwipes)} more{' '}
                  {4 - taste.totalSwipes === 1 ? 'movie' : 'movies'} — tip: swipe <strong>up</strong> on movies
                  you’ve already seen &amp; loved so we learn your taste without adding them to your watchlist.
                </p>
              )}
            </div>
          )}

          {deckError && (
            <div className="tinder-error">
              <span>{deckError}</span>
              <button type="button" className="tinder-filter-chip active" onClick={loadDeck}>
                Retry
              </button>
            </div>
          )}

          {/* Hero Portrait Card Stack */}
          <div className="tinder-stage-body">
            {deckLoading && deck.length === 0 ? (
              <div className="tinder-card-skeleton">
                <Loader2 size={26} className="spin" />
                <span>Curating your deck…</span>
              </div>
            ) : topMovie ? (
              <>
                <div className="tinder-deck-stack">
                  {[...visibleStack].reverse().map((movie, revIdx) => {
                    const stackIndex = visibleStack.length - 1 - revIdx;
                    return (
                      <SwipeCard
                        key={movie.id}
                        movie={movie}
                        stackIndex={stackIndex}
                        underProgress={stackIndex > 0 ? dragFeedback.progress : 0}
                        trailer={trailers[movie.id] ?? null}
                        trailerLoading={Boolean(loadingTrailers[movie.id])}
                        onSwipe={handleSwipeComplete}
                        onDragChange={stackIndex === 0 ? setDragFeedback : undefined}
                        onOpenInfo={(m) => openModal(m, false)}
                        onRequestTrailer={ensureTrailer}
                        externalTrigger={stackIndex === 0 ? externalTrigger : null}
                        showHoldHint={history.length < 3}
                      />
                    );
                  })}
                </div>

                {/* Iconic 5-Button Floating Tinder Dock with Clear Labels */}
                <div className="tinder-dock" aria-label="Swipe actions">
                  <div className="tinder-dock-item">
                    <button
                      type="button"
                      className="dock-btn dock-sm dock-rewind"
                      onClick={handleUndo}
                      disabled={history.length === 0}
                      title="Undo last swipe (Z)"
                      aria-label="Undo last swipe"
                    >
                      <RotateCcw size={18} strokeWidth={2.3} />
                    </button>
                    <span className="dock-label">Undo</span>
                  </div>

                  <div className="tinder-dock-item">
                    <button
                      type="button"
                      className={`dock-btn dock-lg dock-nope ${dragFeedback.intent === 'left' ? 'is-hot' : ''}`}
                      onClick={() => fireTrigger('left')}
                      title="Not interested (Swipe Left / ←)"
                      aria-label="Nope"
                    >
                      <X size={30} strokeWidth={2.8} />
                    </button>
                    <span className="dock-label nope">Nope</span>
                  </div>

                  <div className="tinder-dock-item">
                    <button
                      type="button"
                      className={`dock-btn dock-md dock-loved ${dragFeedback.intent === 'up' ? 'is-hot' : ''}`}
                      onClick={() => fireTrigger('up')}
                      title="Already seen & loved it — teaches your taste without adding to rewatch queue (Swipe Up / ↑)"
                      aria-label="Seen and loved it"
                    >
                      <Star size={22} fill="currentColor" />
                    </button>
                    <span className="dock-label loved">Seen &amp; Loved</span>
                  </div>

                  <div className="tinder-dock-item">
                    <button
                      type="button"
                      className={`dock-btn dock-lg dock-watch ${dragFeedback.intent === 'right' ? 'is-hot' : ''}`}
                      onClick={() => fireTrigger('right')}
                      title="Want to watch — matches with watch partners (Swipe Right / →)"
                      aria-label="Want to watch"
                    >
                      <Heart size={28} fill="currentColor" />
                    </button>
                    <span className="dock-label watch">Watch</span>
                  </div>

                  <div className="tinder-dock-item">
                    <button
                      type="button"
                      className={`dock-btn dock-sm dock-meh ${dragFeedback.intent === 'down' ? 'is-hot' : ''}`}
                      onClick={() => fireTrigger('down')}
                      title="Already seen it, meh (Swipe Down / ↓)"
                      aria-label="Seen it, meh"
                    >
                      <EyeOff size={18} strokeWidth={2.2} />
                    </button>
                    <span className="dock-label">Seen · Meh</span>
                  </div>
                </div>

                <div className="tinder-skip-row">
                  <button
                    type="button"
                    className="tinder-skip-btn"
                    onClick={() => fireTrigger('skip')}
                    title="Skip without affecting your taste or partner lists (S)"
                  >
                    <SkipForward size={13} />
                    <span>Skip (no judgment)</span>
                  </button>
                </div>

                <p className="tinder-gesture-tip">
                  <span>← Nope</span>
                  <span className="sep">·</span>
                  <span>↑ Seen &amp; Loved</span>
                  <span className="sep">·</span>
                  <span>→ Watch</span>
                  <span className="sep">·</span>
                  <span>↓ Seen · Meh</span>
                  <span className="sep">·</span>
                  <span>Hold for trailer</span>
                </p>
              </>
            ) : (
              <div className="tinder-empty">
                <h2>You’ve swiped every movie in this filter</h2>
                <p>Switch back to All movies or widen availability to keep discovering.</p>
                <button
                  type="button"
                  className="tinder-cta-btn"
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

          {/* Full-Stage Tinder "IT'S A MATCH!" Celebration Overlay */}
          {matchOverlay && (
            <div className="match-celebration" role="dialog" aria-label="It's a match">
              <div className="match-celebration-inner">
                <div className="match-celebration-eyebrow">IT’S A MATCH!</div>
                <p className="match-celebration-sub">
                  You and <strong>{matchOverlay.partners.map((p) => p.name).join(' & ')}</strong> both want to watch
                </p>

                <div className="match-celebration-visual">
                  {matchOverlay.movie.posterUrl && (
                    <img
                      src={matchOverlay.movie.posterUrl}
                      alt={matchOverlay.movie.title}
                      className="match-celebration-poster"
                    />
                  )}
                  <div className="match-celebration-avatars">
                    <span className="match-big-avatar" style={{ background: currentProfile.avatarColor }}>
                      {currentProfile.name.slice(0, 1).toUpperCase()}
                    </span>
                    {matchOverlay.partners.map((p) => (
                      <span key={p.id} className="match-big-avatar" style={{ background: p.avatarColor }}>
                        {p.name.slice(0, 1).toUpperCase()}
                      </span>
                    ))}
                  </div>
                </div>

                <h3 className="match-celebration-title">{matchOverlay.movie.title}</h3>
                <AvailabilityBadges availability={matchOverlay.movie.availability} onCard />

                <div className="match-celebration-actions">
                  <button
                    type="button"
                    className="tinder-cta-btn"
                    onClick={() => {
                      setMatchOverlay(null);
                      setSubTab('matches');
                    }}
                  >
                    View Matches
                  </button>
                  <button
                    type="button"
                    className="tinder-ghost-btn"
                    onClick={() => setMatchOverlay(null)}
                  >
                    Keep Swiping
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Clean Sub-Nav Bar for Matches / Solo / Partners list views */}
          <div className="swipe-subbar">
            <div className="segmented" role="tablist" aria-label="Swipe sections">
              <button
                type="button"
                role="tab"
                className="seg-btn"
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
                {bootstrap.partners.length > 0 && (
                  <span className="subtab-count muted">{bootstrap.partners.length}</span>
                )}
              </button>
            </div>

            <div className="swipe-profile-bar">
              <button
                type="button"
                className="active-profile-pill clickable"
                onClick={() => setSubTab('partners')}
                title={`Signed in as ${currentProfile.email ?? currentProfile.name}`}
              >
                <span className="mini-dot" style={{ background: currentProfile.avatarColor }} />
                <span>{currentProfile.name}</span>
              </button>
              {bootstrap.authMode === 'google' && (
                <a
                  href={bootstrap.logoutUrl || '/auth/logout'}
                  className="btn-plain"
                  title={`Sign out (${currentProfile.email ?? ''})`}
                >
                  <LogOut size={13} />
                  <span>Sign out</span>
                </a>
              )}
            </div>
          </div>

          {subTab === 'matches' &&
            (matchesLoading && !matchesData ? (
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
                onMarkWatched={(m) => handleMarkWatchedFromList(m, 'loved')}
                onGoToPartners={() => setSubTab('partners')}
                onGoToDeck={() => setSubTab('deck')}
              />
            ))}

          {subTab === 'solo' &&
            (matchesLoading && !matchesData ? (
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
                onMarkWatched={(m) => handleMarkWatchedFromList(m, 'loved')}
                onGoToPartners={() => setSubTab('partners')}
                onGoToDeck={() => setSubTab('deck')}
              />
            ))}

          {subTab === 'partners' && (
            <PartnersSetup
              bootstrap={bootstrap}
              onRefresh={async () => {
                await loadBootstrap();
                await loadMatches();
              }}
            />
          )}
        </>
      )}

      <MovieDetailModal
        movie={detailMovie}
        trailer={detailMovie ? trailers[detailMovie.id] ?? null : null}
        loadingTrailer={detailMovie ? Boolean(loadingTrailers[detailMovie.id]) : false}
        autoPlayPreview={detailAutoPlay}
        onClose={() => setDetailMovie(null)}
        onMarkWatched={(m) => handleMarkWatchedFromList(m, 'loved')}
        onLike={
          subTab === 'deck' && detailMovie?.id === topMovie?.id
            ? () => fireTrigger('right')
            : undefined
        }
        onDislike={
          subTab === 'deck' && detailMovie?.id === topMovie?.id
            ? () => fireTrigger('left')
            : undefined
        }
      />
    </div>
  );
}
