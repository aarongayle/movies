import { useEffect, useMemo, useState } from 'react';
import { HOME_ZIP, detectIpLocation, fetchShowtimes, getUpcomingDates } from './api';
import { FilterBar } from './components/FilterBar';
import { Header } from './components/Header';
import { MovieRow } from './components/MovieRow';
import { SkeletonList } from './components/SkeletonList';
import { StreamingView } from './components/StreamingView';
import { SwipeView } from './components/SwipeView';
import type {
  AppTab,
  ChainFilter,
  MovieEntry,
  ShowtimesResponse,
  SortBy,
  TheaterShowing,
  TimeFilter,
} from './types';

const ZIP_STORAGE_KEY = 'movies:zip';

function getInitialZip(): string {
  try {
    const params = new URLSearchParams(window.location.search);
    const urlZip = params.get('zip')?.trim();
    if (urlZip && /^\d{5}$/.test(urlZip)) {
      return urlZip;
    }
    const saved = window.localStorage.getItem(ZIP_STORAGE_KEY)?.trim();
    if (saved && /^\d{5}$/.test(saved)) {
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return HOME_ZIP;
}

function getInitialTab(): AppTab {
  try {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    if (tab === 'streaming') return 'streaming';
    if (tab === 'swipe') return 'swipe';
  } catch {
    // Ignore URL errors
  }
  return 'theaters';
}

function getEffectiveScore(movie: MovieEntry): number {
  if (movie.rt.criticsScore !== null) return movie.rt.criticsScore;
  if (movie.rt.audienceScore !== null) return movie.rt.audienceScore;
  return -1;
}

function getNextShowtimeMinutes(showings: TheaterShowing[]): number {
  let min = Number.POSITIVE_INFINITY;
  for (const sh of showings) {
    for (const f of sh.formats) {
      for (const st of f.showtimes) {
        if (!st.expired && !st.isSoldOut && st.minutesFromMidnight < min) {
          min = st.minutesFromMidnight;
        }
      }
    }
  }
  return min;
}

export function App() {
  const dates = useMemo(() => getUpcomingDates(7), []);
  const todayIso = dates[0].iso;

  const [activeTab, setActiveTab] = useState<AppTab>(getInitialTab);
  const [zip, setZip] = useState<string>(getInitialZip);
  const [date, setDate] = useState<string>(todayIso);
  const [data, setData] = useState<ShowtimesResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [detectingIp, setDetectingIp] = useState<boolean>(false);

  const [chainFilter, setChainFilter] = useState<ChainFilter>('all');
  const [minScore, setMinScore] = useState<number>(0);
  const [timeFilter, setTimeFilter] = useState<TimeFilter>('all');
  const [sortBy, setSortBy] = useState<SortBy>('critics');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showPastTimes, setShowPastTimes] = useState<boolean>(false);
  const [selectedTheaterCodes, setSelectedTheaterCodes] = useState<Set<string>>(new Set());

  // Sync ZIP & tab to URL + localStorage
  useEffect(() => {
    try {
      window.localStorage.setItem(ZIP_STORAGE_KEY, zip);
      const url = new URL(window.location.href);
      if (zip === HOME_ZIP) {
        url.searchParams.delete('zip');
      } else {
        url.searchParams.set('zip', zip);
      }
      if (activeTab === 'streaming') {
        url.searchParams.set('tab', 'streaming');
      } else if (activeTab === 'swipe') {
        url.searchParams.set('tab', 'swipe');
      } else {
        url.searchParams.delete('tab');
      }
      window.history.replaceState({}, '', url.toString());
    } catch {
      // Ignore history/storage errors
    }
  }, [zip, activeTab]);

  // Load showtimes + Rotten Tomatoes scores only when on In Theaters tab (or when zip/date changes)
  useEffect(() => {
    if (activeTab !== 'theaters') return;
    const controller = new AbortController();
    let active = true;

    setLoading(true);
    setError(null);

    fetchShowtimes(zip, date, controller.signal)
      .then((res) => {
        if (!active) return;
        setData(res);
        setSelectedTheaterCodes((prev) => {
          const validInNew = new Set(res.theaters.map((t) => t.code));
          const preserved = [...prev].filter((code) => validInNew.has(code));
          if (preserved.length > 0 && data?.location.zip === res.location.zip) {
            return new Set(preserved);
          }
          return new Set(res.defaultTheaterCodes);
        });
        setLoading(false);
      })
      .catch((err) => {
        if (!active || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Failed to load showtimes.');
        setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zip, date, activeTab]);

  const handleDetectIp = async () => {
    setDetectingIp(true);
    setError(null);
    try {
      const loc = await detectIpLocation();
      if (loc.zip) {
        setZip(loc.zip);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not detect location from IP.');
    } finally {
      setDetectingIp(false);
    }
  };

  const handleToggleTheater = (code: string) => {
    setSelectedTheaterCodes((prev) => {
      const next = new Set(prev);
      if (next.has(code)) {
        if (next.size > 1) next.delete(code);
      } else {
        next.add(code);
      }
      return next;
    });
  };

  const isToday = date === todayIso;

  const { visibleMovies, hiddenByScoreCount } = useMemo(() => {
    if (!data) return { visibleMovies: [], hiddenByScoreCount: 0 };

    const q = searchQuery.trim().toLowerCase();
    const candidates: Array<{ movie: MovieEntry; showings: TheaterShowing[] }> = [];
    let hiddenScore = 0;

    for (const movie of data.movies) {
      if (q) {
        const haystack = `${movie.cleanTitle} ${movie.title} ${movie.genres.join(' ')}`.toLowerCase();
        if (!haystack.includes(q)) continue;
      }

      const matchingShowings: TheaterShowing[] = [];
      for (const sh of movie.showings) {
        if (chainFilter !== 'all' && sh.chain !== chainFilter) continue;
        if (selectedTheaterCodes.size > 0 && !selectedTheaterCodes.has(sh.theaterCode)) continue;

        const matchingFormats = sh.formats
          .map((fmt) => {
            const times = fmt.showtimes.filter((st) => {
              if (isToday && !showPastTimes && st.expired) return false;
              if (timeFilter === 'matinee' && st.minutesFromMidnight >= 17 * 60) return false;
              if (timeFilter === 'evening' && st.minutesFromMidnight < 17 * 60) return false;
              return true;
            });
            return { ...fmt, showtimes: times };
          })
          .filter((fmt) => fmt.showtimes.length > 0);

        if (matchingFormats.length > 0) {
          matchingShowings.push({ ...sh, formats: matchingFormats });
        }
      }

      if (matchingShowings.length === 0) continue;

      if (minScore > 0) {
        const score = getEffectiveScore(movie);
        if (score < minScore) {
          hiddenScore++;
          continue;
        }
      }

      candidates.push({ movie, showings: matchingShowings });
    }

    candidates.sort((a, b) => {
      if (sortBy === 'critics') {
        const ac = a.movie.rt.criticsScore ?? -1;
        const bc = b.movie.rt.criticsScore ?? -1;
        if (bc !== ac) return bc - ac;
        const aa = a.movie.rt.audienceScore ?? -1;
        const ba = b.movie.rt.audienceScore ?? -1;
        if (ba !== aa) return ba - aa;
        return a.movie.cleanTitle.localeCompare(b.movie.cleanTitle);
      }
      if (sortBy === 'audience') {
        const aa = a.movie.rt.audienceScore ?? -1;
        const ba = b.movie.rt.audienceScore ?? -1;
        if (ba !== aa) return ba - aa;
        const ac = a.movie.rt.criticsScore ?? -1;
        const bc = b.movie.rt.criticsScore ?? -1;
        if (bc !== ac) return bc - ac;
        return a.movie.cleanTitle.localeCompare(b.movie.cleanTitle);
      }
      if (sortBy === 'next') {
        const an = getNextShowtimeMinutes(a.showings);
        const bn = getNextShowtimeMinutes(b.showings);
        if (an !== bn) return an - bn;
        return getEffectiveScore(b.movie) - getEffectiveScore(a.movie);
      }
      return a.movie.cleanTitle.localeCompare(b.movie.cleanTitle);
    });

    return { visibleMovies: candidates, hiddenByScoreCount: hiddenScore };
  }, [data, searchQuery, chainFilter, selectedTheaterCodes, isToday, showPastTimes, timeFilter, minScore, sortBy]);

  const activeTheaterCount = useMemo(() => {
    if (!data) return 0;
    return data.theaters.filter(
      (t) => (chainFilter === 'all' || t.chain === chainFilter) && selectedTheaterCodes.has(t.code)
    ).length;
  }, [data, chainFilter, selectedTheaterCodes]);

  const resetFilters = () => {
    setChainFilter('all');
    setMinScore(0);
    setTimeFilter('all');
    setSearchQuery('');
    setShowPastTimes(false);
    if (data) {
      setSelectedTheaterCodes(new Set(data.theaters.map((t) => t.code)));
    }
  };

  return (
    <div className="page">
      <Header
        activeTab={activeTab}
        onChangeTab={setActiveTab}
        zip={zip}
        location={data?.location ?? null}
        detectingIp={detectingIp}
        onChangeZip={setZip}
        onDetectIp={handleDetectIp}
      />

      {activeTab === 'streaming' ? (
        <StreamingView />
      ) : activeTab === 'swipe' ? (
        <SwipeView zip={zip} />
      ) : (
        <>
          <FilterBar
            dates={dates}
            selectedDate={date}
            onSelectDate={setDate}
            chainFilter={chainFilter}
            onChangeChain={setChainFilter}
            minScore={minScore}
            onChangeMinScore={setMinScore}
            timeFilter={timeFilter}
            onChangeTimeFilter={setTimeFilter}
            sortBy={sortBy}
            onChangeSortBy={setSortBy}
            searchQuery={searchQuery}
            onChangeSearch={setSearchQuery}
            theaters={data?.theaters ?? []}
            selectedTheaterCodes={selectedTheaterCodes}
            onToggleTheater={handleToggleTheater}
            onSelectDefaultTheaters={() =>
              data && setSelectedTheaterCodes(new Set(data.defaultTheaterCodes))
            }
            onSelectAllTheaters={() =>
              data && setSelectedTheaterCodes(new Set(data.theaters.map((t) => t.code)))
            }
          />

          {error && (
            <div className="error-banner" role="alert">
              <span>{error}</span>
              <button
                type="button"
                className="btn-plain"
                onClick={() => {
                  setError(null);
                  setZip(HOME_ZIP);
                }}
              >
                Reset to {HOME_ZIP}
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
                    {visibleMovies.length} {visibleMovies.length === 1 ? 'movie' : 'movies'} across{' '}
                    {activeTheaterCount} {activeTheaterCount === 1 ? 'theater' : 'theaters'}
                  </span>
                  {hiddenByScoreCount > 0 && (
                    <>
                      {' · '}
                      <span>
                        {hiddenByScoreCount} hidden below {minScore}%
                      </span>
                      {' · '}
                      <button
                        type="button"
                        className="text-link-btn"
                        onClick={() => setMinScore(0)}
                      >
                        Show all
                      </button>
                    </>
                  )}
                </div>

                <div className="status-actions">
                  {isToday && (
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={showPastTimes}
                        onChange={(e) => setShowPastTimes(e.target.checked)}
                      />
                      <span>Show past times</span>
                    </label>
                  )}
                </div>
              </div>

              {visibleMovies.length > 0 ? (
                <main className="movie-list">
                  {visibleMovies.map(({ movie, showings }) => (
                    <MovieRow key={movie.id} movie={movie} filteredShowings={showings} />
                  ))}
                </main>
              ) : (
                <div className="empty-state">
                  <h2>No matching showtimes</h2>
                  <p>
                    {data.theaters.length === 0
                      ? `No AMC or Regal theaters with showtimes were found near ${zip} for this date.`
                      : 'Try lowering the Rotten Tomatoes score threshold, switching the time of day, or enabling more nearby theaters.'}
                  </p>
                  {data.theaters.length > 0 && (
                    <button type="button" className="btn-plain" onClick={resetFilters}>
                      Reset filters
                    </button>
                  )}
                </div>
              )}
            </>
          ) : null}
        </>
      )}

      <footer className="footer">
        <span>
          {activeTab === 'streaming'
            ? 'Streaming release dates & scores via Rotten Tomatoes.'
            : activeTab === 'swipe'
              ? 'Swipe movies, press & hold posters for portrait previews, and match with watch partners.'
              : 'Click any showtime to jump straight to ticket checkout.'}
        </span>
        <span>movies.gayle.dev · AMC · Regal · Rotten Tomatoes</span>
      </footer>
    </div>
  );
}
