import { useEffect, useRef, useState } from 'react';
import { LocateFixed, MapPin, RotateCcw } from 'lucide-react';
import { HOME_ZIP } from '../api';
import type { AppTab, LocationInfo } from '../types';

interface HeaderProps {
  activeTab: AppTab;
  onChangeTab: (tab: AppTab) => void;
  zip: string;
  location: LocationInfo | null;
  detectingIp: boolean;
  onChangeZip: (nextZip: string) => void;
  onDetectIp: () => void;
}

export function Header({
  activeTab,
  onChangeTab,
  zip,
  location,
  detectingIp,
  onChangeZip,
  onDetectIp,
}: HeaderProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(zip);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(zip);
  }, [zip]);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draft.trim();
    if (!/^\d{5}$/.test(cleaned)) {
      setError('Enter a 5-digit US ZIP code.');
      return;
    }
    setError(null);
    setEditing(false);
    if (cleaned !== zip) {
      onChangeZip(cleaned);
    }
  };

  const cityLabel =
    location && location.city && location.stateCode
      ? `${location.city}, ${location.stateCode}`
      : location?.city || 'US';

  return (
    <header className="header-wrap">
      <div className="header">
        <div className="brand">
          <h1 className="brand-title">Movies</h1>
          <p className="brand-sub">AMC · Regal · Streaming · Swipe &amp; Match</p>
        </div>

        {(activeTab === 'theaters' || activeTab === 'swipe') && (
          <div className="location-bar">
            {editing ? (
              <form className="location-form" onSubmit={submit}>
                <input
                  ref={inputRef}
                  className="zip-input"
                  type="text"
                  inputMode="numeric"
                  maxLength={5}
                  value={draft}
                  onChange={(e) => {
                    setDraft(e.target.value.replace(/\D/g, '').slice(0, 5));
                    setError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setEditing(false);
                      setDraft(zip);
                      setError(null);
                    }
                  }}
                  placeholder="73071"
                  aria-label="ZIP code"
                />
                <button type="submit" className="btn-solid">
                  Go
                </button>
                <button
                  type="button"
                  className="btn-plain"
                  onClick={() => {
                    setEditing(false);
                    setDraft(zip);
                    setError(null);
                  }}
                >
                  Cancel
                </button>
              </form>
            ) : (
              <button
                type="button"
                className="location-trigger"
                onClick={() => setEditing(true)}
                title="Click to change ZIP code"
              >
                <MapPin size={14} strokeWidth={1.9} />
                <span>{cityLabel}</span>
                <span className="zip-code">{zip}</span>
              </button>
            )}

            <button
              type="button"
              className="btn-plain"
              onClick={onDetectIp}
              disabled={detectingIp}
              title="Detect ZIP code from your current IP address"
            >
              <LocateFixed size={13} strokeWidth={1.9} />
              <span>{detectingIp ? 'Locating…' : 'Use IP'}</span>
            </button>

            {zip !== HOME_ZIP && (
              <button
                type="button"
                className="btn-plain"
                onClick={() => {
                  setEditing(false);
                  setError(null);
                  onChangeZip(HOME_ZIP);
                }}
                title={`Reset back to ${HOME_ZIP}`}
              >
                <RotateCcw size={13} strokeWidth={1.9} />
                <span>{HOME_ZIP}</span>
              </button>
            )}

            {error && <div className="zip-error">{error}</div>}
          </div>
        )}
      </div>

      <nav className="primary-tabs" aria-label="Movie views">
        <button
          type="button"
          className={`primary-tab ${activeTab === 'theaters' ? 'active' : ''}`}
          onClick={() => onChangeTab('theaters')}
          aria-current={activeTab === 'theaters' ? 'page' : undefined}
        >
          In Theaters
        </button>
        <button
          type="button"
          className={`primary-tab ${activeTab === 'streaming' ? 'active' : ''}`}
          onClick={() => onChangeTab('streaming')}
          aria-current={activeTab === 'streaming' ? 'page' : undefined}
        >
          Streaming
        </button>
        <button
          type="button"
          className={`primary-tab ${activeTab === 'swipe' ? 'active' : ''}`}
          onClick={() => onChangeTab('swipe')}
          aria-current={activeTab === 'swipe' ? 'page' : undefined}
        >
          Swipe
        </button>
      </nav>
    </header>
  );
}
