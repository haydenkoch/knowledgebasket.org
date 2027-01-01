import type { RequestHandler } from './$types';
import { getEventsForAdmin, type AdminEventListItem } from '$lib/server/events';
import {
	escapeIcalText,
	icalBody,
	icalEventDates,
	toCalendarDate,
	toIcalDate
} from '$lib/server/ical';

const PAGE_SIZE = 500;
const SORTS = ['updated', 'start', 'title'] as const;

function escapeCsv(value: string): string {
	// Spreadsheets run cells that start with these as formulas, and event text comes from the
	// public. A leading apostrophe keeps them text; only a plain number is left alone.
	const s = /^[=+\-@\t\r]/.test(value) && !/^[+-]?\d+(\.\d+)?$/.test(value) ? `'${value}` : value;
	if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
	return s;
}

export const GET: RequestHandler = async ({ url, locals }) => {
	if (!locals.user || (locals.user.role !== 'admin' && locals.user.role !== 'moderator')) {
		return new Response('Forbidden', { status: 403 });
	}
	const format = url.searchParams.get('format') || 'csv';
	const status = url.searchParams.get('status') ?? 'all';
	const search = url.searchParams.get('search') ?? '';
	const sortParam = url.searchParams.get('sort');
	const sort = SORTS.find((value) => value === sortParam) ?? 'updated';
	const order = url.searchParams.get('order') === 'asc' ? 'asc' : 'desc';

	// Read every matching page in the list's order. A row moved by a concurrent edit is written once.
	const events: AdminEventListItem[] = [];
	const seen = new Set<string>();
	for (let page = 1; ; page++) {
		const { events: batch } = await getEventsForAdmin({
			status: status === 'all' ? undefined : status,
			search: search || undefined,
			page,
			limit: PAGE_SIZE,
			sort,
			order
		});
		for (const e of batch) {
			if (seen.has(e.id)) continue;
			seen.add(e.id);
			events.push(e);
		}
		if (batch.length < PAGE_SIZE) break;
	}

	if (format === 'csv') {
		const headers = [
			'id',
			'slug',
			'title',
			'status',
			'startDate',
			'endDate',
			'location',
			'address',
			'region',
			'type',
			'audience',
			'cost',
			'eventUrl',
			'contactEmail'
		] as const;
		// All-day events export their calendar dates; the end date stays inclusive.
		const value = (e: AdminEventListItem, h: (typeof headers)[number]) =>
			e.isAllDay && (h === 'startDate' || h === 'endDate') ? toCalendarDate(e[h]) : e[h];
		const rows = events.map((e) =>
			headers.map((h) => escapeCsv(String(value(e, h) ?? ''))).join(',')
		);
		const body = [headers.join(','), ...rows].join('\n');
		return new Response(body, {
			headers: {
				'Content-Type': 'text/csv; charset=utf-8',
				'Content-Disposition': 'attachment; filename="events.csv"'
			}
		});
	}

	if (format === 'ical') {
		const lines: string[] = [
			'BEGIN:VCALENDAR',
			'VERSION:2.0',
			'PRODID:-//KB Admin//Events Export//EN',
			'CALSCALE:GREGORIAN'
		];
		for (const e of events) {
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
		return new Response(icalBody(lines), {
			headers: {
				'Content-Type': 'text/calendar; charset=utf-8',
				'Content-Disposition': 'attachment; filename="events.ics"'
			}
		});
	}

	return new Response('Invalid format', { status: 400 });
};
