import { getEvents } from '$lib/server/events';
import { getListBySlug, getPublicListEventIds } from '$lib/server/event-lists';
import { eventsPageItem } from '$lib/server/listing-cards';
import { withPublicDataFallback } from '$lib/server/public-load';
import { isIndexableBrowseRequest } from '$lib/server/seo';
import type { PageServerLoad } from './$types';

function browseRanges(params: URLSearchParams) {
	// The slider reaches a year back and the default ends a year ahead. The viewer
	// can be one calendar month either side of UTC at the turn of the month.
	const now = new Date();
	const year = now.getUTCFullYear();
	const month = now.getUTCMonth();
	const start = Date.UTC(year, month - 13, 1);
	const end = Date.UTC(year, month + 14, 1);
	const ranges = [{ start, end }];

	// A shared range may be years away. Keep the slider usable without
	// loading the intervening years.
	const from = Date.parse(params.get('from') ?? '');
	const to = Date.parse(params.get('to') ?? '');
	if (from < start || to > end) {
		ranges.push({
			start: Number.isFinite(from) ? from : start,
			end: Number.isFinite(to) ? to : end
		});
	}
	// All-day values can be stored at UTC midnight or on their Pacific date.
	// Keep boundary days for the browser's exact local-time comparison.
	const margin = 2 * 86_400_000;
	return ranges.map(({ start, end }) => ({
		start: new Date(start - margin),
		end: new Date(end + margin)
	}));
}

export const load: PageServerLoad = async ({ url }) => {
	const [listings, featured] = await Promise.all([
		withPublicDataFallback(
			'events collection',
			() =>
				getEvents({
					futureOnly: url.searchParams.get('future') === '1',
					ranges: browseRanges(url.searchParams)
				}),
			[]
		),
		withPublicDataFallback(
			'featured events',
			async () => {
				const list = await getListBySlug('featured');
				return list ? getPublicListEventIds(list.id) : [];
			},
			[]
		)
	]);
	const places = new Map(featured.data.map((id, place) => [id, place]));
	// Editorial picks participate in the same search, date range and pagination as every event.
	const events = listings.data.map((event) => {
		const featuredOrder = places.get(event.id);
		const item = eventsPageItem(event);
		return featuredOrder === undefined ? item : { ...item, featured: true, featuredOrder };
	});

	return {
		events,
		dataUnavailable: listings.unavailable,
		seoIndexable: isIndexableBrowseRequest(url),
		origin: url.origin
	};
};
