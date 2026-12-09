import { useState } from 'react';
import { Check, Copy, Link2, Plus, Trash2, Tv, UserCheck, Users } from 'lucide-react';
import {
  AVAILABLE_STREAMING_SERVICES,
  createSwipeProfile,
  deleteSwipeProfile,
  setPartnerPairing,
  updateSwipeProfileServices,
} from '../api';
import type { PartnerLink, SwipeBootstrapResponse, SwipeProfile } from '../types';

interface PartnersSetupProps {
  bootstrap: SwipeBootstrapResponse;
  activeToken: string;
  adminKey: string;
  onSelectToken: (token: string) => void;
  onRefresh: () => Promise<void>;
}

const COLOR_SWATCHES = ['#b91c1c', '#c2571a', '#0f766e', '#1d4ed8', '#7c3aed', '#be185d', '#4d7c0f', '#b45309'];

function isPaired(links: PartnerLink[], a: string, b: string): boolean {
  return links.some((l) => (l.userAId === a && l.userBId === b) || (l.userAId === b && l.userBId === a));
}

export function PartnersSetup({
  bootstrap,
  activeToken,
  adminKey,
  onSelectToken,
  onRefresh,
}: PartnersSetupProps) {
  const { currentProfile, profiles, partnerLinks, isAdmin, storageKind } = bootstrap;

  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState(COLOR_SWATCHES[profiles.length % COLOR_SWATCHES.length]);
  const [autoPairWithMe, setAutoPairWithMe] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const shareUrlFor = (profile: SwipeProfile) => {
    if (!profile.token) return '';
    const url = new URL(window.location.href);
    url.searchParams.set('tab', 'swipe');
    url.searchParams.set('u', profile.token);
    return url.toString();
  };

  const handleCopyLink = async (profile: SwipeProfile) => {
    const link = shareUrlFor(profile);
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopiedId(profile.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === profile.id ? null : prev)), 2200);
    } catch {
      window.prompt(`Personal swipe link for ${profile.name}:`, link);
    }
  };

  const handleAddProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newName.trim();
    if (!cleaned) return;
    setBusy(true);
    setError(null);
    try {
      const pairWithIds = autoPairWithMe && currentProfile ? [currentProfile.id] : [];
      const res = await createSwipeProfile(
        {
          name: cleaned,
          avatarColor: newColor,
          pairWithIds,
          token: activeToken,
        },
        adminKey
      );
      setNewName('');
      setNewColor(COLOR_SWATCHES[(profiles.length + 1) % COLOR_SWATCHES.length]);
      if (!currentProfile && res.profile.token) {
        onSelectToken(res.profile.token);
      }
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePair = async (aId: string, bId: string) => {
    setBusy(true);
    setError(null);
    try {
      const currentlyPaired = isPaired(partnerLinks, aId, bId);
      await setPartnerPairing(aId, bId, !currentlyPaired, activeToken, adminKey);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update partner pairing.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteProfile = async (profile: SwipeProfile) => {
    if (!window.confirm(`Remove ${profile.name} and their swipe history?`)) return;
    setBusy(true);
    setError(null);
    try {
      await deleteSwipeProfile(profile.id, activeToken, adminKey);
      if (currentProfile?.id === profile.id) {
        const next = profiles.find((p) => p.id !== profile.id && p.token);
        onSelectToken(next?.token ?? '');
      }
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleService = async (svc: string) => {
    if (!currentProfile) return;
    const has = currentProfile.services.includes(svc);
    const next = has
      ? currentProfile.services.filter((s) => s !== svc)
      : [...currentProfile.services, svc];
    try {
      await updateSwipeProfileServices(currentProfile.id, next, activeToken, adminKey);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save streaming services.');
    }
  };

  return (
    <div className="partners-page">
      {storageKind === 'memory' && (
        <div className="setup-callout">
          <strong>Temporary in-memory mode:</strong> Attach a Cloudflare D1 binding named <code>DB</code> to persist
          profiles and swipes across deploys (<code>wrangler d1 create movies-db</code> &amp;{' '}
          <code>wrangler d1 execute movies-db --remote --file=db/schema.sql</code>). Local dev automatically persists
          to SQLite.
        </div>
      )}

      {error && (
        <div className="error-banner" role="alert">
          <span>{error}</span>
          <button type="button" className="btn-plain" onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {/* My Streaming Services */}
      {currentProfile && (
        <section className="setup-card">
          <div className="setup-card-head">
            <div>
              <h2 className="setup-card-title">
                <Tv size={16} />
                <span>{currentProfile.name}’s Streaming Services</span>
              </h2>
              <p className="setup-card-sub">
                Pick the subscriptions you already pay for so you can filter your swipe deck, matches, and solo list to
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

      {/* Watch Partners Roster & Backend Pairing */}
      <section className="setup-card">
        <div className="setup-card-head">
          <div>
            <h2 className="setup-card-title">
              <Users size={16} />
              <span>Watch Partners &amp; Backend Pairing</span>
            </h2>
            <p className="setup-card-sub">
              Add yourself and any number of watch partners, pair whoever watches movies together, and send each person
              their personal link so they can swipe from their own phone.
            </p>
          </div>
          <span className="storage-pill" title="Active backend storage engine">
            {storageKind === 'd1' ? 'Cloudflare D1' : storageKind === 'sqlite' ? 'SQLite' : 'Memory'}
          </span>
        </div>

        {/* Add Profile Form */}
        {isAdmin && (
          <form className="add-profile-form" onSubmit={handleAddProfile}>
            <input
              type="text"
              className="setup-input"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={profiles.length === 0 ? 'Your name (e.g. Aaron)' : 'Add watch partner (e.g. Sarah, Alex…)'}
              maxLength={40}
              disabled={busy}
            />
            <div className="swatch-row" aria-label="Avatar color">
              {COLOR_SWATCHES.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`color-swatch ${newColor === c ? 'active' : ''}`}
                  style={{ background: c }}
                  onClick={() => setNewColor(c)}
                  aria-label={`Color ${c}`}
                />
              ))}
            </div>
            {currentProfile && (
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={autoPairWithMe}
                  onChange={(e) => setAutoPairWithMe(e.target.checked)}
                />
                <span>Pair with {currentProfile.name}</span>
              </label>
            )}
            <button type="submit" className="btn-solid" disabled={busy || !newName.trim()}>
              <Plus size={14} />
              <span>Add</span>
            </button>
          </form>
        )}

        {/* Roster List */}
        {profiles.length > 0 ? (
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
                          {isMe && <span className="you-badge">Active</span>}
                        </div>
                        <div className="roster-stats">
                          {p.likeCount} likes · {p.dislikeCount} passes
                          {p.watchedCount > 0 ? ` · ${p.watchedCount} watched` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="roster-actions">
                      {p.token && (
                        <button
                          type="button"
                          className="btn-plain"
                          onClick={() => handleCopyLink(p)}
                          title={`Copy personal swipe link for ${p.name}`}
                        >
                          {copiedId === p.id ? <Check size={13} /> : <Copy size={13} />}
                          <span>{copiedId === p.id ? 'Copied link' : 'Copy personal link'}</span>
                        </button>
                      )}
                      {p.token && !isMe && (
                        <button
                          type="button"
                          className="btn-plain"
                          onClick={() => onSelectToken(p.token!)}
                          title={`Switch to swiping as ${p.name}`}
                        >
                          <UserCheck size={13} />
                          <span>Swipe as {p.name}</span>
                        </button>
                      )}
                      {isAdmin && profiles.length > 1 && (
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

                  {/* Pairing toggles */}
                  {otherProfiles.length > 0 && (
                    <div className="roster-pairs">
                      <span className="roster-pairs-label">
                        <Link2 size={12} />
                        <span>Paired with:</span>
                      </span>
                      <div className="pair-chips">
                        {otherProfiles.map((other) => {
                          const linked = isPaired(partnerLinks, p.id, other.id);
                          return (
                            <button
                              key={other.id}
                              type="button"
                              className={`pair-chip ${linked ? 'linked' : ''}`}
                              disabled={!isAdmin || busy}
                              onClick={() => handleTogglePair(p.id, other.id)}
                              title={
                                isAdmin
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
        ) : (
          <div className="empty-state">
            <h2>Set up your first profile</h2>
            <p>Enter your name above to start swiping, then add as many watch partners as you like.</p>
          </div>
        )}
      </section>
    </div>
  );
}
