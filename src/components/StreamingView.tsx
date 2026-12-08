import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Flame, Search, X } from 'lucide-react';
import { fetchStreamingMovies } from '../api';
import type { RottenTomatoesInfo, StreamingMovie, StreamingResponse, StreamingSortBy } from '../types';
import { ScoreBadge } from './ScoreBadge';
import { SkeletonList } from './SkeletonList';

const MONTH_PRESETS = [1, 2, 3, 6, 12];
const SCORE_OPTIONS = [
  { value: 0, label: 'Any score' },
  { value: 60, label: 'RT 60%+' },
  { value: 75, label: 'RT 75%+' },
  { value: 85, label: 'RT 85%+' },
];

function subtractMonthsIso(todayIso: string, months: number): { iso: string; label: string } {
  const [y, m, d] = todayIso.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1 - months, d || 1);
  const iso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  const label = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  return { iso, label };
}

function formatRelativeAge(streamingIso: string, todayIso: string): string {
  const s = new Date(`${streamingIso}T12:00:00Z`).getTime();
  const t = new Date(`${todayIso}T12:00:00Z`).getTime();
  const diffDays = Math.max(0, Math.round((t - s) / (24 * 60 * 60 * 1000)));
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays} days ago`;
  const weeks = Math.round(diffDays / 7);
  if (diffDays < 35) return weeks === 1 ? '1 week ago' : `${weeks} weeks ago`;
  const months = Math.max(1, Math.round(diffDays / 30.4));
  return months === 1 ? '1 month ago' : `${months} months ago`;
}

function formatMoney(usd: number): string {
  if (usd >= 1e9) return `$${(usd / 1e9).toFixed(1)}B`;
  if (usd >= 1e8) return `$${Math.round(usd / 1e6)}M`;
  if (usd >= 1e6) return `$${(usd / 1e6).toFixed(1)}M`;
  return `$${Math.round(usd / 1e3)}K`;
}

function formatMonthYear(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

function toRtInfo(movie: StreamingMovie): RottenTomatoesInfo {
  return {
    criticsScore: movie.criticsScore,
    criticsCertified: movie.criticsCertified,
    criticsReviewCount: movie.criticReviewCount,
    audienceScore: movie.audienceScore,
    audienceCertified: movie.audienceCertified,
    audienceRatingCount: movie.audienceRatingCount
      ? `${movie.audienceRatingCount.toLocaleString('en-US')}+ ${movie.audienceVerified ? 'verified ratings' : 'ratings'}`
      : null,
    consensus: null,
    url: movie.rtUrl,
    matchedTitle: movie.title,
  };
}

function getEffectiveScore(movie: StreamingMovie): number {
  if (movie.criticsScore !== null) return movie.criticsScore;
  if (movie.audienceScore !== null) return movie.audienceScore;
  return -1;
}

export function StreamingView() {
  const [data, setData] = useState<StreamingResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [months, setMonths] = useState<number>(3);
  const [customInput, setCustomInput] = useState<string>('3');
  const [minScore, setMinScore] = useState<number>(0);
  const [selectedService, setSelectedService] = useState<string>('all');
  const [sortBy, setSortBy] = useState<StreamingSortBy>('popular');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [missedOnly, setMissedOnly] = useState<boolean>(false);
  const [showLesserKnown, setShowLesserKnown] = useState<boolean>(false);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    setLoading(true);
    setError(null);

    fetchStreamingMovies(controller.signal)
      .then((res) => {
        if (!active) return;
        setData(res);
        setLoading(false);
      })
      .catch((err) => {
        if (!active || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Failed to load streaming releases.');
        setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const applyMonths = (next: number) => {
    const clamped = Math.max(1, Math.min(36, Math.round(next)));
    setMonths(clamped);
    setCustomInput(String(clamped));
  };

  const cutoff = useMemo(() => {
    const todayIso = data?.today || new Date().toISOString().slice(0, 10);
    return subtractMonthsIso(todayIso, months);
  }, [data?.today, months]);

  const { visibleMovies, hiddenByScoreCount, hiddenLesserCount } = useMemo(() => {
    if (!data) return { visibleMovies: [], hiddenByScoreCount: 0, hiddenLesserCount: 0 };

    const q = searchQuery.trim().toLowerCase();
    const list: StreamingMovie[] = [];
    let hiddenScore = 0;
    let hiddenLesser = 0;

    for (const movie of data.movies) {
      if (movie.streamingDate < cutoff.iso || movie.streamingDate > data.today) continue;

      if (selectedService !== 'all' && !movie.services.includes(selectedService)) continue;

      if (q && !movie.title.toLowerCase().includes(q)) continue;

      if (missedOnly && !movie.missedInTheaters) continue;

      // Searching by name should always find it, however obscure.
      if (!showLesserKnown && !q && movie.lesserKnown) {
        hiddenLesser++;
        continue;
      }

      if (minScore > 0 && getEffectiveScore(movie) < minScore) {
        hiddenScore++;
        continue;
      }

      list.push(movie);
    }

    const byPopularity = (a: StreamingMovie, b: StreamingMovie) =>
      b.popularity - a.popularity || b.streamingDate.localeCompare(a.streamingDate);
    const desc = (x: number | null, y: number | null) => (y ?? -1) - (x ?? -1);

    list.sort((a, b) => {
      switch (sortBy) {
        case 'popular':
          return byPopularity(a, b);
        case 'boxOffice':
          return desc(a.boxOfficeUsd, b.boxOfficeUsd) || byPopularity(a, b);
        case 'critics':
          return desc(a.criticsScore, b.criticsScore) || byPopularity(a, b);
        case 'audience':
          return desc(a.audienceScore, b.audienceScore) || byPopularity(a, b);
        case 'newest':
          return b.streamingDate.localeCompare(a.streamingDate) || b.popularity - a.popularity;
        default:
          return a.title.localeCompare(b.title);
      }
    });

    return { visibleMovies: list, hiddenByScoreCount: hiddenScore, hiddenLesserCount: hiddenLesser };
  }, [data, cutoff.iso, selectedService, searchQuery, minScore, sortBy, missedOnly, showLesserKnown]);

  return (
    <>
      <section className="controls" aria-label="Streaming filters">
        <div className="controls-row">
          <div className="months-control">
            <span className="control-inline-label">Started streaming in past</span>
            <div className="segmented" role="group" aria-label="Months window">
              {MONTH_PRESETS.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`seg-btn ${months === m ? 'active' : ''}`}
                  onClick={() => applyMonths(m)}
                >
                  {m} {m === 1 ? 'mo' : 'mo'}
                </button>
              ))}
            </div>
            <label className="custom-months-wrap" title="Custom number of months (1–36)">
              <input
                type="number"
                min={1}
                max={36}
                className="custom-months-input"
                value={customInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setCustomInput(val);
                  const n = Number(val);
                  if (Number.isFinite(n) && n >= 1 && n <= 36) {
                    setMonths(Math.round(n));
                  }
                }}
                onBlur={() => setCustomInput(String(months))}
                aria-label="Custom months"
              />
              <span>months</span>
            </label>
          </div>

          <div className="search-wrap">
            <Search size={14} className="search-icon" />
            <input
              type="text"
              className="search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter streaming movies…"
              aria-label="Filter streaming movies"
            />
            {searchQuery && (
              <button
                type="button"
                className="search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        <div className="controls-row">
          <div className="filter-groups">
            <div className="segmented" role="group" aria-label="Release type">
              <button
                type="button"
                className={`seg-btn ${!missedOnly ? 'active' : ''}`}
                onClick={() => setMissedOnly(false)}
              >
                Everything
              </button>
              <button
                type="button"
                className={`seg-btn ${missedOnly ? 'active' : ''}`}
                onClick={() => setMissedOnly(true)}
                title="Movies that had a real theatrical run (wide release or $10M+ box office)"
              >
                Missed in theaters
              </button>
            </div>
            <div className="segmented" role="group" aria-label="Minimum Rotten Tomatoes score">
              {SCORE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`seg-btn ${minScore === opt.value ? 'active' : ''}`}
                  onClick={() => setMinScore(opt.value)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <select
            className="sort-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as StreamingSortBy)}
            aria-label="Sort streaming movies"
          >
            <option value="popular">Sort: Most Popular</option>
            <option value="boxOffice">Sort: Box Office</option>
            <option value="critics">Sort: Highest Critics Score</option>
            <option value="audience">Sort: Highest Audience Score</option>
            <option value="newest">Sort: Newest on Streaming</option>
            <option value="title">Sort: Title (A–Z)</option>
          </select>
        </div>

        {data && data.services.length > 0 && (
          <div className="theaters-strip" aria-label="Streaming services">
            <span className="theaters-label">Service:</span>
            <button
              type="button"
              className={`theater-chip ${selectedService === 'all' ? 'selected' : ''}`}
              onClick={() => setSelectedService('all')}
            >
              All services
            </button>
            {data.services.map((svc) => (
              <button
                key={svc}
                type="button"
                className={`theater-chip ${selectedService === svc ? 'selected' : ''}`}
                onClick={() => setSelectedService(selectedService === svc ? 'all' : svc)}
              >
                {svc}
              </button>
            ))}
          </div>
        )}
      </section>

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="btn-plain" onClick={() => window.location.reload()}>
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <SkeletonList />
      ) : data ? (
        <>
          <div className="status-bar">
            <div>
              <span>
                {visibleMovies.length} {visibleMovies.length === 1 ? 'movie' : 'movies'} started streaming since{' '}
                {cutoff.label}
              </span>
              {hiddenLesserCount > 0 && (
                <>
                  {' · '}
                  <span>{hiddenLesserCount} lesser-known hidden</span>
                  {' · '}
                  <button type="button" className="text-link-btn" onClick={() => setShowLesserKnown(true)}>
                    Show
                  </button>
                </>
              )}
              {showLesserKnown && (
                <>
                  {' · '}
                  <button type="button" className="text-link-btn" onClick={() => setShowLesserKnown(false)}>
                    Hide lesser-known
                  </button>
                </>
              )}
              {hiddenByScoreCount > 0 && (
                <>
                  {' · '}
                  <span>
                    {hiddenByScoreCount} hidden below {minScore}%
                  </span>
                  {' · '}
                  <button type="button" className="text-link-btn" onClick={() => setMinScore(0)}>
                    Show all
                  </button>
                </>
              )}
            </div>
          </div>

          {visibleMovies.length > 0 ? (
            <main className="movie-list">
              {visibleMovies.map((movie) => {
                const isRotten = movie.criticsScore !== null && movie.criticsScore < 60;
                return (
                  <article key={movie.id} className={`movie-row streaming-row ${isRotten ? 'is-rotten' : ''}`}>
                    <div className="movie-poster-wrap">
                      {movie.posterUrl ? (
                        <img
                          src={movie.posterUrl}
                          alt={movie.title}
                          className="movie-poster"
                          loading="lazy"
                        />
                      ) : (
                        <div className="movie-poster-fallback" aria-hidden="true">
                          {movie.title.slice(0, 1)}
                        </div>
                      )}
                    </div>

                    <div className="movie-body">
                      <div className="movie-header">
                        <div className="movie-title-col">
                          <h2 className="movie-title">
                            <a href={movie.rtUrl} target="_blank" rel="noopener noreferrer">
                              {movie.title}
                            </a>
                          </h2>
                          <div className="movie-meta">
                            <span>Started streaming {movie.streamingDateLabel}</span>
                            <span className="meta-sep">·</span>
                            <span>{formatRelativeAge(movie.streamingDate, data.today)}</span>
                          </div>
                          {(movie.theatricalDate || movie.boxOfficeUsd || (movie.popularRank && movie.popularRank <= 50)) && (
                            <div className="movie-meta streaming-size-meta">
                              {movie.popularRank && movie.popularRank <= 50 && (
                                <span className="trending-tag" title="Rank on Rotten Tomatoes' popular-at-home list">
                                  <Flame size={12} />#{movie.popularRank} on RT
                                </span>
                              )}
                              {movie.theatricalDate && (
                                <span>
                                  In theaters {formatMonthYear(movie.theatricalDate)}
                                  {movie.theatricalRelease === 'limited' ? ' (limited)' : ''}
                                </span>
                              )}
                              {movie.boxOfficeUsd && (
                                <span title="US box office gross">{formatMoney(movie.boxOfficeUsd)} box office</span>
                              )}
                            </div>
                          )}
                        </div>

                        <ScoreBadge rt={toRtInfo(movie)} />
                      </div>

                      <div className="streaming-meta-footer">
                        <div className="service-tags">
                          {movie.services.length > 0 ? (
                            movie.services.map((svc) => (
                              <span key={svc} className="service-tag">
                                {svc}
                              </span>
                            ))
                          ) : (
                            <span className="service-tag muted">At Home / Digital</span>
                          )}
                        </div>

                        <a
                          href={movie.rtUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="showing-theater-link streaming-rt-link"
                        >
                          <span>Where to watch &amp; reviews</span>
                          <ArrowUpRight size={13} />
                        </a>
                      </div>
                    </div>
                  </article>
                );
              })}
            </main>
          ) : (
            <div className="empty-state">
              <h2>No matching streaming movies</h2>
              <p>
                Try widening the month range, lowering the Rotten Tomatoes score threshold, or switching streaming
                services.
              </p>
              <button
                type="button"
                className="btn-plain"
                onClick={() => {
                  applyMonths(6);
                  setMinScore(0);
                  setMissedOnly(false);
                  setShowLesserKnown(true);
                  setSelectedService('all');
                  setSearchQuery('');
                }}
              >
                Reset filters
              </button>
            </div>
          )}
        </>
      ) : null}
    </>
  );
}
