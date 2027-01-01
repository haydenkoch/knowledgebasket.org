import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { env } from '$env/dynamic/private';
import { buildRateLimitHeaders, consumeRateLimit } from '$lib/server/rate-limit';

const PHOTON_URL = 'https://photon.komoot.io/api/';
const CENSUS_URL = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress';
const MAPBOX_URL = 'https://api.mapbox.com/geocoding/v5/mapbox.places';
// The slowest service must not hold back the others' matches.
const LOOKUP_TIMEOUT_MS = 4_000;
const GEO_LOOKUP_RATE_LIMIT = {
	key: 'public:geocode',
	limit: 60,
	windowMs: 60_000
} as const;

type GeoFeature = {
	type: 'Feature';
	geometry: { type: 'Point'; coordinates: [number, number] };
	properties: Record<string, string | number | undefined>;
};

/** Mapbox Geocoding v5 feature (GeoJSON-like but with place_name, context) */
type MapboxFeature = {
	type: 'Feature';
	/** Starts with what was found, such as `address.123` or `place.456`. */
	id?: string;
	geometry: { type: 'Point'; coordinates: [number, number] };
	place_name?: string;
	text?: string;
	address?: string;
	context?: Array<{ id: string; text: string; short_code?: string }>;
};

function mapboxToFeature(f: MapboxFeature): GeoFeature | null {
	const coords = f.geometry?.coordinates;
	if (!coords || coords.length < 2) return null;
	const lng = Number(coords[0]);
	const lat = Number(coords[1]);
	if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
	const ctx = f.context ?? [];
	const place = ctx.find((c) => c.id.startsWith('place.'));
	const region = ctx.find((c) => c.id.startsWith('region.'));
	const country = ctx.find((c) => c.id.startsWith('country.'));
	const kind = f.id?.split('.')[0];
	const city = place?.text ?? (kind === 'place' ? f.text : undefined);
	const state = region?.text ?? (kind === 'region' ? f.text : undefined);
	const street = f.address
		? [f.address, f.text].filter(Boolean).join(' ')
		: kind === 'address'
			? f.text
			: undefined;
	// A named place, such as a park. The form joins the parts, so the name must not repeat them.
	const name = street || f.text === city || f.text === state ? undefined : f.text;
	return {
		type: 'Feature',
		geometry: { type: 'Point', coordinates: [lng, lat] },
		properties: {
			name,
			street: street || undefined,
			city: city || undefined,
			state: state || undefined,
			country: country?.text ?? undefined,
			osm_id: f.place_name ?? `mapbox-${lng}-${lat}`,
			osm_type: 'M'
		}
	};
}

/** Census returns x = longitude, y = latitude */
type CensusMatch = {
	coordinates?: { x?: number; y?: number };
	matchedAddress?: string;
	addressComponents?: {
		city?: string;
		state?: string;
	};
};

function censusToFeature(m: CensusMatch, index: number): GeoFeature | null {
	const coords = m.coordinates;
	if (coords == null || coords.x == null || coords.y == null) return null;
	const lng = Number(coords.x);
	const lat = Number(coords.y);
	if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
	const c = m.addressComponents;
	// The components give the block's number range; only the matched text has the house number.
	const street = m.matchedAddress?.split(',')[0]?.trim();
	const city = c?.city ?? '';
	const state = c?.state ?? '';
	return {
		type: 'Feature',
		geometry: { type: 'Point', coordinates: [lng, lat] },
		properties: {
			street: street || undefined,
			city: city || undefined,
			state: state || undefined,
			country: 'United States',
			osm_id: `census-${index}`,
			osm_type: 'C'
		}
	};
}

