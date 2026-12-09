import { useEffect, useRef, useState } from 'react';
import { Info, Loader2, Play, Sparkles, Volume2, VolumeX } from 'lucide-react';
import type { SwipeMovie, TrailerResolution } from '../types';
import { AvailabilityBadges } from './AvailabilityBadges';

interface SwipeCardProps {
  movie: SwipeMovie;
  isTop: boolean;
  trailer?: TrailerResolution | null;
  trailerLoading?: boolean;
  onSwipe: (direction: 'left' | 'right') => void;
  onOpenInfo: (movie: SwipeMovie) => void;
  onRequestTrailer: (movie: SwipeMovie) => void;
  externalTrigger?: 'left' | 'right' | null;
  showHoldHint?: boolean;
}

const SWIPE_THRESHOLD = 95;
const HOLD_DELAY_MS = 230;
const MOVE_CANCEL_HOLD_PX = 14;

function formatRuntime(mins: number | null): string | null {
  if (!mins) return null;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function SwipeCard({
  movie,
  isTop,
  trailer,
  trailerLoading = false,
  onSwipe,
  onOpenInfo,
  onRequestTrailer,
  externalTrigger = null,
  showHoldHint = false,
}: SwipeCardProps) {
  const [drag, setDrag] = useState({ x: 0, y: 0, active: false });
  const [flyOut, setFlyOut] = useState<'left' | 'right' | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [muted, setMuted] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [videoProgress, setVideoProgress] = useState(0);

  const startRef = useRef<{ x: number; y: number; time: number; pointerId: number } | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const previewingRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mutedBtnClickRef = useRef(false);

  // Sync external button/keyboard swipe triggers
  useEffect(() => {
    if (!isTop || !externalTrigger || flyOut) return;
    setPreviewing(false);
    previewingRef.current = false;
    setFlyOut(externalTrigger);
    const t = window.setTimeout(() => {
      onSwipe(externalTrigger);
    }, 220);
    return () => window.clearTimeout(t);
  }, [externalTrigger, isTop, flyOut, onSwipe]);

  // Cleanup timer on unmount or movie change
  useEffect(() => {
    setDrag({ x: 0, y: 0, active: false });
    setFlyOut(null);
    setPreviewing(false);
    previewingRef.current = false;
    setVideoReady(false);
    setVideoProgress(0);
    return () => {
      if (holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
    };
  }, [movie.id]);

  // Desktop Spacebar hold-to-preview support on top card
  useEffect(() => {
    if (!isTop) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') return;
      e.preventDefault();
      onRequestTrailer(movie);
      previewingRef.current = true;
      setPreviewing(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      if (previewingRef.current) {
        e.preventDefault();
        previewingRef.current = false;
        setPreviewing(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [isTop, movie, onRequestTrailer]);

  // Drive HTML5 <video> play/pause cleanly on preview state changes
  const videoUrl = trailer?.trailerUrl || movie.trailerUrl || null;
  const youtubeId = trailer?.youtubeId || movie.youtubeId || null;

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    if (previewing && videoUrl) {
      vid.muted = muted;
      const playPromise = vid.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          // If browser blocks unmuted playback, gracefully fall back to muted so video still plays!
          vid.muted = true;
          setMuted(true);
          vid.play().catch(() => {});
        });
      }
    } else {
      vid.pause();
    }
  }, [previewing, videoUrl, muted]);

  const clearHoldTimer = () => {
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const stopPreview = () => {
    clearHoldTimer();
    if (previewingRef.current) {
      previewingRef.current = false;
      setPreviewing(false);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isTop || flyOut) return;
    // Don't start swipe/hold if user tapped an interactive button inside the card
    if ((e.target as HTMLElement).closest('button, a')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    startRef.current = { x: e.clientX, y: e.clientY, time: Date.now(), pointerId: e.pointerId };
    setDrag({ x: 0, y: 0, active: true });

    clearHoldTimer();
    holdTimerRef.current = window.setTimeout(() => {
      if (!startRef.current) return;
      onRequestTrailer(movie);
      previewingRef.current = true;
      setPreviewing(true);
      setDrag({ x: 0, y: 0, active: false });
    }, HOLD_DELAY_MS);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!startRef.current || !isTop || flyOut) return;
    const dx = e.clientX - startRef.current.x;
    const dy = e.clientY - startRef.current.y;

    // If user moves past small threshold before hold fires, cancel hold and swipe smoothly!
    if (!previewingRef.current && Math.hypot(dx, dy) > MOVE_CANCEL_HOLD_PX) {
      clearHoldTimer();
    }

    if (previewingRef.current) {
      // While holding for preview, keep card steady in portrait mode
      return;
    }

    setDrag({ x: dx, y: dy * 0.25, active: true });
  };

  const finishGesture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!startRef.current) return;
    const started = startRef.current;
    startRef.current = null;

    if (e.currentTarget.hasPointerCapture(started.pointerId)) {
      e.currentTarget.releasePointerCapture(started.pointerId);
    }

    if (previewingRef.current) {
      stopPreview();
      return;
    }

    clearHoldTimer();
    const dx = e.clientX - started.x;
    const dy = e.clientY - started.y;
    const elapsed = Math.max(1, Date.now() - started.time);
    const velocity = Math.abs(dx) / elapsed;

    // Quick tap without movement opens full details sheet
    if (Math.hypot(dx, dy) < 10 && elapsed < 220 && !mutedBtnClickRef.current) {
      setDrag({ x: 0, y: 0, active: false });
      onOpenInfo(movie);
      return;
    }

    if (Math.abs(dx) > SWIPE_THRESHOLD || (Math.abs(dx) > 48 && velocity > 0.45)) {
      const dir: 'left' | 'right' = dx > 0 ? 'right' : 'left';
      setFlyOut(dir);
      setDrag({ x: 0, y: 0, active: false });
      window.setTimeout(() => onSwipe(dir), 210);
    } else {
      setDrag({ x: 0, y: 0, active: false });
    }
  };

  const likeOpacity = isTop ? Math.min(1, Math.max(0, (drag.x - 18) / 80)) : 0;
  const nopeOpacity = isTop ? Math.min(1, Math.max(0, (-drag.x - 18) / 80)) : 0;

  let transform = 'scale(0.955) translateY(12px)';
  let opacity = 0.88;
  if (isTop) {
    if (flyOut === 'right') {
      transform = 'translate3d(135%, -24px, 0) rotate(18deg)';
      opacity = 0;
    } else if (flyOut === 'left') {
      transform = 'translate3d(-135%, -24px, 0) rotate(-18deg)';
      opacity = 0;
    } else if (previewing) {
      transform = 'scale(1.015)';
      opacity = 1;
    } else {
      const rot = drag.x / 22;
      transform = `translate3d(${drag.x}px, ${drag.y}px, 0) rotate(${rot}deg)`;
      opacity = 1;
    }
  }

  const runtimeLabel = formatRuntime(movie.runtimeMinutes ?? trailer?.runtimeMinutes ?? null);
  const ratingLabel = movie.rating ?? trailer?.rating ?? null;
  const synopsisText = movie.synopsis ?? trailer?.synopsis ?? null;
  const effectiveAvailability = trailer?.availability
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

  const poster = movie.posterUrl || trailer?.posterUrl || null;

  return (
    <div
      className={`swipe-card ${isTop ? 'is-top' : 'is-under'} ${drag.active ? 'is-dragging' : ''} ${previewing ? 'is-previewing' : ''}`}
      style={{ transform, opacity }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishGesture}
      onPointerCancel={finishGesture}
      onContextMenu={(e) => {
        // Prevent mobile long-press context menu from interrupting press-and-hold preview!
        if (isTop) e.preventDefault();
      }}
    >
      {/* Portrait Poster Base */}
      <div className="swipe-card-media">
        {poster ? (
          <img
            src={poster}
            alt={movie.title}
            className={`swipe-card-poster ${previewing && !videoUrl && !youtubeId ? 'ken-burns' : ''}`}
            draggable={false}
          />
        ) : (
          <div className="swipe-card-poster-fallback">
            <span>{movie.title}</span>
          </div>
        )}

        {/* Portrait Trailer Preview Video (stays strictly portrait with object-fit: cover) */}
        {isTop && videoUrl && (
          <video
            ref={videoRef}
            src={videoUrl}
            className={`swipe-card-video ${previewing && videoReady ? 'visible' : ''}`}
            playsInline
            loop
            preload="auto"
            muted={muted}
            onCanPlay={() => setVideoReady(true)}
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              if (v.duration > 0) setVideoProgress((v.currentTime / v.duration) * 100);
            }}
          />
        )}

        {/* Portrait-cropped YouTube fallback when TMDB YouTube ID is used */}
        {isTop && previewing && !videoUrl && youtubeId && (
          <div className="swipe-card-yt-wrap" aria-label="Trailer preview">
            <iframe
              src={`https://www.youtube.com/embed/${encodeURIComponent(youtubeId)}?autoplay=1&mute=${muted ? 1 : 0}&controls=0&modestbranding=1&rel=0&playsinline=1&loop=1&playlist=${encodeURIComponent(youtubeId)}`}
              className="swipe-card-yt-iframe"
              allow="autoplay; encrypted-media"
              title={`${movie.title} preview`}
            />
          </div>
        )}

        {/* Fallback Rich Preview Overlay if movie has no video trailer */}
        {isTop && previewing && !videoUrl && !youtubeId && !trailerLoading && (
          <div className="swipe-card-text-preview">
            <div className="preview-fallback-badge">Quick Preview</div>
            <h3>{movie.title}</h3>
            {synopsisText && <p>{synopsisText}</p>}
            {(movie.consensus || trailer?.consensus) && (
              <p className="preview-fallback-consensus">“{movie.consensus || trailer?.consensus}”</p>
            )}
          </div>
        )}
      </div>

      {/* Preview Progress Bar & Controls */}
      {isTop && previewing && (
        <div className="preview-hud">
          <div className="preview-progress-track">
            <div
              className="preview-progress-fill"
              style={{ width: `${videoUrl ? videoProgress : 100}%` }}
            />
          </div>
          <div className="preview-hud-row">
            <span className="preview-pill">
              {trailerLoading || (videoUrl && !videoReady) ? (
                <>
                  <Loader2 size={11} className="spin" />
                  <span>Loading preview…</span>
                </>
              ) : (
                <>
                  <Play size={10} fill="currentColor" />
                  <span>Preview · Release to stop</span>
                </>
              )}
            </span>
            {(videoUrl || youtubeId) && (
              <button
                type="button"
                className="preview-mute-btn"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  mutedBtnClickRef.current = true;
                  setMuted((m) => !m);
                  window.setTimeout(() => {
                    mutedBtnClickRef.current = false;
                  }, 250);
                }}
                aria-label={muted ? 'Unmute preview' : 'Mute preview'}
              >
                {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Top Badges (hidden while actively watching preview so poster video stays clean) */}
      {!previewing && (
        <div className="swipe-card-top">
          <div className="swipe-card-top-left">
            {movie.matchScore ? (
              <span className="match-pill">
                <Sparkles size={11} />
                <span>{movie.matchScore}% match</span>
              </span>
            ) : movie.sources.includes('classic') && !movie.availability.inTheaters ? (
              <span className="era-pill">All-Time Great</span>
            ) : movie.availability.inTheaters ? (
              <span className="era-pill theater-pill">Now Playing</span>
            ) : null}

            {showHoldHint && isTop && (
              <span className="hold-hint-pill">
                <Play size={10} fill="currentColor" />
                <span>Hold for preview</span>
              </span>
            )}
          </div>

          <button
            type="button"
            className="card-info-btn"
            onClick={(e) => {
              e.stopPropagation();
              onOpenInfo(movie);
            }}
            aria-label={`Details for ${movie.title}`}
            title="View synopsis, cast & where to watch"
          >
            <Info size={15} />
          </button>
        </div>
      )}

      {/* Swipe Stamps */}
      {likeOpacity > 0.04 && (
        <div className="swipe-stamp stamp-like" style={{ opacity: likeOpacity }}>
          WATCH
        </div>
      )}
      {nopeOpacity > 0.04 && (
        <div className="swipe-stamp stamp-nope" style={{ opacity: nopeOpacity }}>
          PASS
        </div>
      )}

      {/* Bottom Scrim & Metadata */}
      <div className={`swipe-card-scrim ${previewing ? 'compact-preview' : ''}`}>
        <div className="swipe-card-title-row">
          <h2 className="swipe-card-title">{movie.title}</h2>
          <div className="swipe-card-scores">
            {movie.criticsScore !== null && (
              <span
                className={`card-rt-badge ${movie.criticsScore >= 60 ? 'fresh' : 'rotten'}`}
                title="Rotten Tomatoes Tomatometer"
              >
                <span className="card-rt-dot" />
                {movie.criticsScore}%
              </span>
            )}
            {movie.audienceScore !== null && (
              <span
                className={`card-rt-badge audience ${movie.audienceScore >= 60 ? 'fresh' : 'rotten'}`}
                title="Rotten Tomatoes Audience Score"
              >
                <span className="card-rt-dot" />
                {movie.audienceScore}%
              </span>
            )}
          </div>
        </div>

        <div className="swipe-card-meta">
          {movie.releaseYear && <span>{movie.releaseYear}</span>}
          {ratingLabel && (
            <>
              <span className="dot">·</span>
              <span className="card-mpaa">{ratingLabel}</span>
            </>
          )}
          {runtimeLabel && (
            <>
              <span className="dot">·</span>
              <span>{runtimeLabel}</span>
            </>
          )}
          {movie.genres.length > 0 && (
            <>
              <span className="dot">·</span>
              <span>{movie.genres.slice(0, 2).join(', ')}</span>
            </>
          )}
        </div>

        {!previewing && (
          <>
            <AvailabilityBadges availability={effectiveAvailability} compact onCard />
            {movie.matchReason && <p className="swipe-card-reason">{movie.matchReason}</p>}
          </>
        )}
      </div>
    </div>
  );
}
