import { getEventBySlugOrIcalId, getRelatedEvents, getRedirectToSlug } from '$lib/server/events';
import { listingCard } from '$lib/server/listing-cards';
import { isBookmarked, toggleBookmark } from '$lib/server/personalization';
import { env } from '$env/dynamic/private';
import { canViewItemDetail } from '$lib/server/public-item';
import { error, fail, redirect } from '@sveltejs/kit';

export async function load({ params, url, locals }) {
	const event = await getEventBySlugOrIcalId(params.slug);
	if (!event) {
		const toSlug = await getRedirectToSlug(params.slug);
		if (toSlug) redirect(301, `/events/${toSlug}`);
		throw error(404, 'Event not found');
	}
	if (!canViewItemDetail(event, locals.user)) throw error(404, 'Event not found');
	const isIcalEvent = event.id.startsWith('ical-');
	const [relatedEvents, saved] = await Promise.all([
		isIcalEvent
			? []
			: getRelatedEvents(event.id, event.organizationId ?? null, event.venueId ?? null),
		isBookmarked(locals.user?.id, 'event', event.id)
	]);
	return {
		event,
		relatedEvents: relatedEvents.map((related) => listingCard('events', related)),
		origin: url.origin,
		isIcalEvent,
		isBookmarked: saved,
		mapboxToken: env.MAPBOX_ACCESS_TOKEN ?? env.MAPBOX_TOKEN ?? null
	};
}

export const actions = {
	toggleBookmark: async ({ locals, params }) => {
		if (!locals.user) return fail(401, { error: 'Sign in to save events.' });
		const event = await getEventBySlugOrIcalId(params.slug);
		if (!event || !canViewItemDetail(event, locals.user))
			return fail(404, { error: 'Event not found.' });
		await toggleBookmark(locals.user.id, 'event', event.id);
		return { success: true };
	}
};
