import { SITE_TIME_ZONE } from '$lib/utils/deadline';

type EventDate = Date | string | null | undefined;

function normalizeIcalText(value: string): string {
	return value
		.replace(/\r\n/g, '\n')
		.replace(/\r/g, '\n')
		.replace(/\u00a0/g, ' ')
		.trim();
}

export function toIcalDate(date: Date): string {
	return date
		.toISOString()
		.replace(/[-:]/g, '')
		.replace(/\.\d{3}/, '');
}

function toValidDate(value: EventDate): Date | null {
	if (value == null || value === '') return null;
	const date = value instanceof Date ? value : new Date(value);
	return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The calendar day an all-day value names, as YYYY-MM-DD. A plain date is kept,
 * midnight UTC is a stored date, and any other instant belongs to its Pacific day,
 * matching the public event pages.
 */
export function toCalendarDate(value: EventDate): string | null {
	if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
		return Number.isNaN(Date.parse(value)) ? null : value;
	}
	const date = toValidDate(value);
	if (!date) return null;
	const iso = date.toISOString();
	return iso.endsWith('T00:00:00.000Z')
		? iso.slice(0, 10)
		: date.toLocaleDateString('sv-SE', { timeZone: SITE_TIME_ZONE });
}

/**
 * DTSTART and DTEND for one event, or null when it has no usable start.
 * All-day events are DATE values whose DTEND is the day after the last (inclusive)
 * day. A timed event without a later end ends at its start.
 */
export function icalEventDates(event: {
	startDate?: EventDate;
	endDate?: EventDate;
	isAllDay?: boolean | null;
}): string[] | null {
	if (event.isAllDay) {
		const first = toCalendarDate(event.startDate);
		if (!first) return null;
		const end = toCalendarDate(event.endDate);
		const last = end && end > first ? end : first;
		const after = new Date(`${last}T00:00:00Z`);
		after.setUTCDate(after.getUTCDate() + 1);
		const day = (value: string) => value.replace(/-/g, '');
		return [
			`DTSTART;VALUE=DATE:${day(first)}`,
			`DTEND;VALUE=DATE:${day(after.toISOString().slice(0, 10))}`
		];
	}
	const start = toValidDate(event.startDate);
	if (!start) return null;
	const end = toValidDate(event.endDate);
	return [`DTSTART:${toIcalDate(start)}`, `DTEND:${toIcalDate(end && end > start ? end : start)}`];
}

export function escapeIcalText(value: string): string {
	return normalizeIcalText(value)
		.replace(/\\/g, '\\\\')
		.replace(/\n/g, '\\n')
		.replace(/;/g, '\\;')
		.replace(/,/g, '\\,');
}

export function htmlToPlainText(value: string, maxLength?: number): string {
	const withBreaks = value.replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)\b[^>]*>/gi, '\n');
	const collapsed = withBreaks
		.replace(/<[^>]+>/g, ' ')
		.replace(/[ \t]+\n/g, '\n')
		.replace(/\n[ \t]+/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.replace(/[ \t]{2,}/g, ' ')
		.trim();

	if (maxLength == null || collapsed.length <= maxLength) {
		return collapsed;
	}

	return collapsed.slice(0, maxLength).trim();
}

export function htmlToIcalText(value: string, maxLength?: number): string {
	return escapeIcalText(htmlToPlainText(value, maxLength));
}
