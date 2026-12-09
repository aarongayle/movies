import { useMemo, useState } from 'react';
import { ArrowUpRight, Check, Heart, Play, Sparkles, User, Users } from 'lucide-react';
import { AVAILABLE_STREAMING_SERVICES } from '../api';
import type {
  AvailabilityFilter,
  MatchedMovie,
  PartnerBadge,
  RottenTomatoesInfo,
  SoloMovie,
  SwipeMovie,
} from '../types';
import { AvailabilityBadges } from './AvailabilityBadges';
import { ScoreBadge } from './ScoreBadge';

function toRtInfo(movie: SwipeMovie): RottenTomatoesInfo {
  return {
    criticsScore: movie.criticsScore,
    criticsCertified: movie.criticsCertified,
    criticsReviewCount: null,
    audienceScore: movie.audienceScore,
    audienceCertified: movie.audienceCertified,
    audienceRatingCount: null,
    consensus: movie.consensus,
    url: movie.rtUrl,
    matchedTitle: movie.title,
  };
}

function matchesAvailability(
  movie: SwipeMovie,
  filter: AvailabilityFilter,
  userServices: string[],
  specificService: string
): boolean {
  if (specificService !== 'all') {
    return movie.availability.freeStreaming.some(
      (s) => s.toLowerCase() === specificService.toLowerCase()
    );
  }
  switch (filter) {
    case 'theaters':
      return movie.availability.inTheaters;
    case 'free_streaming':
      return movie.availability.freeStreaming.length > 0;
    case 'my_services':
      return userServices.length > 0
        ? movie.availability.freeStreaming.some((s) =>
            userServices.some((us) => us.toLowerCase() === s.toLowerCase())
          )
        : movie.availability.freeStreaming.length > 0;
    case 'paid_streaming':
      return movie.availability.paidStreaming.length > 0 && movie.availability.freeStreaming.length === 0;
    default:
      return true;
  }
}

interface SharedFilterBarProps {
  partners: PartnerBadge[];
  selectedPartnerId: string;
  onSelectPartner: (id: string) => void;
  allowEveryone?: boolean;
  availability: AvailabilityFilter;
  onChangeAvailability: (a: AvailabilityFilter) => void;
  specificService: string;
  onChangeSpecificService: (svc: string) => void;
  hasUserServices: boolean;
  extraRight?: React.ReactNode;
}

function ListFilterBar({
  partners,
  selectedPartnerId,
  onSelectPartner,
  allowEveryone = false,
  availability,
  onChangeAvailability,
  specificService,
  onChangeSpecificService,
  hasUserServices,
  extraRight,
}: SharedFilterBarProps) {
  return (
    <section className="controls" aria-label="List filters">
      <div className="controls-row">
        <div className="filter-groups">
          {partners.length > 0 && (
            <div className="segmented" role="group" aria-label="Watch partner filter">
              <button
                type="button"
                className={`seg-btn ${selectedPartnerId === 'all' ? 'active' : ''}`}
                onClick={() => onSelectPartner('all')}
              >
                All partners
              </button>
              {allowEveryone && partners.length >= 2 && (
                <button
                  type="button"
                  className={`seg-btn ${selectedPartnerId === 'everyone' ? 'active' : ''}`}
                  onClick={() => onSelectPartner('everyone')}
                >
                  Everyone
                </button>
              )}
              {partners.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`seg-btn ${selectedPartnerId === p.id ? 'active' : ''}`}
                  onClick={() => onSelectPartner(p.id)}
                >
                  <span className="mini-dot" style={{ background: p.avatarColor }} />
                  <span>{p.name}</span>
                </button>
              ))}
            </div>
          )}

          <div className="segmented" role="group" aria-label="Availability filter">
            <button
              type="button"
              className={`seg-btn ${availability === 'all' && specificService === 'all' ? 'active' : ''}`}
              onClick={() => {
                onChangeAvailability('all');
                onChangeSpecificService('all');
              }}
            >
              Anywhere
            </button>
            <button
              type="button"
              className={`seg-btn ${availability === 'theaters' ? 'active' : ''}`}
              onClick={() => {
                onChangeAvailability('theaters');
                onChangeSpecificService('all');
              }}
            >
              In Theaters
            </button>
            <button
              type="button"
              className={`seg-btn ${availability === 'free_streaming' ? 'active' : ''}`}
              onClick={() => {
                onChangeAvailability('free_streaming');
                onChangeSpecificService('all');
              }}
            >
              Included Streaming
            </button>
            {hasUserServices && (
              <button
                type="button"
                className={`seg-btn ${availability === 'my_services' ? 'active' : ''}`}
                onClick={() => {
                  onChangeAvailability('my_services');
                  onChangeSpecificService('all');
                }}
              >
                My Services
              </button>
            )}
            <button
              type="button"
              className={`seg-btn ${availability === 'paid_streaming' ? 'active' : ''}`}
              onClick={() => {
                onChangeAvailability('paid_streaming');
                onChangeSpecificService('all');
              }}
            >
              Paid / Rent
            </button>
          </div>
        </div>
        {extraRight}
      </div>

      <div className="theaters-strip" aria-label="Filter by streaming service">
        <span className="theaters-label">Service:</span>
        <button
          type="button"
          className={`theater-chip ${specificService === 'all' ? 'selected' : ''}`}
          onClick={() => onChangeSpecificService('all')}
        >
          Any
        </button>
        {AVAILABLE_STREAMING_SERVICES.map((svc) => (
          <button
            key={svc}
            type="button"
            className={`theater-chip ${specificService === svc ? 'selected' : ''}`}
            onClick={() => {
              const next = specificService === svc ? 'all' : svc;
              onChangeSpecificService(next);
              if (next !== 'all') onChangeAvailability('all');
            }}
          >
            {svc}
          </button>
        ))}
      </div>
    </section>
  );
}

