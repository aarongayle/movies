import { useEffect, useRef, useState } from 'react';
import { ArrowUp, EyeOff, Loader2, Play, Sparkles, Star, Volume2, VolumeX } from 'lucide-react';
import type { SwipeMovie, TrailerResolution } from '../types';
import { AvailabilityBadges } from './AvailabilityBadges';

export type SwipeDirection = 'left' | 'right' | 'up' | 'down' | 'skip';

export interface ExternalSwipeTrigger {
  dir: SwipeDirection;
  seq: number;
}

export interface DragFeedback {
  dx: number;
  dy: number;
  progress: number; // 0..1 overall drag intensity
  intent: SwipeDirection | null;
}

interface SwipeCardProps {
  movie: SwipeMovie;
  stackIndex: number; // 0 = top, 1 = next, 2 = third
  underProgress?: number; // 0..1 from top card's live drag so card 1 scales up smoothly
  trailer?: TrailerResolution | null;
  trailerLoading?: boolean;
  onSwipe: (direction: SwipeDirection) => void;
  onDragChange?: (feedback: DragFeedback) => void;
  onOpenInfo: (movie: SwipeMovie) => void;
  onRequestTrailer: (movie: SwipeMovie) => void;
  externalTrigger?: ExternalSwipeTrigger | null;
  showHoldHint?: boolean;
}

