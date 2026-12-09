import { useState } from 'react';
import { Check, Copy, Link2, Mail, Plus, Trash2, Tv, User, Users } from 'lucide-react';
import {
  AVAILABLE_STREAMING_SERVICES,
  deleteSwipeProfile,
  pairPartnerByEmail,
  setPartnerPairing,
  updateMyProfile,
} from '../api';
import type { PartnerLink, SwipeBootstrapResponse, SwipeProfile } from '../types';

interface PartnersSetupProps {
  bootstrap: SwipeBootstrapResponse;
  onRefresh: () => Promise<void>;
}

const COLOR_SWATCHES = ['#b91c1c', '#c2571a', '#0f766e', '#1d4ed8', '#7c3aed', '#be185d', '#4d7c0f', '#b45309'];

function isPaired(links: PartnerLink[], a: string, b: string): boolean {
  return links.some((l) => (l.userAId === a && l.userBId === b) || (l.userAId === b && l.userBId === a));
}

export function PartnersSetup({ bootstrap, onRefresh }: PartnersSetupProps) {
  const { currentProfile, profiles, partnerLinks, isAdmin, storageKind } = bootstrap;

  const [displayName, setDisplayName] = useState(currentProfile?.name || '');
  const [savingName, setSavingName] = useState(false);

  const [partnerEmail, setPartnerEmail] = useState('');
  const [partnerName, setPartnerName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const appSwipeUrl = `${window.location.origin}/?tab=swipe`;

  const handleCopyInvite = async () => {
    try {
      await navigator.clipboard.writeText(appSwipeUrl);
      setCopiedInvite(true);
      window.setTimeout(() => setCopiedInvite(false), 2200);
    } catch {
      window.prompt('Send this link to your watch partner so they can sign in with Google:', appSwipeUrl);
    }
  };

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentProfile || !displayName.trim()) return;
    setSavingName(true);
    setError(null);
    try {
      await updateMyProfile({ name: displayName.trim() });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update name.');
    } finally {
      setSavingName(false);
    }
  };

  const handleSetColor = async (avatarColor: string) => {
    if (!currentProfile) return;
    try {
      await updateMyProfile({ avatarColor });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update color.');
    }
  };

  const handleToggleService = async (svc: string) => {
    if (!currentProfile) return;
    const has = currentProfile.services.includes(svc);
    const next = has
      ? currentProfile.services.filter((s) => s !== svc)
      : [...currentProfile.services, svc];
    try {
      await updateMyProfile({ services: next });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save streaming services.');
    }
  };

  const handleAddPartner = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = partnerEmail.trim().toLowerCase();
    if (!email) return;
    setBusy(true);
    setError(null);
    try {
      await pairPartnerByEmail({
        partnerEmail: email,
        partnerName: partnerName.trim() || undefined,
      });
      setPartnerEmail('');
      setPartnerName('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to pair watch partner.');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePair = async (aId: string, bId: string) => {
    setBusy(true);
    setError(null);
    try {
      const currentlyPaired = isPaired(partnerLinks, aId, bId);
      await setPartnerPairing(aId, bId, !currentlyPaired);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update partner pairing.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteProfile = async (profile: SwipeProfile) => {
    if (!window.confirm(`Remove ${profile.name} (${profile.email ?? ''}) and their swipe history?`)) return;
    setBusy(true);
    setError(null);
    try {
      await deleteSwipeProfile(profile.id);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete profile.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="partners-page">
      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="btn-plain" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* Your Google Account & Display Settings */}
      {currentProfile && (
        <section className="setup-card">
          <div className="setup-card-head">
            <div>
              <h2 className="setup-card-title">
                <User size={16} />
                <span>Your Google Account</span>
              </h2>
              <p className="setup-card-sub">
                Signed in as <strong>{currentProfile.email}</strong>. Your swipes, learned taste, matches, and solo
                watchlist are stored under your Google account.
              </p>
            </div>
            <span className="storage-pill" title="Active backend storage engine">
              {storageKind === 'd1' ? 'Cloudflare D1' : storageKind === 'sqlite' ? 'SQLite' : 'Memory'}
            </span>
          </div>

          <form className="add-profile-form" onSubmit={handleSaveName}>
            <input
              type="text"
              className="setup-input"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Display name (e.g. Aaron)"
              maxLength={40}
              disabled={savingName}
            />
            <div className="swatch-row" aria-label="Avatar color">
              {COLOR_SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`color-swatch ${currentProfile.avatarColor === c ? 'active' : ''}`}
                  style={{ background: c }}
                  onClick={() => handleSetColor(c)}
                  aria-label={`Color ${c}`}
                />
              ))}
            </div>
            <button
              type="submit"
              className="btn-solid"
              disabled={savingName || !displayName.trim() || displayName.trim() === currentProfile.name}
            >
              {savingName ? 'Saving…' : 'Save name'}
            </button>
          </form>
        </section>
      )}

      {/* My Streaming Services */}
      {currentProfile && (
        <section className="setup-card">
          <div className="setup-card-head">
            <div>
              <h2 className="setup-card-title">
                <Tv size={16} />
                <span>Your Streaming Subscriptions</span>
              </h2>
              <p className="setup-card-sub">
                Select what you already subscribe to so you can filter your swipe deck, matches, and solo list to
                included streaming.
              </p>
            </div>
          </div>

          <div className="service-picker-grid">
            {AVAILABLE_STREAMING_SERVICES.map((svc) => {
              const selected = currentProfile.services.includes(svc);
              return (
                <button
                  key={svc}
                  type="button"
                  className={`service-toggle-chip ${selected ? 'selected' : ''}`}
                  onClick={() => handleToggleService(svc)}
                >
                  {selected && <Check size={12} />}
                  <span>{svc}</span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Pair Watch Partners by Google Email */}
      <section className="setup-card">
        <div className="setup-card-head">
          <div>
            <h2 className="setup-card-title">
              <Users size={16} />
              <span>Watch Partners</span>
            </h2>
            <p className="setup-card-sub">
              Pair with any number of watch partners using their Google email. You can add them even before they log in
              — once they sign in with Google at <strong>movies.gayle.dev</strong>, your matches sync automatically.
            </p>
          </div>
          <button type="button" className="btn-plain" onClick={handleCopyInvite}>
            {copiedInvite ? <Check size={13} /> : <Copy size={13} />}
            <span>{copiedInvite ? 'Copied invite link' : 'Copy invite link'}</span>
          </button>
        </div>

        <form className="add-profile-form" onSubmit={handleAddPartner}>
          <div className="email-input-wrap">
            <Mail size={14} className="search-icon" />
            <input
              type="email"
              className="setup-input with-icon"
              value={partnerEmail}
              onChange={(e) => setPartnerEmail(e.target.value)}
              placeholder="Partner's Google email (e.g. partner@gmail.com)"
              required
              disabled={busy}
            />
          </div>
          <input
            type="text"
            className="setup-input name-optional-input"
            value={partnerName}
            onChange={(e) => setPartnerName(e.target.value)}
            placeholder="Nickname (optional)"
            maxLength={40}
            disabled={busy}
          />
          <button type="submit" className="btn-solid" disabled={busy || !partnerEmail.trim()}>
            <Plus size={14} />
            <span>Pair partner</span>
          </button>
        </form>

        {/* Roster List */}
        {profiles.length > 0 && (
          <div className="roster-list">
            {profiles.map((p) => {
              const isMe = currentProfile?.id === p.id;
              const otherProfiles = profiles.filter((o) => o.id !== p.id);

              return (
                <div key={p.id} className={`roster-row ${isMe ? 'is-me' : ''}`}>
                  <div className="roster-main">
                    <div className="roster-identity">
                      <span className="avatar-dot" style={{ background: p.avatarColor }}>
                        {p.name.slice(0, 1).toUpperCase()}
                      </span>
                      <div>
                        <div className="roster-name-row">
                          <strong>{p.name}</strong>
                          {isMe && <span className="you-badge">You</span>}
                          {p.isAdmin && <span className="admin-badge">Admin</span>}
                        </div>
                        <div className="roster-stats">
                          {p.email && <span>{p.email} · </span>}
                          {p.likeCount} likes · {p.dislikeCount} passes
                          {p.watchedCount > 0 ? ` · ${p.watchedCount} watched` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="roster-actions">
                      {!isMe && currentProfile && isPaired(partnerLinks, currentProfile.id, p.id) && (
                        <button
                          type="button"
                          className="btn-plain"
                          disabled={busy}
                          onClick={() => handleTogglePair(currentProfile.id, p.id)}
                        >
                          Unpair
                        </button>
                      )}
                      {isAdmin && !isMe && (
                        <button
                          type="button"
                          className="btn-icon-danger"
                          onClick={() => handleDeleteProfile(p)}
                          title={`Delete ${p.name}`}
                          aria-label={`Delete ${p.name}`}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Pairing matrix chips */}
                  {otherProfiles.length > 0 && (isAdmin || isMe) && (
                    <div className="roster-pairs">
                      <span className="roster-pairs-label">
                        <Link2 size={12} />
                        <span>Paired with:</span>
                      </span>
                      <div className="pair-chips">
                        {otherProfiles.map((other) => {
                          const linked = isPaired(partnerLinks, p.id, other.id);
                          const canToggle = isAdmin || isMe;
                          return (
                            <button
                              key={other.id}
                              type="button"
                              className={`pair-chip ${linked ? 'linked' : ''}`}
                              disabled={!canToggle || busy}
                              onClick={() => handleTogglePair(p.id, other.id)}
                              title={
                                canToggle
                                  ? linked
                                    ? `Click to unpair ${p.name} & ${other.name}`
                                    : `Click to pair ${p.name} & ${other.name}`
                                  : undefined
                              }
                            >
                              <span className="mini-dot" style={{ background: other.avatarColor }} />
                              <span>{other.name}</span>
                              {linked && <Check size={11} />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
