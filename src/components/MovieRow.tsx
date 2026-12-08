import { ArrowUpRight } from 'lucide-react';
import type { MovieEntry, TheaterShowing } from '../types';
import { ScoreBadge } from './ScoreBadge';

interface MovieRowProps {
  movie: MovieEntry;
  filteredShowings: TheaterShowing[];
}

function formatRuntime(minutes: number | null): string | null {
  if (!minutes || minutes <= 0) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export function MovieRow({ movie, filteredShowings }: MovieRowProps) {
  const runtime = formatRuntime(movie.runtimeMinutes);
  const isRotten = movie.rt.criticsScore !== null && movie.rt.criticsScore < 60;

  return (
    <article className={`movie-row ${isRotten ? 'is-rotten' : ''}`}>
      <div className="movie-poster-wrap">
        {movie.posterUrl ? (
          <img
            src={movie.posterUrl}
            alt={movie.cleanTitle}
            className="movie-poster"
            loading="lazy"
          />
        ) : (
          <div className="movie-poster-fallback" aria-hidden="true">
            {movie.cleanTitle.slice(0, 1)}
          </div>
        )}
      </div>

      <div className="movie-body">
        <div className="movie-header">
          <div className="movie-title-col">
            <h2 className="movie-title">
              {movie.rt.url || movie.fandangoUrl ? (
                <a
                  href={movie.rt.url || movie.fandangoUrl || '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {movie.cleanTitle}
                </a>
              ) : (
                movie.cleanTitle
              )}
            </h2>

            <div className="movie-meta">
              {movie.rating && <span className="meta-rating">{movie.rating}</span>}
              {runtime && <span>{runtime}</span>}
              {movie.genres.length > 0 && (
                <>
                  {(movie.rating || runtime) && <span className="meta-sep">·</span>}
                  <span>{movie.genres.join(', ')}</span>
                </>
              )}
            </div>
          </div>

          <ScoreBadge rt={movie.rt} />
        </div>

        {movie.rt.consensus && <p className="movie-consensus">“{movie.rt.consensus}”</p>}

        <div className="showings-list">
          {filteredShowings.map((showing) => (
            <div key={showing.theaterCode} className="showing-theater">
              <div className="showing-theater-info">
                <span className="showing-theater-name">
                  <span className={`chain-dot ${showing.chain === 'AMC' ? 'amc' : 'regal'}`} />
                  <span>{showing.theaterName}</span>
                </span>
                <div className="showing-theater-sub">
                  {showing.distanceMiles !== null && <span>{showing.distanceMiles} mi</span>}
                  <a
                    href={showing.chainSiteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="showing-theater-link"
                    title={`Open ${showing.chain} website`}
                  >
                    {showing.chain}.com ↗
                  </a>
                </div>
              </div>

              <div className="formats-col">
                {showing.formats.map((group) => {
                  const showHeader = group.format.toLowerCase() !== 'standard' || group.amenities.length > 0;
                  return (
                    <div key={`${showing.theaterCode}-${group.format}`} className="format-row">
                      {showHeader && (
                        <div className="format-meta">
                          {group.format.toLowerCase() !== 'standard' && (
                            <span className="format-badge">{group.format}</span>
                          )}
                          {group.amenities.length > 0 && (
                            <span>{group.amenities.join(' · ')}</span>
                          )}
                        </div>
                      )}

                      <div className="times-grid">
                        {group.showtimes.map((st) => (
                          <a
                            key={st.id}
                            href={st.ticketUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`time-pill ${st.expired ? 'expired' : ''} ${st.isSoldOut ? 'sold-out' : ''}`}
                            title={
                              st.isSoldOut
                                ? 'Sold out'
                                : st.expired
                                  ? `${st.time} (started)`
                                  : `Buy tickets for ${movie.cleanTitle} at ${showing.theaterName} (${st.time})`
                            }
                          >
                            <span>{st.time}</span>
                            {!st.isSoldOut && <ArrowUpRight size={12} className="time-arrow" />}
                          </a>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
    </article>
  );
}