export const GET: RequestHandler = async ({ url, request, locals, getClientAddress }) => {
	const q = url.searchParams.get('q')?.trim();
	if (!q || q.length < 2) {
		return json({ type: 'FeatureCollection', features: [] });
	}

	const rateLimit = consumeRateLimit(
		{ request, url, locals, getClientAddress },
		GEO_LOOKUP_RATE_LIMIT,
		'/events/submit/geo'
	);
	if (!rateLimit.allowed) {
		return json(
			{
				error: 'Too many geocoding requests. Please wait a moment and try again.',
				type: 'FeatureCollection',
				features: []
			},
			{
				status: 429,
				headers: buildRateLimitHeaders(rateLimit)
			}
		);
	}

	const limit = Math.min(Math.max(Math.trunc(Number(url.searchParams.get('limit'))) || 12, 1), 25);
	const token = env.MAPBOX_ACCESS_TOKEN ?? env.MAPBOX_TOKEN;
	const rateLimitHeaders = buildRateLimitHeaders(rateLimit);

	const signal = AbortSignal.timeout(LOOKUP_TIMEOUT_MS);

	try {
		// Mapbox Geocoding (when token is set) – best address/place coverage
		const mapboxPromise = token
			? fetch(
					`${MAPBOX_URL}/${encodeURIComponent(q)}.json?access_token=${encodeURIComponent(token)}&limit=10&country=US`,
					{ headers: { Accept: 'application/json' }, signal }
				)
					.then(async (res) => {
						if (!res.ok) return [];
						const data = await res.json();
						const features = (data.features ?? []) as MapboxFeature[];
						return features.map(mapboxToFeature).filter((f): f is GeoFeature => f != null);
					})
					.catch(() => [])
			: Promise.resolve([]);

		// Photon (OSM) – good for place names and international
		const photonPromise = fetch(`${PHOTON_URL}?q=${encodeURIComponent(q)}&limit=${limit}`, {
			headers: { Accept: 'application/json' },
			signal
		})
			.then(async (res) => {
				if (!res.ok) return [];
				const data = await res.json();
				return (data.features ?? []) as GeoFeature[];
			})
			// One service being down must not discard the others' matches.
			.catch(() => []);

		// US Census – good for US street addresses (no key required)
		const censusPromise = fetch(
			`${CENSUS_URL}?address=${encodeURIComponent(q)}&benchmark=Public_AR_Current&format=json`,
			{
				headers: {
					Accept: 'application/json',
					'User-Agent': 'KnowledgeBasket-Geocoder/1.0 (events form)'
				},
				signal
			}
		)
			.then(async (res) => {
				if (!res.ok) return [];
				const data = await res.json();
				const matches = (data.result?.addressMatches ?? []) as CensusMatch[];
				return matches
					.map((m, i) => censusToFeature(m, i))
					.filter((f): f is GeoFeature => f != null);
			})
			.catch(() => []);

		const [mapboxFeatures, photonFeatures, censusFeatures] = await Promise.all([
			mapboxPromise,
			photonPromise,
			censusPromise
		]);

		// Merge: Mapbox first (if any), then Census, then Photon; dedupe by coordinates
		const byKey = new Map<string, GeoFeature>();
		for (const f of mapboxFeatures) {
			const key = `${f.geometry.coordinates[0].toFixed(5)}-${f.geometry.coordinates[1].toFixed(5)}`;
			if (!byKey.has(key)) byKey.set(key, f);
		}
		for (const f of censusFeatures) {
			const key = `${f.geometry.coordinates[0].toFixed(5)}-${f.geometry.coordinates[1].toFixed(5)}`;
			if (!byKey.has(key)) byKey.set(key, f);
		}
		for (const f of photonFeatures) {
			const key = `${f.geometry.coordinates[0].toFixed(5)}-${f.geometry.coordinates[1].toFixed(5)}`;
			if (!byKey.has(key)) byKey.set(key, f);
		}
		const features = [...byKey.values()].slice(0, limit);

		return json({ type: 'FeatureCollection', features }, { headers: rateLimitHeaders });
	} catch {
		return json({ type: 'FeatureCollection', features: [] }, { headers: rateLimitHeaders });
	}
};