interface MatchesViewProps {
  partners: PartnerBadge[];
  matches: MatchedMovie[];
  userServices: string[];
  onPreview: (movie: SwipeMovie) => void;
  onMarkWatched: (movie: SwipeMovie) => void;
  onGoToPartners: () => void;
  onGoToDeck: () => void;
}

export function MatchesListView({
  partners,
  matches,
  userServices,
  onPreview,
  onMarkWatched,
  onGoToPartners,
  onGoToDeck,
}: MatchesViewProps) {
  const [partnerFilter, setPartnerFilter] = useState<string>('all');
  const [availability, setAvailability] = useState<AvailabilityFilter>('all');
  const [specificService, setSpecificService] = useState<string>('all');

  const visible = useMemo(() => {
    return matches.filter((item) => {
      if (partnerFilter === 'everyone') {
        if (item.matchedWith.length < partners.length) return false;
      } else if (partnerFilter !== 'all') {
        if (!item.matchedWith.some((p) => p.id === partnerFilter)) return false;
      }
      return matchesAvailability(item.movie, availability, userServices, specificService);
    });
  }, [matches, partnerFilter, partners.length, availability, userServices, specificService]);

  if (partners.length === 0) {
    return (
      <div className="empty-state">
        <h2>Pair with a watch partner first</h2>
        <p>
          Add a partner in Partners &amp; Setup and send them their personal link. Every movie you both swipe right on
          appears here automatically.
        </p>
        <button type="button" className="btn-solid" onClick={onGoToPartners}>
          <Users size={14} />
          <span>Set up watch partners</span>
        </button>
      </div>
    );
  }

  return (
    <>
      <ListFilterBar
        partners={partners}
        selectedPartnerId={partnerFilter}
        onSelectPartner={setPartnerFilter}
        allowEveryone
        availability={availability}
        onChangeAvailability={setAvailability}
        specificService={specificService}
        onChangeSpecificService={setSpecificService}
        hasUserServices={userServices.length > 0}
      />

      <div className="status-bar">
        <span>
          {visible.length} shared {visible.length === 1 ? 'match' : 'matches'}
        </span>
      </div>

      {visible.length > 0 ? (
        <main className="movie-list">
          {visible.map(({ movie, matchedWith }) => (
            <article key={movie.id} className="movie-row match-row">
              <div
                className="movie-poster-wrap clickable-poster"
                onClick={() => onPreview(movie)}
                title="Click to watch preview & details"
              >
                {movie.posterUrl ? (
                  <img src={movie.posterUrl} alt={movie.title} className="movie-poster" loading="lazy" />
                ) : (
                  <div className="movie-poster-fallback">{movie.title.slice(0, 1)}</div>
                )}
                <span className="poster-play-badge">
                  <Play size={11} fill="currentColor" />
                </span>
              </div>

              <div className="movie-body">
                <div className="movie-header">
                  <div className="movie-title-col">
                    <h2 className="movie-title">
                      <button type="button" className="title-plain-btn" onClick={() => onPreview(movie)}>
                        {movie.title}
                      </button>
                    </h2>
                    <div className="movie-meta">
                      {movie.releaseYear && <span>{movie.releaseYear}</span>}
                      {movie.rating && (
                        <>
                          <span className="meta-sep">·</span>
                          <span className="meta-rating">{movie.rating}</span>
                        </>
                      )}
                      {movie.genres.length > 0 && (
                        <>
                          <span className="meta-sep">·</span>
                          <span>{movie.genres.slice(0, 3).join(', ')}</span>
                        </>
                      )}
                    </div>

                    <div className="partner-status-row">
                      <span className="partner-status-label matched">
                        <Heart size={11} fill="currentColor" />
                        <span>Matched with</span>
                      </span>
                      {matchedWith.map((p) => (
                        <span key={p.id} className="partner-pill">
                          <span className="mini-dot" style={{ background: p.avatarColor }} />
                          <span>{p.name}</span>
                        </span>
                      ))}
                    </div>
                  </div>

                  <ScoreBadge rt={toRtInfo(movie)} />
                </div>

                {movie.synopsis && <p className="list-synopsis">{movie.synopsis}</p>}

                <div className="streaming-meta-footer">
                  <AvailabilityBadges availability={movie.availability} />
                  <div className="row-actions-inline">
                    <button type="button" className="btn-plain" onClick={() => onPreview(movie)}>
                      <Play size={12} fill="currentColor" />
                      <span>Preview</span>
                    </button>
                    <button type="button" className="btn-plain" onClick={() => onMarkWatched(movie)}>
                      <Check size={13} />
                      <span>Watched</span>
                    </button>
                    {movie.rtUrl && (
                      <a
                        href={movie.rtUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="showing-theater-link streaming-rt-link"
                      >
                        <span>RT</span>
                        <ArrowUpRight size={13} />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            </article>
          ))}
        </main>
      ) : (
        <div className="empty-state">
          <h2>{matches.length === 0 ? 'No shared matches yet' : 'No matches fit these filters'}</h2>
          <p>
            {matches.length === 0
              ? 'Keep swiping — as soon as you and a paired watch partner both swipe right on the same movie, it lands here.'
              : 'Try clearing the availability or partner filter.'}
          </p>
          {matches.length === 0 ? (
            <button type="button" className="btn-solid" onClick={onGoToDeck}>
              <Sparkles size={14} />
              <span>Keep swiping</span>
            </button>
          ) : (
            <button
              type="button"
              className="btn-plain"
              onClick={() => {
                setPartnerFilter('all');
                setAvailability('all');
                setSpecificService('all');
              }}
            >
              Reset filters
            </button>
          )}
        </div>
      )}
    </>
  );
}

interface SoloWatchViewProps {
  partners: PartnerBadge[];
  solo: SoloMovie[];
  userServices: string[];
  onPreview: (movie: SwipeMovie) => void;
  onMarkWatched: (movie: SwipeMovie) => void;
  onGoToPartners: () => void;
  onGoToDeck: () => void;
}

export function SoloWatchListView({
  partners,
  solo,
  userServices,
  onPreview,
  onMarkWatched,
  onGoToPartners,
  onGoToDeck,
}: SoloWatchViewProps) {
  const [partnerFilter, setPartnerFilter] = useState<string>('all');
  const [availability, setAvailability] = useState<AvailabilityFilter>('all');
  const [specificService, setSpecificService] = useState<string>('all');
  const [includeUnswiped, setIncludeUnswiped] = useState<boolean>(false);

  const visible = useMemo(() => {
    return solo.filter((item) => {
      if (partnerFilter !== 'all') {
        const passed = item.dislikedBy.some((p) => p.id === partnerFilter);
        const unswiped = item.unswipedBy.some((p) => p.id === partnerFilter);
        if (!passed && !(includeUnswiped && unswiped)) return false;
      } else {
        if (item.dislikedBy.length === 0 && !includeUnswiped) return false;
      }
      return matchesAvailability(item.movie, availability, userServices, specificService);
    });
  }, [solo, partnerFilter, includeUnswiped, availability, userServices, specificService]);

  const strictlyPassedCount = useMemo(
    () => solo.filter((s) => s.dislikedBy.length > 0).length,
    [solo]
  );

  if (partners.length === 0) {
    return (
      <div className="empty-state">
        <h2>Pair with a watch partner to unlock Solo Watch</h2>
        <p>
          Once you pair with a partner, any movie you swipe right on that they swipe left on appears here — organized by
          theaters, included streaming, and rent/buy.
        </p>
        <button type="button" className="btn-solid" onClick={onGoToPartners}>
          <Users size={14} />
          <span>Set up watch partners</span>
        </button>
      </div>
    );
  }

  return (
    <>
      <ListFilterBar
        partners={partners}
        selectedPartnerId={partnerFilter}
        onSelectPartner={setPartnerFilter}
        availability={availability}
        onChangeAvailability={setAvailability}
        specificService={specificService}
        onChangeSpecificService={setSpecificService}
        hasUserServices={userServices.length > 0}
        extraRight={
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={includeUnswiped}
              onChange={(e) => setIncludeUnswiped(e.target.checked)}
            />
            <span>Include unswiped by them</span>
          </label>
        }
      />

      <div className="status-bar">
        <span>
          {visible.length} solo {visible.length === 1 ? 'pick' : 'picks'}
          {!includeUnswiped && strictlyPassedCount > 0 ? ' (movies you liked that they passed on)' : ''}
        </span>
      </div>

      {visible.length > 0 ? (
        <main className="movie-list">
          {visible.map(({ movie, dislikedBy, unswipedBy }) => (
            <article key={movie.id} className="movie-row match-row">
              <div
                className="movie-poster-wrap clickable-poster"
                onClick={() => onPreview(movie)}
                title="Click to watch preview & details"
              >
                {movie.posterUrl ? (
                  <img src={movie.posterUrl} alt={movie.title} className="movie-poster" loading="lazy" />
                ) : (
                  <div className="movie-poster-fallback">{movie.title.slice(0, 1)}</div>
                )}
                <span className="poster-play-badge">
                  <Play size={11} fill="currentColor" />
                </span>
              </div>

              <div className="movie-body">
                <div className="movie-header">
                  <div className="movie-title-col">
                    <h2 className="movie-title">
                      <button type="button" className="title-plain-btn" onClick={() => onPreview(movie)}>
                        {movie.title}
                      </button>
                    </h2>
                    <div className="movie-meta">
                      {movie.releaseYear && <span>{movie.releaseYear}</span>}
                      {movie.rating && (
                        <>
                          <span className="meta-sep">·</span>
                          <span className="meta-rating">{movie.rating}</span>
                        </>
                      )}
                      {movie.genres.length > 0 && (
                        <>
                          <span className="meta-sep">·</span>
                          <span>{movie.genres.slice(0, 3).join(', ')}</span>
                        </>
                      )}
                    </div>

                    <div className="partner-status-row">
                      {dislikedBy.length > 0 ? (
                        <>
                          <span className="partner-status-label solo">
                            <User size={11} />
                            <span>Passed by</span>
                          </span>
                          {dislikedBy.map((p) => (
                            <span key={p.id} className="partner-pill muted">
                              <span className="mini-dot" style={{ background: p.avatarColor }} />
                              <span>{p.name}</span>
                            </span>
                          ))}
                        </>
                      ) : (
                        <span className="partner-status-label waiting">
                          Waiting on {unswipedBy.map((p) => p.name).join(', ')}
                        </span>
                      )}
                    </div>
                  </div>

                  <ScoreBadge rt={toRtInfo(movie)} />
                </div>

                {movie.synopsis && <p className="list-synopsis">{movie.synopsis}</p>}

                <div className="streaming-meta-footer">
                  <AvailabilityBadges availability={movie.availability} />
                  <div className="row-actions-inline">
                    <button type="button" className="btn-plain" onClick={() => onPreview(movie)}>
                      <Play size={12} fill="currentColor" />
                      <span>Preview</span>
                    </button>
                    <button type="button" className="btn-plain" onClick={() => onMarkWatched(movie)}>
                      <Check size={13} />
                      <span>Watched</span>
                    </button>
                    {movie.rtUrl && (
                      <a
                        href={movie.rtUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="showing-theater-link streaming-rt-link"
                      >
                        <span>RT</span>
                        <ArrowUpRight size={13} />
                      </a>
                    )}
                  </div>
                </div>
              </div>
            </article>
          ))}
        </main>
      ) : (
        <div className="empty-state">
          <h2>
            {strictlyPassedCount === 0 && !includeUnswiped
              ? 'No solo picks yet'
              : 'No solo picks match these filters'}
          </h2>
          <p>
            {strictlyPassedCount === 0 && !includeUnswiped
              ? 'Movies you swipe right on that your partner swipes left on will show up here for guilt-free solo watching.'
              : 'Try broadening the availability filter or enabling unswiped titles.'}
          </p>
          <div className="empty-actions">
            {!includeUnswiped && solo.length > 0 && (
              <button type="button" className="btn-plain" onClick={() => setIncludeUnswiped(true)}>
                Show likes they haven’t swiped on yet ({solo.length})
              </button>
            )}
            <button type="button" className="btn-solid" onClick={onGoToDeck}>
              <Sparkles size={14} />
              <span>Keep swiping</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}
