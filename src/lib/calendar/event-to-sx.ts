import type { EventItem } from '$lib/data/kb';
import type { EventsPageItem } from '$lib/server/listing-cards';
import { SITE_TIME_ZONE } from '$lib/utils/deadline';

export const CALENDAR_TZ = SITE_TIME_ZONE;

const ISO_DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const MDY_DATE_ONLY = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

function parseDateOnly(raw?: string): Temporal.PlainDate | null {
	const value = raw?.trim();
	if (!value) return null;
	const iso = value.match(ISO_DATE_ONLY);
	if (iso) {
		try {
			return Temporal.PlainDate.from({
				year: Number(iso[1]),
				month: Number(iso[2]),
				day: Number(iso[3])
			});
		} catch {
			return null;
		}
	}
	const mdy = value.match(MDY_DATE_ONLY);
	if (mdy) {
		try {
			return Temporal.PlainDate.from({
				year: Number(mdy[3]),
				month: Number(mdy[1]),
				day: Number(mdy[2])
			});
		} catch {
			return null;
		}
	}
	return null;
}

function isUtcMidnight(ms: number): boolean {
	return ms % 86_400_000 === 0;
}

function toPlainDate(raw: string | undefined, ms: number): Temporal.PlainDate {
	const direct = parseDateOnly(raw);
	if (direct) return direct;
	const instant = Temporal.Instant.fromEpochMilliseconds(ms);
	// Midnight UTC represents a calendar date, not the previous evening in California.
	return instant.toZonedDateTimeISO(isUtcMidnight(ms) ? 'UTC' : CALENDAR_TZ).toPlainDate();
}

export function isCalendarAllDay(
	event: Pick<EventItem, 'startDate' | 'endDate' | 'isAllDay'>
): boolean {
	if (event.isAllDay) return true;
	if (!event.startDate?.trim()) return false;
	if (parseDateOnly(event.startDate)) return true;
	const start = Date.parse(event.startDate);
	if (!Number.isFinite(start) || !isUtcMidnight(start)) return false;
	if (!event.endDate?.trim()) return true;
	if (parseDateOnly(event.endDate)) return true;
	const end = Date.parse(event.endDate);
	return !Number.isFinite(end) || isUtcMidnight(end);
}

export function eventToSx(event: EventsPageItem) {
	const startDateOnly = parseDateOnly(event.startDate);
	const startMs = startDateOnly ? null : Date.parse(event.startDate ?? '');
	if (!startDateOnly && (startMs == null || !Number.isFinite(startMs))) return null;

	const endDateOnly = parseDateOnly(event.endDate);
	const endMs = endDateOnly ? null : Date.parse(event.endDate ?? '');

	if (isCalendarAllDay(event)) {
		const start = startDateOnly ?? toPlainDate(event.startDate, startMs!);
		const candidateEnd = endDateOnly
			? endDateOnly
			: endMs != null && Number.isFinite(endMs)
				? toPlainDate(event.endDate, endMs)
				: start;
		const end = Temporal.PlainDate.compare(candidateEnd, start) > 0 ? candidateEnd : start;
		return {
			id: event.slug ?? event.id,
			title: event.title,
			start,
			end,
			description: event.description,
			location: event.location,
			cost: event.cost
		};
	}

	const start = Temporal.Instant.fromEpochMilliseconds(startMs!).toZonedDateTimeISO(CALENDAR_TZ);
	const finishMs = endMs != null && Number.isFinite(endMs) && endMs > startMs! ? endMs : startMs!;
	const end = Temporal.Instant.fromEpochMilliseconds(finishMs).toZonedDateTimeISO(CALENDAR_TZ);
	return {
		id: event.slug ?? event.id,
		title: event.title,
		start,
		end,
		description: event.description,
		location: event.location,
		cost: event.cost
	};
}

function toBoundaryDate(
	value: Temporal.PlainDate | Temporal.ZonedDateTime | string
): Temporal.PlainDate | null {
	if (typeof value !== 'string') {
		return value instanceof Temporal.PlainDate ? value : value.toPlainDate();
	}
	const trimmed = value.trim();
	const datePrefix = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
	if (datePrefix) {
		try {
			return Temporal.PlainDate.from(datePrefix[1]);
		} catch {
			return null;
		}
	}
	const ms = Date.parse(trimmed);
	if (!Number.isFinite(ms)) return null;
	return Temporal.Instant.fromEpochMilliseconds(ms).toZonedDateTimeISO(CALENDAR_TZ).toPlainDate();
}

export type CalendarDateRange = {
	start: Temporal.PlainDate | Temporal.ZonedDateTime | string;
	end: Temporal.PlainDate | Temporal.ZonedDateTime | string;
};

/** Filter events that overlap the visible calendar date range [start, end] inclusive. */
export function eventsInCalendarRange(
	events: EventsPageItem[],
	range: CalendarDateRange | null | undefined
): EventsPageItem[] {
	if (!range) return [];
	const rangeStart = toBoundaryDate(range.start);
	const rangeEnd = toBoundaryDate(range.end);
	if (!rangeStart || !rangeEnd) return [];

	return events.filter((event) => {
		const sx = eventToSx(event);
		if (!sx) return false;
		const eventStart = sx.start instanceof Temporal.PlainDate ? sx.start : sx.start.toPlainDate();
		const eventEnd = sx.end instanceof Temporal.PlainDate ? sx.end : sx.end.toPlainDate();
		return (
			Temporal.PlainDate.compare(eventStart, rangeEnd) <= 0 &&
			Temporal.PlainDate.compare(eventEnd, rangeStart) >= 0
		);
	});
}
