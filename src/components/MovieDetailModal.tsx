import { useEffect, useState } from 'react';
import { ArrowUpRight, Check, Loader2, Play, Volume2, VolumeX, X } from 'lucide-react';
import type { SwipeMovie, TrailerResolution } from '../types';
import { AvailabilityBadges } from './AvailabilityBadges';

interface MovieDetailModalProps {
  movie: SwipeMovie | null;
  trailer: TrailerResolution | null;
  loadingTrailer: boolean;
  onClose: () => void;
  onMarkWatched?: (movie: SwipeMovie) => void;
  onLike?: (movie: SwipeMovie) => void;
  onDislike?: (movie: SwipeMovie) => void;
  autoPlayPreview?: boolean;
}

function formatRuntime(mins: number | null): string | null {
  if (!mins) return null;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function MovieDetailModal({
  movie,
  trailer,
  loadingTrailer,
  onClose,
  onMarkWatched,
  onLike,
  onDislike,
  autoPlayPreview = false,
}: MovieDetailModalProps) {
  const [playing, setPlaying] = useState(autoPlayPreview);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    setPlaying(autoPlayPreview);
  }, [movie?.id, autoPlayPreview]);

  useEffect(() => {
    if (!movie) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [movie, onClose]);

  if (!movie) return null;

  const videoUrl = trailer?.trailerUrl || movie.trailerUrl || null;
  const youtubeId = trailer?.youtubeId || movie.youtubeId || null;
  const poster = movie.posterUrl || trailer?.posterUrl || null;
  const synopsis = movie.synopsis || trailer?.synopsis || null;
  const consensus = movie.consensus || trailer?.consensus || null;
  const director = movie.director || trailer?.director || null;
  const cast = movie.cast.length ? movie.cast : trailer?.cast ?? [];
  const runtime = formatRuntime(movie.runtimeMinutes ?? trailer?.runtimeMinutes ?? null);
  const rating = movie.rating ?? trailer?.rating ?? null;
  const availability = trailer?.availability
    ? {
        inTheaters: movie.availability.inTheaters || trailer.availability.inTheaters,
        theaterNames: movie.availability.theaterNames,
        freeStreaming: movie.availability.freeStreaming.length
          ? movie.availability.freeStreaming
          : trailer.availability.freeStreaming,
        paidStreaming: movie.availability.paidStreaming.length
          ? movie.availability.paidStreaming
          : trailer.availability.paidStreaming,
      }
    : movie.availability;

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label={movie.title}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>

        <div className="modal-grid">
          {/* Portrait Poster / Portrait Trailer Player */}
          <div className="modal-portrait">
            {playing && videoUrl ? (
              <div className="modal-video-wrap">
                <video
                  src={videoUrl}
                  className="modal-portrait-video"
                  playsInline
                  autoPlay
                  loop
                  muted={muted}
                />
                <button
                  type="button"
                  className="preview-mute-btn modal-mute"
                  onClick={() => setMuted((m) => !m)}
                  aria-label={muted ? 'Unmute' : 'Mute'}
                >
                  {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                </button>
              </div>
            ) : playing && youtubeId ? (
              <div className="modal-video-wrap">
                <iframe
                  src={`https://www.youtube.com/embed/${encodeURIComponent(youtubeId)}?autoplay=1&mute=${muted ? 1 : 0}&controls=0&modestbranding=1&playsinline=1`}
                  className="swipe-card-yt-iframe"
                  allow="autoplay; encrypted-media"
                  title={`${movie.title} trailer`}
                />
              </div>
            ) : poster ? (
              <img src={poster} alt={movie.title} className="modal-poster-img" />
            ) : (
              <div className="swipe-card-poster-fallback">{movie.title}</div>
            )}

            {(videoUrl || youtubeId || loadingTrailer) && (
              <button
                type="button"
                className="modal-preview-toggle"
                onClick={() => setPlaying((p) => !p)}
                disabled={loadingTrailer && !videoUrl && !youtubeId}
              >
                {loadingTrailer && !videoUrl && !youtubeId ? (
                  <>
                    <Loader2 size={13} className="spin" />
                    <span>Loading preview…</span>
                  </>
                ) : playing ? (
                  <span>Show poster</span>
                ) : (
                  <>
                    <Play size={12} fill="currentColor" />
                    <span>Play preview</span>
                  </>
                )}
              </button>
            )}
          </div>

          {/* Info Column */}
          <div className="modal-info">
            <h2 className="modal-title">{movie.title}</h2>
            <div className="movie-meta">
              {movie.releaseYear && <span>{movie.releaseYear}</span>}
              {rating && (
                <>
                  <span className="meta-sep">·</span>
                  <span className="meta-rating">{rating}</span>
                </>
              )}
              {runtime && (
                <>
                  <span className="meta-sep">·</span>
                  <span>{runtime}</span>
                </>
              )}
              {movie.genres.length > 0 && (
                <>
                  <span className="meta-sep">·</span>
                  <span>{movie.genres.join(', ')}</span>
                </>
              )}
            </div>

            <div className="modal-scores">
              {movie.criticsScore !== null && (
                <div className="modal-score-pill">
                  <strong className={movie.criticsScore >= 60 ? 'fresh' : 'rotten'}>{movie.criticsScore}%</strong>
                  <span>Tomatometer</span>
                </div>
              )}
              {movie.audienceScore !== null && (
                <div className="modal-score-pill">
                  <strong className={movie.audienceScore >= 60 ? 'audience-fresh' : 'rotten'}>
                    {movie.audienceScore}%
                  </strong>
                  <span>Audience</span>
                </div>
              )}
              {movie.matchScore && (
                <div className="modal-score-pill match">
                  <strong>{movie.matchScore}%</strong>
                  <span>Taste match</span>
                </div>
              )}
            </div>

            <div className="modal-section">
              <div className="modal-label">Where to watch</div>
              <AvailabilityBadges availability={availability} />
              {availability.inTheaters && availability.theaterNames.length > 0 && (
                <p className="modal-subnote">Playing near you at {availability.theaterNames.slice(0, 3).join(', ')}.</p>
              )}
            </div>

            {synopsis && (
              <div className="modal-section">
                <div className="modal-label">Synopsis</div>
                <p className="modal-synopsis">{synopsis}</p>
              </div>
            )}

            {consensus && (
              <p className="movie-consensus">“{consensus}”</p>
            )}

            {(director || cast.length > 0) && (
              <div className="modal-credits">
                {director && (
                  <div>
                    <span className="modal-label">Director</span>
                    <span>{director}</span>
                  </div>
                )}
                {cast.length > 0 && (
                  <div>
                    <span className="modal-label">Starring</span>
                    <span>{cast.slice(0, 4).join(', ')}</span>
                  </div>
                )}
              </div>
            )}

            <div className="modal-actions">
              {onDislike && (
                <button
                  type="button"
                  className="btn-plain"
                  onClick={() => {
                    onDislike(movie);
                    onClose();
                  }}
                >
                  Nope
                </button>
              )}
              {onLike && (
                <button
                  type="button"
                  className="btn-solid"
                  onClick={() => {
                    onLike(movie);
                    onClose();
                  }}
                >
                  Want to Watch
                </button>
              )}
              {onMarkWatched && (
                <button
                  type="button"
                  className="btn-plain"
                  onClick={() => {
                    onMarkWatched(movie);
                    onClose();
                  }}
                >
                  <Check size={14} />
                  <span>Seen &amp; Loved</span>
                </button>
              )}
              {movie.rtUrl && (
                <a
                  href={movie.rtUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-plain"
                >
                  <span>Rotten Tomatoes</span>
                  <ArrowUpRight size={13} />
                </a>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
