import { Film, Play, ShoppingBag } from 'lucide-react';
import type { MovieAvailability } from '../types';

interface AvailabilityBadgesProps {
  availability: MovieAvailability;
  compact?: boolean;
  onCard?: boolean;
}

export function AvailabilityBadges({ availability, compact = false, onCard = false }: AvailabilityBadgesProps) {
  const { inTheaters, theaterNames, freeStreaming, paidStreaming } = availability;
  const maxFree = compact ? 2 : 4;
  const visibleFree = freeStreaming.slice(0, maxFree);
  const extraFree = freeStreaming.length - visibleFree.length;

  return (
    <div className={`avail-badges ${onCard ? 'on-card' : ''}`}>
      {inTheaters && (
        <span
          className="avail-pill avail-theaters"
          title={theaterNames.length ? `Playing at ${theaterNames.slice(0, 3).join(', ')}` : 'Playing in theaters'}
        >
          <Film size={11} />
          <span>In Theaters</span>
        </span>
      )}

      {visibleFree.map((svc) => (
        <span key={svc} className="avail-pill avail-free" title={`Included with ${svc}`}>
          <Play size={10} fill="currentColor" />
          <span>{svc}</span>
        </span>
      ))}
      {extraFree > 0 && <span className="avail-pill avail-free">+{extraFree} more</span>}

      {paidStreaming.length > 0 && (freeStreaming.length === 0 || !compact) && (
        <span className="avail-pill avail-paid" title={`Rent or buy on ${paidStreaming.join(', ')}`}>
          <ShoppingBag size={10} />
          <span>{paidStreaming.length === 1 && paidStreaming[0] !== 'Digital Rent/Buy' ? `Rent · ${paidStreaming[0]}` : 'Rent / Buy'}</span>
        </span>
      )}
    </div>
  );
}
