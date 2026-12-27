import type { RequestHandler } from './$types';
import { getEvents } from '$lib/server/events';
import { escapeIcalText, icalBody, icalEventDates, toIcalDate } from '$lib/server/ical';

export const GET: RequestHandler = async ({ url }) => {
	const listSlug = url.searchParams.get('list') ?? null;
	let filtered: Awaited<ReturnType<typeof getEvents>> = [];

	if (listSlug) {
		const { getListBySlug, getPublicListEventIds } = await import('$lib/server/event-lists');
		const list = await getListBySlug(listSlug);
		// A deleted or renamed list is an empty calendar, never the whole public feed.
		if (list) {
			const ids = await getPublicListEventIds(list.id);
			const events = ids.length ? await getEvents({ ids }) : [];
			const byId = new Map(events.map((event) => [event.id, event]));
			filtered = ids.flatMap((id) => byId.get(id) ?? []);
		}
	} else {
		// Unlisted events are reachable by direct link only; a public feed would list them.
		filtered = (await getEvents({ includeIcal: false })).filter(
			(e) => e.status === 'published' && !e.unlisted
		);
	}

	const lines: string[] = [
		'BEGIN:VCALENDAR',
		'VERSION:2.0',
		'PRODID:-//Knowledge Basket//Events//EN',
		'CALSCALE:GREGORIAN'
	];
	for (const e of filtered) {
		const dates = icalEventDates(e);
		if (!dates) continue;
		lines.push('BEGIN:VEVENT');
		lines.push('UID:' + e.id + '@kb');
		lines.push('DTSTAMP:' + toIcalDate(new Date()));
		lines.push(...dates);
		lines.push('SUMMARY:' + escapeIcalText(e.title || ''));
		if (e.location) lines.push('LOCATION:' + escapeIcalText(e.location));
		if (e.eventUrl) lines.push('URL:' + e.eventUrl);
		lines.push('END:VEVENT');
	}
	lines.push('END:VCALENDAR');
	const body = icalBody(lines);

	return new Response(body, {
		headers: {
			'Content-Type': 'text/calendar; charset=utf-8',
			'Cache-Control': 'public, max-age=300'
		}
	});
};
