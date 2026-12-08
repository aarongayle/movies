import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, Search, X } from 'lucide-react';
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

function toRtInfo(movie: StreamingMovie): RottenTomatoesInfo {
  return {
    criticsScore: movie.criticsScore,
    criticsCertified: movie.criticsCertified,
    criticsReviewCount: null,
    audienceScore: movie.audienceScore,
    audienceCertified: movie.audienceCertified,
    audienceRatingCount: null,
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
  const [sortBy, setSortBy] = useState<StreamingSortBy>('critics');
  const [searchQuery, setSearchQuery] = useState<string>('');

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

  const { visibleMovies, hiddenByScoreCount } = useMemo(() => {
    if (!data) return { visibleMovies: [], hiddenByScoreCount: 0 };

    const q = searchQuery.trim().toLowerCase();
    const list: StreamingMovie[] = [];
    let hiddenScore = 0;

    for (const movie of data.movies) {
      if (movie.streamingDate < cutoff.iso || movie.streamingDate > data.today) continue;

      if (selectedService !== 'all' && !movie.services.includes(selectedService)) continue;

      if (q && !movie.title.toLowerCase().includes(q)) continue;

      if (minScore > 0 && getEffectiveScore(movie) < minScore) {
        hiddenScore++;
        continue;
      }

      list.push(movie);
    }

    list.sort((a, b) => {
      if (sortBy === 'critics') {
        const ac = a.criticsScore ?? -1;
        const bc = b.criticsScore ?? -1;
        if (bc !== ac) return bc - ac;
        const aa = a.audienceScore ?? -1;
        const ba = b.audienceScore ?? -1;
        if (ba !== aa) return ba - aa;
        return b.streamingDate.localeCompare(a.streamingDate);
      }
      if (sortBy === 'audience') {
        const aa = a.audienceScore ?? -1;
        const ba = b.audienceScore ?? -1;
        if (ba !== aa) return ba - aa;
        const ac = a.criticsScore ?? -1;
        const bc = b.criticsScore ?? -1;
        if (bc !== ac) return bc - ac;
        return b.streamingDate.localeCompare(a.streamingDate);
      }
      if (sortBy === 'newest') {
        if (b.streamingDate !== a.streamingDate) {
          return b.streamingDate.localeCompare(a.streamingDate);
        }
        return (b.criticsScore ?? -1) - (a.criticsScore ?? -1);
      }
      return a.title.localeCompare(b.title);
    });

    return { visibleMovies: list, hiddenByScoreCount: hiddenScore };
  }, [data, cutoff.iso, selectedService, searchQuery, minScore, sortBy]);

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
