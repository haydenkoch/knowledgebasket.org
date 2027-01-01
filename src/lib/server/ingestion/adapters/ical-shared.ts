import ical from 'node-ical';
import { httpUrl } from '../shared';
import { decodeHtmlEntities, stripHtml } from '$lib/utils/format';

export interface ParsedIcalEvent {
	uid: string;
	summary: string;
	description: string | null;
	location: string | null;
	url: string | null;
	attachments: string[];
	start: Date;
	end: Date | null;
	/** DTSTART;VALUE=DATE. `start` and `end` are then local midnights and `end` is exclusive. */
	allDay: boolean;
	timezone: string | null;
	categories: string[];
	isRecurring: boolean;
	recurrenceRule: string | null;
}

type RawIcalEvent = {
	type?: string;
	start?: Date | string;
	end?: Date | string;
	summary?: string;
	description?: string;
	location?: string;
	uid?: string;
	url?: string;
	rrule?: { toString?: () => string } | null;
	timezone?: string;
	xtimezone?: string;
	categories?: string[] | string;
	attach?: string | string[] | Array<{ val?: string | null }>;
	datetype?: 'date' | 'date-time';
};

export function parseIcalEvents(rawContent: string): ParsedIcalEvent[] {
	// A web page or an error text parses as a calendar with no events.
	if (!/^BEGIN:VCALENDAR\r?\n(?:[\s\S]*\n)?END:VCALENDAR$/i.test(rawContent.trim()))
		throw new Error('This is not a calendar.');
	const parsed = ical.parseICS(rawContent) as Record<string, RawIcalEvent | undefined>;
	const events: ParsedIcalEvent[] = [];
	const seen = new Set<string>();

	for (const [key, value] of Object.entries(parsed)) {
		if (!value || value.type !== 'VEVENT' || !value.start) continue;

		const start = toDate(value.start);
		if (!start) continue;

		const end = toDate(value.end);
		const uid = (textOf(value.uid) || key).trim();
		const summary = textOf(value.summary);
		const description = textOf(value.description);
		// Some calendars put a site path here, which leads nowhere on its own.
		const url = httpUrl(textOf(value.url).trim());
		const descriptionUrl = url ? null : httpUrl(description.trim());
		const dedupeKey = `${uid}|${start.toISOString()}`;
		if (seen.has(dedupeKey)) continue;
		seen.add(dedupeKey);

		events.push({
			uid,
			// Some calendars encode titles as HTML (&#39;, &amp;).
			summary: (summary ? stripHtml(summary) : '') || 'Untitled event',
			description: description && !descriptionUrl ? stripHtml(description) : null,
			location: textOf(value.location).trim() || null,
			url: url ?? descriptionUrl,
			attachments: normalizeAttachments(value.attach),
			start,
			end,
			allDay: (value.start as { dateOnly?: boolean }).dateOnly === true,
			timezone: value.timezone ?? value.xtimezone ?? null,
			categories: normalizeCategories(value.categories),
			isRecurring: Boolean(value.rrule),
			recurrenceRule: typeof value.rrule?.toString === 'function' ? value.rrule.toString() : null
		});
	}

	events.sort((left, right) => left.start.getTime() - right.start.getTime());
	return events;
}

// node-ical returns `{ params, val }` for a property with parameters
// (SUMMARY;LANGUAGE=en-US:...) and an array for a repeated property.
function textOf(value: unknown): string {
	if (typeof value === 'string') return value;
	if (Array.isArray(value)) return textOf(value[0]);
	const val = (value as { val?: unknown } | null | undefined)?.val;
	return typeof val === 'string' ? val : '';
}

function toDate(value: Date | string | undefined): Date | null {
	if (!value) return null;
	if (value instanceof Date) return value;
	const parsed = new Date(value);
	return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function normalizeCategories(value: string[] | string | undefined): string[] {
	const categories = Array.isArray(value) ? value : (value?.split(',') ?? []);
	return categories.map((entry) => decodeHtmlEntities(entry).trim()).filter(Boolean);
}

function normalizeAttachments(value: RawIcalEvent['attach']): string[] {
	if (!value) return [];
	const list = Array.isArray(value) ? value : [value];
	return list
		.map((entry) => {
			if (typeof entry === 'string') return entry.trim();
			if (entry && typeof entry === 'object' && typeof entry.val === 'string')
				return entry.val.trim();
			return '';
		})
		.filter(Boolean);
}
