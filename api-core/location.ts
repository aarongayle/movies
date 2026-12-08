import { TTLCache, fetchWithTimeout } from './cache.js';
import type { LocationInfo } from './types.js';

export const DEFAULT_ZIP = '73071';

const zipCache = new TTLCache<LocationInfo>(24 * 60 * 60 * 1000);
const ipCache = new TTLCache<LocationInfo>(30 * 60 * 1000);

const DEFAULT_LOCATION: LocationInfo = {
  zip: DEFAULT_ZIP,
  city: 'Norman',
  state: 'Oklahoma',
  stateCode: 'OK',
  lat: 35.233,
  lng: -97.4067,
  source: 'default',
};

export interface CfGeoHint {
  country?: string;
  postalCode?: string;
  city?: string;
  region?: string;
  regionCode?: string;
  latitude?: string;
  longitude?: string;
}

export function isValidUsZip(zip: string): boolean {
  return /^\d{5}$/.test(zip.trim());
}

export async function lookupZip(rawZip: string, source: 'zip' | 'ip' | 'default' = 'zip'): Promise<LocationInfo> {
  const zip = rawZip.trim();
  if (!isValidUsZip(zip)) {
    throw new Error(`Invalid US ZIP code: "${rawZip}". Please enter a 5-digit ZIP code.`);
  }

  const cached = zipCache.get(zip);
  if (cached) {
    return { ...cached, source };
  }

  try {
    const res = await fetchWithTimeout(
      `https://api.zippopotam.us/us/${zip}`,
      { headers: { Accept: 'application/json' } },
      6000
    );

    if (res.status === 404) {
      throw new Error(`ZIP code ${zip} was not found.`);
    }
    if (!res.ok) {
      throw new Error(`ZIP lookup failed with status ${res.status}`);
    }

    const data = (await res.json()) as {
      places?: Array<{
        'place name'?: string;
        state?: string;
        'state abbreviation'?: string;
        latitude?: string;
        longitude?: string;
      }>;
    };

    const place = data.places?.[0];
    const info: LocationInfo = {
      zip,
      city: place?.['place name'] || `ZIP ${zip}`,
      state: place?.state || '',
      stateCode: place?.['state abbreviation'] || '',
      lat: place?.latitude ? Number(place.latitude) : null,
      lng: place?.longitude ? Number(place.longitude) : null,
      source,
    };

    zipCache.set(zip, info);
    return info;
  } catch (err) {
    if (zip === DEFAULT_ZIP) {
      return { ...DEFAULT_LOCATION, source };
    }
    if (err instanceof Error && err.message.includes('not found')) {
      throw err;
    }
    return {
      zip,
      city: `ZIP ${zip}`,
      state: '',
      stateCode: '',
      lat: null,
      lng: null,
      source,
    };
  }
}

export async function detectLocationByIp(clientIp?: string, cfGeo?: CfGeoHint): Promise<LocationInfo> {
  // On Cloudflare edge, request.cf provides native geo directly without any external call
  if (cfGeo && cfGeo.country === 'US' && cfGeo.postalCode && isValidUsZip(cfGeo.postalCode)) {
    return {
      zip: cfGeo.postalCode.trim(),
      city: cfGeo.city || `ZIP ${cfGeo.postalCode.trim()}`,
      state: cfGeo.region || '',
      stateCode: cfGeo.regionCode || '',
      lat: cfGeo.latitude ? Number(cfGeo.latitude) : null,
      lng: cfGeo.longitude ? Number(cfGeo.longitude) : null,
      source: 'ip',
    };
  }

  const normalizedIp =
    clientIp &&
    !clientIp.startsWith('127.') &&
    !clientIp.startsWith('10.') &&
    !clientIp.startsWith('192.168.') &&
    clientIp !== '::1' &&
    !clientIp.startsWith('::ffff:127.')
      ? clientIp.replace(/^::ffff:/, '')
      : 'self';

  return ipCache.getOrLoad(normalizedIp, async () => {
    const ipinfoUrl =
      normalizedIp === 'self'
        ? 'https://ipinfo.io/json'
        : `https://ipinfo.io/${encodeURIComponent(normalizedIp)}/json`;
    try {
      const res = await fetchWithTimeout(ipinfoUrl, { headers: { Accept: 'application/json' } }, 5000);
      if (res.ok) {
        const data = (await res.json()) as {
          postal?: string;
          country?: string;
        };
        if (data.country === 'US' && data.postal && isValidUsZip(data.postal)) {
          return await lookupZip(data.postal, 'ip');
        }
      }
    } catch {
      // Fall through to ipwho.is
    }

    try {
      const ipwhoUrl =
        normalizedIp === 'self'
          ? 'https://ipwho.is/'
          : `https://ipwho.is/${encodeURIComponent(normalizedIp)}`;
      const res = await fetchWithTimeout(ipwhoUrl, { headers: { Accept: 'application/json' } }, 5000);
      if (res.ok) {
        const data = (await res.json()) as {
          success?: boolean;
          country_code?: string;
          postal?: string;
        };
        if (data.success && data.country_code === 'US' && data.postal && isValidUsZip(data.postal)) {
          return await lookupZip(data.postal, 'ip');
        }
      }
    } catch {
      // Fall through to default ZIP
    }

    return { ...DEFAULT_LOCATION, source: 'default' };
  });
}
