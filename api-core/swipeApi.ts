import type { DbAdapter } from './db.js';
import { DEFAULT_ZIP } from './location.js';
import { buildTasteSummary, rankDeckForUser, trainTasteModel } from './recommender.js';
import { resolveTrailerAndDetail } from './rtTrailer.js';
import { buildUnifiedCatalog } from './swipeCatalog.js';
import { SwipeStore } from './swipeStore.js';
import type { MatchedMovie, SoloMovie, SwipeDecision, SwipeMovie, SwipeProfile } from './types.js';

export interface SwipeApiEnv {
  tmdbApiKey?: string;
  adminKey?: string;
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

function getToken(request: Request, url: URL, bodyToken?: string): string {
  return (
    bodyToken ||
    url.searchParams.get('token') ||
    request.headers.get('x-swipe-token') ||
    ''
  ).trim();
}

function isAuthorizedAdmin(request: Request, url: URL, env: SwipeApiEnv, profile: SwipeProfile | null): boolean {
  if (!env.adminKey) return true;
  const provided = request.headers.get('x-admin-key') || url.searchParams.get('adminKey') || '';
  if (provided && provided === env.adminKey) return true;
  if (profile?.isAdmin) return true;
  return false;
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

export async function handleSwipeRequest(
  request: Request,
  pathname: string,
  db: DbAdapter | null,
  env: SwipeApiEnv = {}
): Promise<Response> {
  const url = new URL(request.url);
  const store = new SwipeStore(db);

  // 1. Bootstrap: current profile, roster, partner pairings
  if (pathname === '/api/swipe/bootstrap' && request.method === 'GET') {
    const token = getToken(request, url);
    const current = token ? await store.getProfileByToken(token) : null;
    const isAdmin = isAuthorizedAdmin(request, url, env, current);
    const profiles = await store.listProfiles(isAdmin);
    const partnerLinks = await store.listPartnerLinks();

    // Always include current user's own token
    const safeProfiles = profiles.map((p) =>
      current && p.id === current.id ? { ...p, token: current.token } : p
    );

    const partnerIds = current ? new Set(await store.getPartnerIdsForProfile(current.id)) : new Set<string>();
    const partners = safeProfiles.filter((p) => partnerIds.has(p.id)).map(({ token: _t, ...rest }) => rest);

    return json({
      storageKind: store.storageKind,
      adminProtected: Boolean(env.adminKey),
      isAdmin,
      currentProfile: current,
      profiles: safeProfiles,
      partnerLinks,
      partners,
    });
  }

  // 2. Create profile
  if (pathname === '/api/swipe/profiles' && request.method === 'POST') {
    const body = await readJsonBody<{
      name?: string;
      avatarColor?: string;
      services?: string[];
      pairWithIds?: string[];
      token?: string;
    }>(request);

    const name = (body.name || '').trim();
    if (!name) return json({ error: 'Please enter a profile name.' }, 400);

    const token = getToken(request, url, body.token);
    const current = token ? await store.getProfileByToken(token) : null;
    const existing = await store.listProfiles(false);
    if (existing.length > 0 && !isAuthorizedAdmin(request, url, env, current)) {
      return json({ error: 'Admin access required to add profiles.' }, 403);
    }

    const created = await store.createProfile({
      name,
      avatarColor: body.avatarColor,
      services: Array.isArray(body.services) ? body.services : [],
    });

    if (Array.isArray(body.pairWithIds)) {
      for (const otherId of body.pairWithIds) {
        if (otherId && otherId !== created.id) {
          await store.pairPartners(created.id, otherId).catch(() => {});
        }
      }
    }

    return json({ profile: created }, 201);
  }

  // 3. Update / Delete profile
  const profileMatch = pathname.match(/^\/api\/swipe\/profiles\/([^/]+)$/);
  if (profileMatch) {
    const targetId = decodeURIComponent(profileMatch[1]);
    if (request.method === 'PATCH') {
      const body = await readJsonBody<{ services?: string[]; token?: string }>(request);
      const token = getToken(request, url, body.token);
      const current = token ? await store.getProfileByToken(token) : null;
      const isAdmin = isAuthorizedAdmin(request, url, env, current);
      if (!isAdmin && current?.id !== targetId) {
        return json({ error: 'Unauthorized to edit this profile.' }, 403);
      }
      if (Array.isArray(body.services)) {
        await store.updateProfileServices(targetId, body.services);
      }
      const updated = await store.getProfileById(targetId, isAdmin || current?.id === targetId);
      return json({ profile: updated });
    }

    if (request.method === 'DELETE') {
      const token = getToken(request, url);
      const current = token ? await store.getProfileByToken(token) : null;
      if (!isAuthorizedAdmin(request, url, env, current)) {
        return json({ error: 'Admin access required.' }, 403);
      }
      await store.deleteProfile(targetId);
      return json({ ok: true });
    }
  }

  // 4. Pair / Unpair watch partners
  if (pathname === '/api/swipe/partners' && (request.method === 'POST' || request.method === 'DELETE')) {
    const body = await readJsonBody<{
      userAId?: string;
      userBId?: string;
      label?: string | null;
      token?: string;
    }>(request);

    const token = getToken(request, url, body.token);
    const current = token ? await store.getProfileByToken(token) : null;
    if (!isAuthorizedAdmin(request, url, env, current)) {
      return json({ error: 'Admin access required to manage partner pairings.' }, 403);
    }

    const userAId = (body.userAId || '').trim();
    const userBId = (body.userBId || '').trim();
    if (!userAId || !userBId) {
      return json({ error: 'Both userAId and userBId are required.' }, 400);
    }

    if (request.method === 'POST') {
      const link = await store.pairPartners(userAId, userBId, body.label ?? null);
      return json({ link }, 201);
    } else {
      await store.unpairPartners(userAId, userBId);
      return json({ ok: true });
    }
  }

  // 5. Personalized Swipe Deck
  if (pathname === '/api/swipe/deck' && request.method === 'GET') {
    const token = getToken(request, url);
    const profile = token ? await store.getProfileByToken(token) : null;
    if (!profile) {
      return json({ error: 'Select or create a profile first.' }, 401);
    }

    const zip = (url.searchParams.get('zip') || DEFAULT_ZIP).trim();
    const sourceFilter = (url.searchParams.get('source') || 'all').trim(); // all | new | theaters | streaming | classics
    const availability = (url.searchParams.get('availability') || 'all').trim(); // all | theaters | free_streaming | paid_streaming | my_services
    const service = (url.searchParams.get('service') || 'all').trim();
    const limit = Math.max(10, Math.min(80, Number(url.searchParams.get('limit') || 36)));

    const [catalog, userSwipes, partnerIds, snapshots] = await Promise.all([
      buildUnifiedCatalog({ zip, tmdbApiKey: env.tmdbApiKey, includeTheaters: true }),
      store.getSwipesForProfile(profile.id),
      store.getPartnerIdsForProfile(profile.id),
      store.getMovieSnapshots(),
    ]);

    const partnerSwipesMap = await store.getSwipesForProfiles(partnerIds);
    const partnerLikedIds = new Set<string>();
    for (const swipes of partnerSwipesMap.values()) {
      for (const s of swipes) {
        if (s.decision === 'like') partnerLikedIds.add(s.movieId);
      }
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
      matchesAvailabilityFilter(m, availability, profile.services, service)
    );

    const { deck, taste } = rankDeckForUser({
      candidates,
      userSwipes,
      allMoviesLookup,
      partnerLikedIds,
      profileId: profile.id,
      limit,
    });

    const swipedSet = new Set(userSwipes.map((s) => s.movieId));
    const unswipedCount = candidates.filter((m) => !swipedSet.has(m.id)).length;

    return json({
      deck,
      taste,
      totalCatalog: catalog.length,
      unswipedCount,
    });
  }

  // 6. Record or Undo a swipe
  if (pathname === '/api/swipe/vote') {
    if (request.method === 'POST') {
      const body = await readJsonBody<{
        token?: string;
        movieId?: string;
        decision?: SwipeDecision;
        movie?: SwipeMovie;
      }>(request);

      const token = getToken(request, url, body.token);
      const profile = token ? await store.getProfileByToken(token) : null;
      if (!profile) return json({ error: 'Invalid profile token.' }, 401);

      const movieId = (body.movieId || '').trim();
      const decision = body.decision;
      if (!movieId || !decision || !['like', 'dislike', 'watched'].includes(decision)) {
        return json({ error: 'movieId and decision (like | dislike | watched) are required.' }, 400);
      }

      await store.recordSwipe(profile.id, movieId, decision, body.movie);

      // Check instant partner matches if decision is 'like'
      const instantMatches: Array<{ id: string; name: string; avatarColor: string }> = [];
      if (decision === 'like') {
        const partnerIds = await store.getPartnerIdsForProfile(profile.id);
        if (partnerIds.length > 0) {
          const [partnerSwipesMap, allProfiles] = await Promise.all([
            store.getSwipesForProfiles(partnerIds),
            store.listProfiles(false),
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
      const token = getToken(request, url);
      const profile = token ? await store.getProfileByToken(token) : null;
      if (!profile) return json({ error: 'Invalid profile token.' }, 401);

      const movieId = (url.searchParams.get('movieId') || '').trim();
      if (!movieId) return json({ error: 'movieId is required.' }, 400);

      await store.deleteSwipe(profile.id, movieId);
      return json({ ok: true });
    }
  }

  // 7. Matches, Solo Watchlist, My Likes & Taste Summary
  if (pathname === '/api/swipe/matches' && request.method === 'GET') {
    const token = getToken(request, url);
    const profile = token ? await store.getProfileByToken(token) : null;
    if (!profile) return json({ error: 'Invalid profile token.' }, 401);

    const zip = (url.searchParams.get('zip') || DEFAULT_ZIP).trim();
    const [catalog, userSwipes, partnerIds, allProfiles, snapshots] = await Promise.all([
      buildUnifiedCatalog({ zip, tmdbApiKey: env.tmdbApiKey, includeTheaters: true }),
      store.getSwipesForProfile(profile.id),
      store.getPartnerIdsForProfile(profile.id),
      store.listProfiles(false),
      store.getMovieSnapshots(),
    ]);

    const partnerSwipesMap = await store.getSwipesForProfiles(partnerIds);
    const profileById = new Map(allProfiles.map((p) => [p.id, p]));
    const partners = partnerIds
      .map((id) => profileById.get(id))
      .filter((p): p is SwipeProfile => Boolean(p))
      .map((p) => ({ id: p.id, name: p.name, avatarColor: p.avatarColor }));

    // Merge live catalog over cached snapshots so availability is always fresh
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

    // Build quick partner decision lookup: partnerId -> Map<movieId, decision>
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

      if (swipe.decision === 'watched') {
        watched.push(movie);
        continue;
      }
      if (swipe.decision !== 'like') continue;

      myLikes.push(movie);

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
        matches.push({ movie, matchedWith, likedAt: swipe.updatedAt });
      }
      if (dislikedBy.length > 0 || (partners.length > 0 && matchedWith.length === 0)) {
        solo.push({ movie, dislikedBy, unswipedBy, likedAt: swipe.updatedAt });
      }
    }

    // Sort matches: most partners agreed -> in theaters / subscription -> newest like
    matches.sort(
      (a, b) =>
        b.matchedWith.length - a.matchedWith.length ||
        Number(b.movie.availability.inTheaters) - Number(a.movie.availability.inTheaters) ||
        b.likedAt.localeCompare(a.likedAt)
    );

    // Sort solo: explicitly disliked by partners first, then in theaters / streaming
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

  // 8. Trailer & Rich Details Resolver (for Press-and-Hold Portrait Preview & Info Sheet)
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

  return json({ error: 'Not found' }, 404);
}
