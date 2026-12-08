import type { RottenTomatoesInfo } from '../types';

interface ScoreBadgeProps {
  rt: RottenTomatoesInfo;
}

export function ScoreBadge({ rt }: ScoreBadgeProps) {
  const hasCritics = rt.criticsScore !== null;
  const hasAudience = rt.audienceScore !== null;

  if (!hasCritics && !hasAudience) {
    if (rt.url) {
      return (
        <a
          href={rt.url}
          target="_blank"
          rel="noopener noreferrer"
          className="rt-none"
          title="View on Rotten Tomatoes"
        >
          No RT score yet
        </a>
      );
    }
    return <span className="rt-none">No RT score yet</span>;
  }

  const criticsClass = !hasCritics
    ? 'none'
    : rt.criticsCertified
      ? 'certified'
      : rt.criticsScore! >= 60
        ? 'fresh'
        : 'rotten';

  const audienceClass = !hasAudience
    ? 'none'
    : rt.audienceScore! >= 60
      ? 'audience-fresh'
      : 'rotten';

  const criticsTitle = hasCritics
    ? `${rt.criticsCertified ? 'Certified Fresh · ' : rt.criticsScore! >= 60 ? 'Fresh · ' : 'Rotten · '}${rt.criticsScore}% Tomatometer${rt.criticsReviewCount ? ` (${rt.criticsReviewCount} reviews)` : ''}`
    : 'No Tomatometer score yet';

  const audienceTitle = hasAudience
    ? `${rt.audienceScore! >= 60 ? 'Fresh · ' : 'Rotten · '}${rt.audienceScore}% Popcornmeter${rt.audienceRatingCount ? ` (${rt.audienceRatingCount})` : ''}`
    : 'No Popcornmeter score yet';

  const content = (
    <>
      <div className="rt-metric" title={criticsTitle}>
        <span className={`rt-value-row ${criticsClass}`}>
          {hasCritics && <span className={`rt-dot ${criticsClass}`} />}
          <span>{hasCritics ? `${rt.criticsScore}%` : '—'}</span>
        </span>
        <span className="rt-label">
          {rt.criticsCertified ? 'Certified' : 'Critics'}
        </span>
      </div>

      <span className="rt-divider" aria-hidden="true" />

      <div className="rt-metric" title={audienceTitle}>
        <span className={`rt-value-row ${audienceClass}`}>
          {hasAudience && <span className={`rt-dot ${audienceClass}`} />}
          <span>{hasAudience ? `${rt.audienceScore}%` : '—'}</span>
        </span>
        <span className="rt-label">Audience</span>
      </div>
    </>
  );

  if (rt.url) {
    return (
      <a
        href={rt.url}
        target="_blank"
        rel="noopener noreferrer"
        className="rt-card"
        title={`Open ${rt.matchedTitle || 'movie'} on Rotten Tomatoes`}
      >
        {content}
      </a>
    );
  }

  return <div className="rt-card">{content}</div>;
}
