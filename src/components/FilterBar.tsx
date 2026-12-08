import { useState } from 'react';
import { Search, X } from 'lucide-react';
import type { ChainFilter, SortBy, TheaterSummary, TimeFilter } from '../types';

interface DateOption {
  iso: string;
  shortDay: string;
  label: string;
}

interface FilterBarProps {
  dates: DateOption[];
  selectedDate: string;
  onSelectDate: (iso: string) => void;
  chainFilter: ChainFilter;
  onChangeChain: (chain: ChainFilter) => void;
  minScore: number;
  onChangeMinScore: (score: number) => void;
  timeFilter: TimeFilter;
  onChangeTimeFilter: (tf: TimeFilter) => void;
  sortBy: SortBy;
  onChangeSortBy: (sort: SortBy) => void;
  searchQuery: string;
  onChangeSearch: (q: string) => void;
  theaters: TheaterSummary[];
  selectedTheaterCodes: Set<string>;
  onToggleTheater: (code: string) => void;
  onSelectDefaultTheaters: () => void;
  onSelectAllTheaters: () => void;
}

const SCORE_OPTIONS = [
  { value: 0, label: 'All' },
  { value: 60, label: '60%+' },
  { value: 75, label: '75%+' },
  { value: 85, label: '85%+' },
];

export function FilterBar({
  dates,
  selectedDate,
  onSelectDate,
  chainFilter,
  onChangeChain,
  minScore,
  onChangeMinScore,
  timeFilter,
  onChangeTimeFilter,
  sortBy,
  onChangeSortBy,
  searchQuery,
  onChangeSearch,
  theaters,
  selectedTheaterCodes,
  onToggleTheater,
  onSelectDefaultTheaters,
  onSelectAllTheaters,
}: FilterBarProps) {
  const [showAllTheaters, setShowAllTheaters] = useState(false);

  const chainFilteredTheaters =
    chainFilter === 'all' ? theaters : theaters.filter((t) => t.chain === chainFilter);

  const visibleTheaters = showAllTheaters
    ? chainFilteredTheaters
    : chainFilteredTheaters.slice(0, 4);

  const hasMoreTheaters = chainFilteredTheaters.length > 4;

  return (
    <section className="controls" aria-label="Filters">
      <div className="controls-row">
        <div className="date-strip" role="tablist" aria-label="Showtime date">
          {dates.map((d) => (
            <button
              key={d.iso}
              type="button"
              role="tab"
              aria-selected={selectedDate === d.iso}
              className={`date-pill ${selectedDate === d.iso ? 'active' : ''}`}
              onClick={() => onSelectDate(d.iso)}
            >
              <span className="date-pill-day">{d.shortDay}</span>
              <span className="date-pill-sub">{d.label}</span>
            </button>
          ))}
        </div>

        <div className="search-wrap">
          <Search size={14} className="search-icon" />
          <input
            type="text"
            className="search-input"
            value={searchQuery}
            onChange={(e) => onChangeSearch(e.target.value)}
            placeholder="Filter movies or genres…"
            aria-label="Filter movies or genres"
          />
          {searchQuery && (
            <button
              type="button"
              className="search-clear"
              onClick={() => onChangeSearch('')}
              aria-label="Clear search"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      <div className="controls-row">
        <div className="filter-groups">
          <div className="segmented" role="group" aria-label="Theater chain">
            <button
              type="button"
              className={`seg-btn ${chainFilter === 'all' ? 'active' : ''}`}
              onClick={() => onChangeChain('all')}
            >
              All chains
            </button>
            <button
              type="button"
              className={`seg-btn ${chainFilter === 'AMC' ? 'active' : ''}`}
              onClick={() => onChangeChain('AMC')}
            >
              <span className="chain-dot amc" />
              AMC
            </button>
            <button
              type="button"
              className={`seg-btn ${chainFilter === 'Regal' ? 'active' : ''}`}
              onClick={() => onChangeChain('Regal')}
            >
              <span className="chain-dot regal" />
              Regal
            </button>
          </div>

          <div className="segmented" role="group" aria-label="Minimum Rotten Tomatoes score">
            {SCORE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`seg-btn ${minScore === opt.value ? 'active' : ''}`}
                onClick={() => onChangeMinScore(opt.value)}
                title={opt.value === 0 ? 'Show all movies regardless of score' : `Only show movies rated ${opt.value}% or higher on Rotten Tomatoes`}
              >
                {opt.value === 0 ? 'Any score' : `RT ${opt.label}`}
              </button>
            ))}
          </div>

          <div className="segmented" role="group" aria-label="Time of day">
            <button
              type="button"
              className={`seg-btn ${timeFilter === 'all' ? 'active' : ''}`}
              onClick={() => onChangeTimeFilter('all')}
            >
              Anytime
            </button>
            <button
              type="button"
              className={`seg-btn ${timeFilter === 'matinee' ? 'active' : ''}`}
              onClick={() => onChangeTimeFilter('matinee')}
              title="Before 5:00 PM"
            >
              Matinee
            </button>
            <button
              type="button"
              className={`seg-btn ${timeFilter === 'evening' ? 'active' : ''}`}
              onClick={() => onChangeTimeFilter('evening')}
              title="5:00 PM and later"
            >
              Evening
            </button>
          </div>
        </div>

        <select
          className="sort-select"
          value={sortBy}
          onChange={(e) => onChangeSortBy(e.target.value as SortBy)}
          aria-label="Sort movies"
        >
          <option value="critics">Sort: Highest Critics Score</option>
          <option value="audience">Sort: Highest Audience Score</option>
          <option value="next">Sort: Next Showtime</option>
          <option value="title">Sort: Title (A–Z)</option>
        </select>
      </div>

      {chainFilteredTheaters.length > 0 && (
        <div className="theaters-strip" aria-label="Nearby theaters">
          <span className="theaters-label">Theaters:</span>
          {visibleTheaters.map((t) => {
            const isSelected = selectedTheaterCodes.has(t.code);
            return (
              <button
                key={t.code}
                type="button"
                className={`theater-chip ${isSelected ? 'selected' : ''}`}
                onClick={() => onToggleTheater(t.code)}
                aria-pressed={isSelected}
              >
                <span className={`chain-dot ${t.chain === 'AMC' ? 'amc' : 'regal'}`} />
                <span>{t.name}</span>
                {t.distanceMiles !== null && <span className="miles">{t.distanceMiles} mi</span>}
              </button>
            );
          })}

          {hasMoreTheaters && (
            <button
              type="button"
              className="theater-toggle-more"
              onClick={() => setShowAllTheaters((v) => !v)}
            >
              {showAllTheaters ? 'Fewer' : `+${chainFilteredTheaters.length - 4} more`}
            </button>
          )}

          {theaters.length > 2 && (
            <button
              type="button"
              className="theater-toggle-more"
              onClick={
                selectedTheaterCodes.size === theaters.length
                  ? onSelectDefaultTheaters
                  : onSelectAllTheaters
              }
            >
              {selectedTheaterCodes.size === theaters.length ? 'Nearest only' : 'Select all'}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
