import { verifyCloudflareAccessRequest } from './cfAccessAuth.js';
import type { DbAdapter } from './db.js';
import { DEFAULT_ZIP } from './location.js';
import { buildTasteSummary, rankDeckForUser, trainTasteModel } from './recommender.js';
import { resolveTrailerAndDetail } from './rtTrailer.js';
import { buildUnifiedCatalog } from './swipeCatalog.js';
import { normalizeEmail, SwipeStore } from './swipeStore.js';
import type { MatchedMovie, SoloMovie, SwipeDecision, SwipeMovie, SwipeProfile } from './types.js';

export interface SwipeApiEnv {
  tmdbApiKey?: string;
  cfAccessTeamDomain?: string;
  cfAccessAud?: string;
  adminEmails?: string; // comma-separated emails, e.g. "wyliga@gmail.com"
  devUserEmail?: string; // local dev only when CF Access is unset
}

function stripEmbedding(movie: SwipeMovie): SwipeMovie {
  if (!movie.embedding) return movie;
  const { embedding: _drop, ...clean } = movie;
  return clean;
}

function json(body: unknown, status = 200, cacheControl = 'no-store'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
    },
  });
}

async function readJsonBody<T = Record<string, unknown>>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    return {} as T;
  }
}

function isConfiguredAdmin(email: string, env: SwipeApiEnv): boolean {
  const list = (env.adminEmails || 'wyliga@gmail.com')
    .split(',')
    .map((e) => normalizeEmail(e))
    .filter(Boolean);
  return list.includes(normalizeEmail(email));
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function matchesAvailabilityFilter(
  movie: SwipeMovie,
  availability: string,
  userServices: string[],
  specificService: string
): boolean {
  if (specificService && specificService !== 'all') {
    if (specificService === 'theaters') return movie.availability.inTheaters;
    if (specificService === 'paid') return movie.availability.paidStreaming.length > 0;
    return movie.availability.freeStreaming.some((s) => s.toLowerCase() === specificService.toLowerCase());
  }

  switch (availability) {
    case 'theaters':
      return movie.availability.inTheaters;
    case 'free_streaming':
      return movie.availability.freeStreaming.length > 0;
    case 'paid_streaming':
      return movie.availability.paidStreaming.length > 0 && movie.availability.freeStreaming.length === 0;
    case 'my_services':
      if (userServices.length === 0) return movie.availability.freeStreaming.length > 0;
      return movie.availability.freeStreaming.some((s) =>
        userServices.some((us) => us.toLowerCase() === s.toLowerCase())
      );
    default:
      return true;
  }
}

async function resolveAuthenticatedProfile(
  request: Request,
  store: SwipeStore,
  env: SwipeApiEnv
): Promise<SwipeProfile | null> {
  const verified = await verifyCloudflareAccessRequest(request, {
    teamDomain: env.cfAccessTeamDomain,
    aud: env.cfAccessAud,
    devEmail: env.devUserEmail,
  });
  if (!verified) return null;

  return store.getOrCreateProfileByEmail({
    email: verified.email,
    name: verified.defaultName,
    isAdmin: isConfiguredAdmin(verified.email, env),
  });
}

export async function handleSwipeRequest(
  request: Request,
  pathname: string,
  db: DbAdapter | null,
  env: SwipeApiEnv = {}
): Promise<Response> {
  const url = new URL(request.url);
  const store = new SwipeStore(db);

  // Public read-only trailer & movie detail endpoint
  if (pathname === '/api/swipe/trailer' && request.method === 'GET') {
    const movieId = (url.searchParams.get('id') || '').trim();
    if (!movieId) return json({ error: 'id is required.' }, 400);

    const publicId = url.searchParams.get('publicId') || null;
    const title = url.searchParams.get('title') || undefined;
    const yearRaw = url.searchParams.get('year');
    const year = yearRaw && /^\d{4}$/.test(yearRaw) ? Number(yearRaw) : null;
    const rtUrl = url.searchParams.get('rtUrl') || null;

    const resolved = await resolveTrailerAndDetail({
      movieId,
      title,
      year,
      knownPublicId: publicId,
      rtUrl,
      tmdbApiKey: env.tmdbApiKey,
    });

    return json(resolved, 200, 'public, max-age=1800');
  }

  const current = await resolveAuthenticatedProfile(request, store, env);
  const authMode: 'google' | 'dev' = env.cfAccessTeamDomain && env.cfAccessAud ? 'google' : 'dev';

  // 1. Bootstrap: auth status, current Google profile, watch partners, admin roster
  if (pathname === '/api/swipe/bootstrap' && request.method === 'GET') {
    if (!current) {
      return json({
        authenticated: false,
        authMode,
        loginUrl: '/auth/login?next=%2F%3Ftab%3Dswipe',
        logoutUrl: '/auth/logout',
        storageKind: store.storageKind,
        isAdmin: false,
        currentProfile: null,
        profiles: [],
        partnerLinks: [],
        partners: [],
      });
    }

    const allProfiles = await store.listProfiles();
    const partnerLinks = await store.listPartnerLinks();
    const partnerIds = new Set(await store.getPartnerIdsForProfile(current.id));
    const partners = allProfiles.filter((p) => partnerIds.has(p.id));

    // Only admins see the full roster of all accounts; regular users see themselves + their paired partners
    const visibleProfiles = current.isAdmin
      ? allProfiles
      : allProfiles.filter((p) => p.id === current.id || partnerIds.has(p.id));
    const visibleLinks = current.isAdmin
      ? partnerLinks
      : partnerLinks.filter((l) => l.userAId === current.id || l.userBId === current.id);

    return json({
      authenticated: true,
      authMode,
      loginUrl: '/auth/login?next=%2F%3Ftab%3Dswipe',
      logoutUrl: '/auth/logout',
      storageKind: store.storageKind,
      isAdmin: current.isAdmin,
      currentProfile: current,
      profiles: visibleProfiles,
      partnerLinks: visibleLinks,
      partners,
    });
  }

  // Every endpoint below requires a verified Google sign-in
  if (!current) {
    return json(
      {
        error: 'Please sign in with Google to use Movie Tinder.',
        loginUrl: '/auth/login?next=%2F%3Ftab%3Dswipe',
      },
      401
    );
  }

  // 2. Update current user's display name, color, or streaming services
  if (pathname === '/api/swipe/me' && request.method === 'PATCH') {
    const body = await readJsonBody<{
      name?: string;
      avatarColor?: string;
      services?: string[];
    }>(request);

    const updated = await store.updateProfile(current.id, {
      name: body.name,
      avatarColor: body.avatarColor,
      services: body.services,
    });
    return json({ profile: updated });
  }

  // 3. Admin: pre-create / manage profiles by Google email
  if (pathname === '/api/swipe/profiles' && request.method === 'POST') {
    const body = await readJsonBody<{
      email?: string;
      name?: string;
      avatarColor?: string;
      pairWithIds?: string[];
    }>(request);

    const email = normalizeEmail(body.email || '');
    if (!isValidEmail(email)) {
      return json({ error: 'Please enter a valid Google email address.' }, 400);
    }

    const created = await store.getOrCreateProfileByEmail({
      email,
      name: body.name,
      avatarColor: body.avatarColor,
      isAdmin: isConfiguredAdmin(email, env),
    });

    // Pair with current user (or requested IDs if admin)
    const targetPairIds =
      current.isAdmin && Array.isArray(body.pairWithIds)
        ? body.pairWithIds
        : [current.id];

    for (const otherId of targetPairIds) {
      if (otherId && otherId !== created.id) {
        await store.pairPartners(created.id, otherId).catch(() => {});
      }
    }

    return json({ profile: created }, 201);
  }

  const profileMatch = pathname.match(/^\/api\/swipe\/profiles\/([^/]+)$/);
  if (profileMatch) {
    const targetId = decodeURIComponent(profileMatch[1]);
    if (request.method === 'PATCH') {
      if (!current.isAdmin && current.id !== targetId) {
        return json({ error: 'Unauthorized to edit this profile.' }, 403);
      }
      const body = await readJsonBody<{ name?: string; avatarColor?: string; services?: string[] }>(request);
      const updated = await store.updateProfile(targetId, body);
      return json({ profile: updated });
    }

    if (request.method === 'DELETE') {
      if (!current.isAdmin) {
        return json({ error: 'Admin access required.' }, 403);
      }
      if (targetId === current.id) {
        return json({ error: 'Cannot delete your own active account.' }, 400);
      }
      await store.deleteProfile(targetId);
      return json({ ok: true });
    }
  }

  // 4. Pair / Unpair watch partners (by Google email or profile IDs)
  if (pathname === '/api/swipe/partners' && (request.method === 'POST' || request.method === 'DELETE')) {
    const body = await readJsonBody<{
      partnerEmail?: string;
      partnerName?: string;
      userAId?: string;
      userBId?: string;
      partnerId?: string;
      label?: string | null;
    }>(request);

    if (request.method === 'POST') {
      // Pair current user with a partner by Google email (pre-creating partner if they haven't logged in yet!)
      if (body.partnerEmail) {
        const email = normalizeEmail(body.partnerEmail);
        if (!isValidEmail(email)) {
          return json({ error: 'Please enter a valid Google email address.' }, 400);
        }
        if (current.email && email === normalizeEmail(current.email)) {
          return json({ error: 'That is your own Google account.' }, 400);
        }
        const partner = await store.getOrCreateProfileByEmail({
          email,
          name: body.partnerName,
          isAdmin: isConfiguredAdmin(email, env),
        });
        const link = await store.pairPartners(current.id, partner.id, body.label ?? null);
        return json({ link, partner }, 201);
      }

      // Pair two existing profiles (admin for any pair, or current user with someone)
      const userAId = (body.userAId || current.id).trim();
      const userBId = (body.userBId || body.partnerId || '').trim();
      if (!userAId || !userBId) {
        return json({ error: 'Provide partnerEmail or userAId and userBId.' }, 400);
      }
      if (!current.isAdmin && userAId !== current.id && userBId !== current.id) {
        return json({ error: 'Only admins can manage pairings between other users.' }, 403);
      }
      const link = await store.pairPartners(userAId, userBId, body.label ?? null);
      return json({ link }, 201);
    }

    // DELETE: unpair
    const userAId = (body.userAId || current.id).trim();
    const userBId = (body.userBId || body.partnerId || '').trim();
    if (!userAId || !userBId) {
      return json({ error: 'userAId and userBId are required.' }, 400);
    }
    if (!current.isAdmin && userAId !== current.id && userBId !== current.id) {
      return json({ error: 'Only admins can unpair other users.' }, 403);
    }
    await store.unpairPartners(userAId, userBId);
    return json({ ok: true });
  }

  // 5. Personalized Swipe Deck
  if (pathname === '/api/swipe/deck' && request.method === 'GET') {
    const zip = (url.searchParams.get('zip') || DEFAULT_ZIP).trim();
    const sourceFilter = (url.searchParams.get('source') || 'all').trim();
    const availability = (url.searchParams.get('availability') || 'all').trim();
    const service = (url.searchParams.get('service') || 'all').trim();
    const limit = Math.max(10, Math.min(80, Number(url.searchParams.get('limit') || 36)));

    const [catalog, userSwipes, partnerIds, snapshots] = await Promise.all([
      buildUnifiedCatalog({ zip, tmdbApiKey: env.tmdbApiKey, includeTheaters: true }),
      store.getSwipesForProfile(current.id),
      store.getPartnerIdsForProfile(current.id),
      store.getMovieSnapshots(),
    ]);

    const partnerSwipesMap = await store.getSwipesForProfiles(partnerIds);
    const partnerLikedIds = new Set<string>();
    const partnerLikeCounts = new Map<string, number>();
    const partnerDislikedIds = new Set<string>();
    for (const swipes of partnerSwipesMap.values()) {
      for (const s of swipes) {
        if (s.decision === 'like') {
          partnerLikedIds.add(s.movieId);
          partnerLikeCounts.set(s.movieId, (partnerLikeCounts.get(s.movieId) ?? 0) + 1);
        } else if (s.decision === 'dislike') {
          partnerDislikedIds.add(s.movieId);
        }
      }
    }

    let matchCount = 0;
    let soloPassedCount = 0;
    for (const s of userSwipes) {
      if (s.decision !== 'like') continue;
      if (partnerLikedIds.has(s.movieId)) matchCount++;
      if (partnerDislikedIds.has(s.movieId)) soloPassedCount++;
    }

    const allMoviesLookup = new Map<string, SwipeMovie>();
    for (const [id, snap] of snapshots.entries()) allMoviesLookup.set(id, snap);
    for (const m of catalog) {
      const snap = snapshots.get(m.id);
      if (snap?.trailerUrl && !m.trailerUrl) m.trailerUrl = snap.trailerUrl;
      allMoviesLookup.set(m.id, m);
    }

    let candidates = catalog;
    if (sourceFilter === 'theaters') {
      candidates = candidates.filter((m) => m.availability.inTheaters);
    } else if (sourceFilter === 'streaming') {
      candidates = candidates.filter((m) => m.sources.includes('streaming'));
    } else if (sourceFilter === 'new') {
      candidates = candidates.filter(
        (m) => m.availability.inTheaters || m.sources.includes('streaming') || (m.releaseYear !== null && m.releaseYear >= 2023)
      );
    } else if (sourceFilter === 'classics') {
      candidates = candidates.filter((m) => m.sources.includes('classic'));
    }

    candidates = candidates.filter((m) =>
      matchesAvailabilityFilter(m, availability, current.services, service)
    );

    const { deck, taste } = rankDeckForUser({
      candidates,
      userSwipes,
      allMoviesLookup,
      partnerLikedIds,
      partnerLikeCounts,
      profileId: current.id,
      limit,
    });

    const swipedSet = new Set(userSwipes.map((s) => s.movieId));
    const unswipedCount = candidates.filter((m) => !swipedSet.has(m.id)).length;

    return json({
      deck,
      taste,
      totalCatalog: catalog.length,
      unswipedCount,
      matchCount,
      soloPassedCount,
    });
  }

  // 6. Record or Undo a swipe
  if (pathname === '/api/swipe/vote') {
    if (request.method === 'POST') {
      const body = await readJsonBody<{
        movieId?: string;
        decision?: SwipeDecision;
        movie?: SwipeMovie;
      }>(request);

      const movieId = (body.movieId || '').trim();
      const decision = body.decision;
      if (!movieId || !decision || !['like', 'dislike', 'loved', 'watched', 'skip'].includes(decision)) {
        return json({ error: 'movieId and decision (like | dislike | loved | watched | skip) are required.' }, 400);
      }

      await store.recordSwipe(current.id, movieId, decision, body.movie);

      const instantMatches: Array<{ id: string; name: string; avatarColor: string }> = [];
      if (decision === 'like') {
        const partnerIds = await store.getPartnerIdsForProfile(current.id);
        if (partnerIds.length > 0) {
          const [partnerSwipesMap, allProfiles] = await Promise.all([
            store.getSwipesForProfiles(partnerIds),
            store.listProfiles(),
          ]);
          const profileById = new Map(allProfiles.map((p) => [p.id, p]));
          for (const pid of partnerIds) {
            const swipes = partnerSwipesMap.get(pid) ?? [];
            if (swipes.some((s) => s.movieId === movieId && s.decision === 'like')) {
              const p = profileById.get(pid);
              if (p) instantMatches.push({ id: p.id, name: p.name, avatarColor: p.avatarColor });
            }
          }
        }
      }

      return json({ ok: true, instantMatches });
    }

    if (request.method === 'DELETE') {
      const movieId = (url.searchParams.get('movieId') || '').trim();
      if (!movieId) return json({ error: 'movieId is required.' }, 400);
      await store.deleteSwipe(current.id, movieId);
      return json({ ok: true });
    }
  }

  // 7. Matches, Solo Watchlist, My Likes & Taste Summary
  if (pathname === '/api/swipe/matches' && request.method === 'GET') {
    const zip = (url.searchParams.get('zip') || DEFAULT_ZIP).trim();
    const [catalog, userSwipes, partnerIds, allProfiles, snapshots] = await Promise.all([
      buildUnifiedCatalog({ zip, tmdbApiKey: env.tmdbApiKey, includeTheaters: true }),
      store.getSwipesForProfile(current.id),
      store.getPartnerIdsForProfile(current.id),
      store.listProfiles(),
      store.getMovieSnapshots(),
    ]);

    const partnerSwipesMap = await store.getSwipesForProfiles(partnerIds);
    const profileById = new Map(allProfiles.map((p) => [p.id, p]));
    const partners = partnerIds
      .map((id) => profileById.get(id))
      .filter((p): p is SwipeProfile => Boolean(p))
      .map((p) => ({ id: p.id, name: p.name, avatarColor: p.avatarColor }));

    const movieMap = new Map<string, SwipeMovie>();
    for (const [id, snap] of snapshots.entries()) movieMap.set(id, snap);
    for (const m of catalog) {
      const prev = movieMap.get(m.id);
      if (prev) {
        movieMap.set(m.id, {
          ...prev,
          ...m,
          posterUrl: m.posterUrl ?? prev.posterUrl,
          synopsis: m.synopsis ?? prev.synopsis,
          director: m.director ?? prev.director,
          cast: m.cast.length ? m.cast : prev.cast,
          availability: {
            inTheaters: m.availability.inTheaters,
            theaterNames: m.availability.theaterNames,
            freeStreaming: m.availability.freeStreaming.length
              ? m.availability.freeStreaming
              : prev.availability.freeStreaming,
            paidStreaming: m.availability.paidStreaming.length
              ? m.availability.paidStreaming
              : prev.availability.paidStreaming,
          },
        });
      } else {
        movieMap.set(m.id, m);
      }
    }

    const partnerDecision = new Map<string, Map<string, SwipeDecision>>();
    for (const pid of partnerIds) {
      const m = new Map<string, SwipeDecision>();
      for (const s of partnerSwipesMap.get(pid) ?? []) {
        m.set(s.movieId, s.decision);
      }
      partnerDecision.set(pid, m);
    }

    const matches: MatchedMovie[] = [];
    const solo: SoloMovie[] = [];
    const myLikes: SwipeMovie[] = [];
    const watched: SwipeMovie[] = [];

    for (const swipe of userSwipes) {
      const movie = movieMap.get(swipe.movieId);
      if (!movie) continue;
      const cleanMovie = stripEmbedding(movie);

      if (swipe.decision === 'watched' || swipe.decision === 'loved') {
        watched.push(cleanMovie);
        continue;
      }
      if (swipe.decision !== 'like') continue;

      myLikes.push(cleanMovie);

      const matchedWith: Array<{ id: string; name: string; avatarColor: string }> = [];
      const dislikedBy: Array<{ id: string; name: string; avatarColor: string }> = [];
      const unswipedBy: Array<{ id: string; name: string; avatarColor: string }> = [];

      for (const partner of partners) {
        const dec = partnerDecision.get(partner.id)?.get(swipe.movieId);
        if (dec === 'like') matchedWith.push(partner);
        else if (dec === 'dislike') dislikedBy.push(partner);
        else unswipedBy.push(partner);
      }

      if (matchedWith.length > 0) {
        matches.push({ movie: cleanMovie, matchedWith, likedAt: swipe.updatedAt });
      }
      if (dislikedBy.length > 0 || (partners.length > 0 && matchedWith.length === 0)) {
        solo.push({ movie: cleanMovie, dislikedBy, unswipedBy, likedAt: swipe.updatedAt });
      }
    }

    matches.sort(
      (a, b) =>
        b.matchedWith.length - a.matchedWith.length ||
        Number(b.movie.availability.inTheaters) - Number(a.movie.availability.inTheaters) ||
        b.likedAt.localeCompare(a.likedAt)
    );

    solo.sort(
      (a, b) =>
        b.dislikedBy.length - a.dislikedBy.length ||
        Number(b.movie.availability.inTheaters) - Number(a.movie.availability.inTheaters) ||
        b.likedAt.localeCompare(a.likedAt)
    );

    const model = trainTasteModel(userSwipes, movieMap);
    const taste = buildTasteSummary(model);

    return json({
      partners,
      matches,
      solo,
      myLikes,
      watched,
      taste,
    });
  }

  return json({ error: 'Not found' }, 404);
}
