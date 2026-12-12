import type { EventItem } from '$lib/data/kb';
import { SITE_TIME_ZONE } from '$lib/utils/deadline';

export const CALENDAR_TZ = SITE_TIME_ZONE;

export function eventToSx(event: EventItem) {
	const start = Date.parse(event.startDate ?? '');
	if (!Number.isFinite(start)) return null;
	const finish = Date.parse(event.endDate ?? '');
	const end = finish > start ? finish : start;
	function when(ms: number) {
		const instant = Temporal.Instant.fromEpochMilliseconds(ms);
		if (!event.isAllDay) return instant.toZonedDateTimeISO(CALENDAR_TZ);
		// Midnight UTC represents a calendar date, not the previous evening in California.
		return instant.toZonedDateTimeISO(ms % 86_400_000 === 0 ? 'UTC' : CALENDAR_TZ).toPlainDate();
	}
	return {
		id: event.slug ?? event.id,
		title: event.title,
		start: when(start),
		end: when(end),
		description: event.description,
		location: event.location,
		cost: event.cost
	};
}
