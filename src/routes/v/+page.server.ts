import { env } from '$env/dynamic/private';
import { pageNumber } from '$lib/server/paging';
import { getVenues, getVenueMapPoints, type GeoFilter } from '$lib/server/venues';

const PAGE_SIZE = 24;
const DEFAULT_RADIUS_MI = 50;
const MIN_RADIUS_MI = 1;
const MAX_RADIUS_MI = 500;

function parseGeo(url: URL): { geo: GeoFilter | undefined; place: string } {
	const latRaw = url.searchParams.get('lat');
	const lngRaw = url.searchParams.get('lng');
	const radiusRaw = url.searchParams.get('radius');
	const place = url.searchParams.get('place')?.trim() ?? '';

	if (!latRaw || !lngRaw) return { geo: undefined, place: '' };

	const lat = Number(latRaw);
	const lng = Number(lngRaw);
	if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { geo: undefined, place: '' };
	if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return { geo: undefined, place: '' };

	const radiusParsed = radiusRaw ? Number(radiusRaw) : NaN;
	const radiusMiles = Number.isFinite(radiusParsed)
		? Math.min(MAX_RADIUS_MI, Math.max(MIN_RADIUS_MI, radiusParsed))
		: DEFAULT_RADIUS_MI;

	return { geo: { lat, lng, radiusMiles }, place };
}

export async function load({ url }) {
	const search = url.searchParams.get('q')?.trim() ?? '';
	const page = pageNumber(url);
	const { geo, place } = parseGeo(url);

	const [{ venues, total }, mapPoints] = await Promise.all([
		getVenues({
			search: search || undefined,
			page,
			limit: PAGE_SIZE,
			geo
		}),
		getVenueMapPoints({ search: search || undefined, geo })
	]);

	const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
	const mapboxToken = env.MAPBOX_ACCESS_TOKEN ?? env.MAPBOX_TOKEN ?? null;

	return {
		venues,
		query: search,
		mapboxToken,
		geo: geo ?? null,
		place,
		mapPoints: mapPoints.map((p) => ({
			id: p.id,
			slug: p.slug,
			name: p.name,
			lat: p.lat,
			lng: p.lng,
			logoUrl: null,
			badge: p.venueType,
			verified: false,
			location: [p.city, p.state].filter(Boolean).join(', ') || p.address || null,
			description: p.description
		})),
		pagination: {
			page,
			pageSize: PAGE_SIZE,
			total,
			totalPages
		}
	};
}
