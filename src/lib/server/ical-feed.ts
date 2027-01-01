/**
 * Fetch and parse an iCal/ICS feed (e.g. News from Native California) and return
 * future events in KB EventItem shape. Used to merge external calendar events
 * into the events list.
 */
import { fetchSafeOutboundResource, readBodyWithLimit } from '$lib/server/url-safety';
import type { EventItem } from '$lib/data/kb';
import { parseIcalEvents } from '$lib/server/ingestion/adapters/ical-shared';
import { dateToSiteTimeInput } from '$lib/utils/deadline';

const ICS_FEED_URL = 'https://newsfromnativecalifornia.com/events/list/?ical=1';
const MAX_ICS_BYTES = 10 * 1024 * 1024;

const pad = (value: number) => String(value).padStart(2, '0');

/**
 * The event's date as createEvent reads one: YYYY-MM-DD for an all-day event, or
 * the day and clock (YYYY-MM-DDTHH:mm) in the site's zone for a timed one. node-ical
 * builds an all-day date at the process's local midnight, so that one is read with
 * the local getters.
 */
function eventDate(d: Date, allDay: boolean): string {
	return allDay
		? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
		: dateToSiteTimeInput(d);
}

/** Source label for imported events */
const SOURCE_LABEL = 'News from Native California';

/**
 * Fetch the ICS feed, parse it, and return EventItem[] for events that start
 * on or after today. A repeating event gives its first date only.
 */
export async function fetchEventsFromIcalFeed(
	url: string = ICS_FEED_URL,
	options?: { signal?: AbortSignal; from?: Date; to?: Date }
): Promise<EventItem[]> {
	const from = options?.from ?? new Date();
	const to = options?.to ?? new Date(Date.now() + 2 * 365 * 24 * 60 * 60 * 1000);

	const response = await fetchSafeOutboundResource(fetch, url, {
		signal: options?.signal,
		headers: {
			'User-Agent': 'KB-Events-Importer/1.0',
			Accept: 'text/calendar, text/plain;q=0.9,*/*;q=0.5'
		}
	});
	if (!response.ok) {
		throw new Error(`HTTP ${response.status} while fetching ICS feed`);
	}

	const rawContent = new TextDecoder().decode(await readBodyWithLimit(response, MAX_ICS_BYTES));
	return readIcalEvents(rawContent, {
		from,
		to,
		publisher: /(^|\.)newsfromnativecalifornia\.com$/.test(new URL(url).hostname)
	});
}

/** The upcoming events in a calendar's text, whether it came from an address or a file. */
export function readIcalEvents(
	rawContent: string,
	options: { from?: Date; to?: Date; publisher?: boolean } = {}
): EventItem[] {
	const from = options.from ?? new Date();
	const to = options.to ?? new Date(Date.now() + 2 * 365 * 24 * 60 * 60 * 1000);
	// Only this publisher's own calendar may carry its name.
	const label = options.publisher ? SOURCE_LABEL : undefined;
	const data = parseIcalEvents(rawContent);
	const items: EventItem[] = [];
	const seenIds = new Set<string>();

	for (const ev of data) {
		const start = ev.start;
		let end = ev.end ?? start;
		if (ev.allDay && end > start) {
			// An all-day DTEND names the day after the last day.
			end = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 1);
		}
		// An all-day event stays until its last day is over.
		const gone = ev.allDay
			? new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1) <= from
			: start < from;
		if (gone || start > to) continue;

		const startDate = eventDate(start, ev.allDay);
		const endDate = eventDate(end, ev.allDay);

		const uid = ev.uid.replace(/[^a-zA-Z0-9-_]/g, '_');
		const id = `ical-${uid}`;
		if (seenIds.has(id)) continue;
		seenIds.add(id);

		items.push({
			id,
			slug: id,
			title: ev.summary,
			coil: 'events',
			description: ev.description ?? '',
			location: ev.location ?? undefined,
			region: label,
			startDate,
			endDate: endDate > startDate ? endDate : undefined,
			eventUrl: ev.url ?? (label && 'https://newsfromnativecalifornia.com/events/'),
			hostOrg: label
		});
	}

	// parseIcalEvents gives them in order of their start.
	return items;
}
