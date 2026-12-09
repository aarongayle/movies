import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Flame,
  Heart,
  Info,
  Loader2,
  LogOut,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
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
      loadMatches();
    }
  }, [currentProfile?.id, zip, sourceFilter, availFilter, serviceFilter, loadDeck, loadMatches]);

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

  // Preload top 2 cards for instant press-and-hold preview
  useEffect(() => {
    if (subTab !== 'deck') return;
    deck.slice(0, 2).forEach((m) => ensureTrailer(m));
  }, [deck, subTab, ensureTrailer]);

  const handleSwipeComplete = useCallback(
    async (direction: 'left' | 'right') => {
      const top = deck[0];
      if (!top) return;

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

        loadMatches();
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

  const handleMarkWatched = useCallback(
    async (movie: SwipeMovie) => {
      setDeck((prev) => prev.filter((m) => m.id !== movie.id));
      await submitSwipeVote({ movieId: movie.id, decision: 'watched', movie });
      loadMatches();
    },
    [loadMatches]
  );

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

  // Require Google federated login before swiping or accessing saved matches
  if (!bootstrap?.authenticated || !currentProfile) {
    const loginHref = bootstrap?.loginUrl || '/auth/login?next=%2F%3Ftab%3Dswipe';
    return (
      <section className="onboarding-card">
        <div className="onboarding-badge">
          <Sparkles size={13} />
          <span>Movie Tinder</span>
        </div>
        <h2 className="onboarding-title">Sign in with Google to start swiping.</h2>
        <p className="onboarding-sub">
          Your swipes, learned taste profile, watch-partner matches, and solo watchlist are saved privately to your
          Google account across all your devices.
        </p>

        <a href={loginHref} className="google-signin-btn">
          <GoogleGlyph />
          <span>Continue with Google</span>
        </a>

        <ul className="onboarding-features">
          <li>Swipe left or right on new theater releases, streaming titles, and all-time greats</li>
          <li>Press &amp; hold any movie poster to play a portrait trailer preview</li>
          <li>Pair with any number of watch partners by Google email to see matches &amp; solo picks</li>
        </ul>
      </section>
    );
  }

  const matchCount = matchesData?.matches.length ?? 0;
  const soloPassedCount = matchesData?.solo.filter((s) => s.dislikedBy.length > 0).length ?? 0;
  const topMovie = deck[0] ?? null;
  const nextMovie = deck[1] ?? null;

  return (
    <div className="swipe-root">
      {/* Sub-navigation bar + Signed-in Google Account */}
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
                      {taste.preferredEra && (
                        <span>
                          Era: <strong>{taste.preferredEra}</strong>
                        </span>
                      )}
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
            onMarkWatched={handleMarkWatched}
            onGoToPartners={() => setSubTab('partners')}
            onGoToDeck={() => setSubTab('deck')}
          />
        ))}

      {/* SUBTAB 3: SOLO WATCHLIST */}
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
            onMarkWatched={handleMarkWatched}
            onGoToPartners={() => setSubTab('partners')}
            onGoToDeck={() => setSubTab('deck')}
          />
        ))}

      {/* SUBTAB 4: PARTNERS & ACCOUNT */}
      {subTab === 'partners' && (
        <PartnersSetup
          bootstrap={bootstrap}
          onRefresh={async () => {
            await loadBootstrap();
            await loadMatches();
          }}
        />
      )}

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