const HORIZONTAL_THRESHOLD = 95;
const VERTICAL_THRESHOLD = 95;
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
  stackIndex,
  underProgress = 0,
  trailer,
  trailerLoading = false,
  onSwipe,
  onDragChange,
  onOpenInfo,
  onRequestTrailer,
  externalTrigger = null,
  showHoldHint = false,
}: SwipeCardProps) {
  const isTop = stackIndex === 0;
  const [drag, setDrag] = useState({ x: 0, y: 0, active: false });
  const [flyOut, setFlyOut] = useState<SwipeDirection | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [muted, setMuted] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [videoProgress, setVideoProgress] = useState(0);

  const startRef = useRef<{ x: number; y: number; time: number; pointerId: number } | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const flyTimerRef = useRef<number | null>(null);
  const flyOutRef = useRef<SwipeDirection | null>(null);
  const lastTriggerSeqRef = useRef<number>(0);
  const previewingRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mutedBtnClickRef = useRef(false);

  // Keep latest callbacks in refs so re-renders never cancel an in-flight swipe timer
  const onSwipeRef = useRef(onSwipe);
  const onDragChangeRef = useRef(onDragChange);
  onSwipeRef.current = onSwipe;
  onDragChangeRef.current = onDragChange;

  const triggerFly = (dir: SwipeDirection) => {
    if (flyOutRef.current) return;
    flyOutRef.current = dir;
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    previewingRef.current = false;
    setPreviewing(false);
    setFlyOut(dir);
    setDrag({ x: 0, y: 0, active: false });
    onDragChangeRef.current?.({ dx: 0, dy: 0, progress: 1, intent: dir });

    flyTimerRef.current = window.setTimeout(() => {
      flyTimerRef.current = null;
      onDragChangeRef.current?.({ dx: 0, dy: 0, progress: 0, intent: null });
      onSwipeRef.current(dir);
    }, 230);
  };

  // Trigger fly-out when action dock button or keyboard shortcut is pressed
  useEffect(() => {
    if (!isTop || !externalTrigger) return;
    if (externalTrigger.seq === lastTriggerSeqRef.current) return;
    lastTriggerSeqRef.current = externalTrigger.seq;
    triggerFly(externalTrigger.dir);
    // Intentionally depend only on isTop and externalTrigger so flyOut state changes never cancel the timer
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTop, externalTrigger]);

  // Reset state whenever movie changes and clean up timers only on unmount/movie swap
  useEffect(() => {
    flyOutRef.current = null;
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
      if (flyTimerRef.current) {
        window.clearTimeout(flyTimerRef.current);
        flyTimerRef.current = null;
      }
    };
  }, [movie.id]);

  // Desktop Spacebar hold-to-preview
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

  const computeIntent = (dx: number, dy: number): SwipeDirection | null => {
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    if (dy < -24 && absY > absX * 1.1) return 'up';
    if (dy > 24 && absY > absX * 1.1) return 'down';
    if (dx > 18 && absX >= absY * 0.85) return 'right';
    if (dx < -18 && absX >= absY * 0.85) return 'left';
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isTop || flyOutRef.current) return;
    if ((e.target as HTMLElement).closest('button, a')) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    startRef.current = { x: e.clientX, y: e.clientY, time: Date.now(), pointerId: e.pointerId };
    setDrag({ x: 0, y: 0, active: true });

    clearHoldTimer();
    holdTimerRef.current = window.setTimeout(() => {
      if (!startRef.current || flyOutRef.current) return;
      onRequestTrailer(movie);
      previewingRef.current = true;
      setPreviewing(true);
      setDrag({ x: 0, y: 0, active: false });
      onDragChangeRef.current?.({ dx: 0, dy: 0, progress: 0, intent: null });
    }, HOLD_DELAY_MS);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!startRef.current || !isTop || flyOutRef.current) return;
    const dx = e.clientX - startRef.current.x;
    const dy = e.clientY - startRef.current.y;

    if (!previewingRef.current && Math.hypot(dx, dy) > MOVE_CANCEL_HOLD_PX) {
      clearHoldTimer();
    }

    if (previewingRef.current) return;

    // Smooth full 4-way drag (left, right, up for Seen & Loved, down for Seen · Meh)
    const dampedY = dy * 0.85;
    setDrag({ x: dx, y: dampedY, active: true });

    const intent = computeIntent(dx, dampedY);
    const dist =
      intent === 'up' || intent === 'down'
        ? Math.abs(dampedY) / VERTICAL_THRESHOLD
        : Math.abs(dx) / HORIZONTAL_THRESHOLD;
    onDragChangeRef.current?.({ dx, dy: dampedY, progress: Math.min(1, dist), intent });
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
    const velocityX = Math.abs(dx) / elapsed;
    const velocityY = Math.abs(dy) / elapsed;

    // Quick tap opens details
    if (Math.hypot(dx, dy) < 10 && elapsed < 220 && !mutedBtnClickRef.current) {
      setDrag({ x: 0, y: 0, active: false });
      onDragChangeRef.current?.({ dx: 0, dy: 0, progress: 0, intent: null });
      onOpenInfo(movie);
      return;
    }

    // Upward swipe -> Seen & Loved
    if (
      (dy < -VERTICAL_THRESHOLD && Math.abs(dy) > Math.abs(dx) * 1.1) ||
      (dy < -54 && velocityY > 0.45 && Math.abs(dy) > Math.abs(dx) * 1.2)
    ) {
      triggerFly('up');
      return;
    }

    // Downward swipe -> Seen · Meh
    if (
      (dy > VERTICAL_THRESHOLD && Math.abs(dy) > Math.abs(dx) * 1.1) ||
      (dy > 54 && velocityY > 0.45 && Math.abs(dy) > Math.abs(dx) * 1.2)
    ) {
      triggerFly('down');
      return;
    }

    // Left/Right swipe -> Nope / Watch
    if (Math.abs(dx) > HORIZONTAL_THRESHOLD || (Math.abs(dx) > 48 && velocityX > 0.45)) {
      triggerFly(dx > 0 ? 'right' : 'left');
      return;
    }

    // Snap back with spring
    setDrag({ x: 0, y: 0, active: false });
    onDragChangeRef.current?.({ dx: 0, dy: 0, progress: 0, intent: null });
  };

  // Compute live stamp opacities
  const intent = computeIntent(drag.x, drag.y);
  const watchOpacity = isTop
    ? flyOut === 'right'
      ? 1
      : intent === 'right'
        ? Math.min(1, Math.max(0, (drag.x - 20) / 75))
        : 0
    : 0;
  const nopeOpacity = isTop
    ? flyOut === 'left'
      ? 1
      : intent === 'left'
        ? Math.min(1, Math.max(0, (-drag.x - 20) / 75))
        : 0
    : 0;
  const lovedOpacity = isTop
    ? flyOut === 'up'
      ? 1
      : intent === 'up'
        ? Math.min(1, Math.max(0, (-drag.y - 24) / 75))
        : 0
    : 0;
  const mehOpacity = isTop
    ? flyOut === 'down'
      ? 1
      : intent === 'down'
        ? Math.min(1, Math.max(0, (drag.y - 24) / 75))
        : 0
    : 0;

  // Real Tinder 3-card depth physics
  let transform: string;
  let opacity: number;
  let zIndex: number;

  if (isTop) {
    zIndex = 3;
    if (flyOut === 'right') {
      transform = 'translate3d(145%, -18px, 0) rotate(22deg)';
      opacity = 0;
    } else if (flyOut === 'left') {
      transform = 'translate3d(-145%, -18px, 0) rotate(-22deg)';
      opacity = 0;
    } else if (flyOut === 'up') {
      transform = 'translate3d(0, -145%, 0) scale(0.92)';
      opacity = 0;
    } else if (flyOut === 'down') {
      transform = 'translate3d(0, 140%, 0) scale(0.9)';
      opacity = 0;
    } else if (flyOut === 'skip') {
      transform = 'scale(0.86) translateY(16px)';
      opacity = 0;
    } else if (previewing) {
      transform = 'scale(1.015)';
      opacity = 1;
    } else {
      const rot = drag.x / 18;
      transform = `translate3d(${drag.x}px, ${drag.y}px, 0) rotate(${rot}deg)`;
      opacity = 1;
    }
  } else if (stackIndex === 1) {
    zIndex = 2;
    const scale = 0.945 + underProgress * 0.055;
    const ty = 14 - underProgress * 14;
    transform = `scale(${scale.toFixed(4)}) translateY(${ty.toFixed(1)}px)`;
    opacity = 0.72 + underProgress * 0.28;
  } else {
    zIndex = 1;
    const scale = 0.89 + underProgress * 0.055;
    const ty = 26 - underProgress * 12;
    transform = `scale(${scale.toFixed(4)}) translateY(${ty.toFixed(1)}px)`;
    opacity = 0.42 + underProgress * 0.3;
  }

  const runtimeLabel = formatRuntime(movie.runtimeMinutes ?? trailer?.runtimeMinutes ?? null);
  const ratingLabel = movie.rating ?? trailer?.rating ?? null;
  const synopsisText = movie.synopsis ?? trailer?.synopsis ?? null;
  const baseAvailability = movie.availability ?? {
    inTheaters: false,
    theaterNames: [],
    freeStreaming: [],
    paidStreaming: [],
  };
  const effectiveAvailability = trailer?.availability
    ? {
        inTheaters: baseAvailability.inTheaters || trailer.availability.inTheaters,
        theaterNames: baseAvailability.theaterNames ?? [],
        freeStreaming: baseAvailability.freeStreaming.length
          ? baseAvailability.freeStreaming
          : trailer.availability.freeStreaming,
        paidStreaming: baseAvailability.paidStreaming.length
          ? baseAvailability.paidStreaming
          : trailer.availability.paidStreaming,
      }
    : baseAvailability;
  const safeSources = movie.sources ?? [];
  const safeGenres = movie.genres ?? [];

  const poster = movie.posterUrl || trailer?.posterUrl || null;

  return (
    <div
      className={`tinder-card ${isTop ? 'is-top' : 'is-under'} ${drag.active ? 'is-dragging' : ''} ${previewing ? 'is-previewing' : ''}`}
      style={{ transform, opacity, zIndex }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishGesture}
      onPointerCancel={finishGesture}
      onContextMenu={(e) => {
        if (isTop) e.preventDefault();
      }}
    >
      {/* Full-Bleed Portrait Poster / Video */}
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

        {/* Portrait Trailer Video */}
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

        {/* Portrait-Cropped YouTube Fallback */}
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

        {/* Rich Text Preview Fallback if no video */}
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

      {/* Preview Story Bar & Audio Toggle */}
      {isTop && previewing && (
        <div className="preview-hud">
          <div className="preview-progress-track">
            <div className="preview-progress-fill" style={{ width: `${videoUrl ? videoProgress : 100}%` }} />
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

      {/* Minimal Top Pill */}
      {!previewing && (
        <div className="tinder-card-top">
          <div className="tinder-card-top-pills">
            {movie.matchScore ? (
              <span className="tinder-match-badge">
                <Sparkles size={11} />
                <span>{movie.matchScore}% Match</span>
              </span>
            ) : effectiveAvailability.inTheaters ? (
              <span className="tinder-tag-pill theaters">Now Playing</span>
            ) : safeSources.includes('classic') ? (
              <span className="tinder-tag-pill">All-Time Great</span>
            ) : null}

            {showHoldHint && isTop && (
              <span className="tinder-hold-pill">
                <Play size={9} fill="currentColor" />
                <span>Hold for trailer</span>
              </span>
            )}
          </div>
        </div>
      )}

      {/* Iconic Neon Tinder Stamps */}
      {watchOpacity > 0.04 && (
        <div className="tinder-stamp stamp-watch" style={{ opacity: watchOpacity }}>
          WATCH
        </div>
      )}
      {nopeOpacity > 0.04 && (
        <div className="tinder-stamp stamp-pass" style={{ opacity: nopeOpacity }}>
          NOPE
        </div>
      )}
      {lovedOpacity > 0.04 && (
        <div className="tinder-stamp stamp-loved" style={{ opacity: lovedOpacity }}>
          <Star size={18} fill="currentColor" />
          <span>LOVED IT</span>
        </div>
      )}
      {mehOpacity > 0.04 && (
        <div className="tinder-stamp stamp-meh" style={{ opacity: mehOpacity }}>
          <EyeOff size={18} />
          <span>SEEN · MEH</span>
        </div>
      )}

      {/* Bottom Tinder Profile Vignette */}
      <div className={`tinder-card-vignette ${previewing ? 'is-preview' : ''}`}>
        <div className="tinder-title-bar">
          <div className="tinder-title-block">
            <h2 className="tinder-title">
              <span>{movie.title}</span>
              {movie.releaseYear && <span className="tinder-year">{movie.releaseYear}</span>}
            </h2>

            <div className="tinder-subline">
              {movie.criticsScore !== null && (
                <span className={`tinder-score ${movie.criticsScore >= 60 ? 'fresh' : 'rotten'}`}>
                  <span className="tinder-score-dot critics" />
                  {movie.criticsScore}%
                </span>
              )}
              {movie.audienceScore !== null && (
                <span className={`tinder-score ${movie.audienceScore >= 60 ? 'fresh' : 'rotten'}`}>
                  <span className="tinder-score-dot audience" />
                  {movie.audienceScore}%
                </span>
              )}
              {ratingLabel && <span className="tinder-mpaa">{ratingLabel}</span>}
              {runtimeLabel && <span className="tinder-runtime">{runtimeLabel}</span>}
            </div>
          </div>

          {!previewing && (
            <button
              type="button"
              className="tinder-info-circle"
              onClick={(e) => {
                e.stopPropagation();
                onOpenInfo(movie);
              }}
              aria-label={`More about ${movie.title}`}
              title="Synopsis, cast & where to watch"
            >
              <ArrowUp size={17} strokeWidth={2.5} />
            </button>
          )}
        </div>

        {!previewing && (
          <>
            <div className="tinder-chips-row">
              <AvailabilityBadges availability={effectiveAvailability} compact onCard />
              {safeGenres.slice(0, 2).map((g) => (
                <span key={g} className="tinder-genre-chip">
                  {g}
                </span>
              ))}
            </div>
            {movie.matchReason && <p className="tinder-reason">{movie.matchReason}</p>}
          </>
        )}
      </div>
    </div>
  );
}
