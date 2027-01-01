import 'temporal-polyfill/global';
import { expect, it } from 'vitest';
import {
	eventToSx,
	eventsInCalendarRange,
	isCalendarAllDay
} from '../src/lib/calendar/event-to-sx';

const event = { id: '1', slug: 'walk', title: 'Plant walk', coil: 'events' } as const;

it('keeps actual event times, even across a Pacific clock change', () => {
	const spring = eventToSx({
		...event,
		startDate: '2026-03-08T09:30:00Z',
		endDate: '2026-03-08T10:15:00Z'
	});
	expect(spring?.id).toBe('walk');
	expect(spring?.start.toString()).toBe('2026-03-08T01:30:00-08:00[America/Los_Angeles]');
	expect(spring?.end.toString()).toBe('2026-03-08T03:15:00-07:00[America/Los_Angeles]');

	// Fall-back DST transition (Nov 1, 2026) keeps exact Pacific offsets
	const fall = eventToSx({
		...event,
		startDate: '2026-11-01T08:30:00Z',
		endDate: '2026-11-01T10:30:00Z'
	});
	expect(fall?.start.toString()).toBe('2026-11-01T01:30:00-07:00[America/Los_Angeles]');
	expect(fall?.end.toString()).toBe('2026-11-01T02:30:00-08:00[America/Los_Angeles]');
});

it('shows events with no start time as all day instead of inventing a clock time', () => {
	const isoDateOnly = eventToSx({ ...event, startDate: '2026-07-15', endDate: '2026-07-17' });
	expect(isoDateOnly?.start.toString()).toBe('2026-07-15');
	expect(isoDateOnly?.end.toString()).toBe('2026-07-17');

	const mdyDateOnly = eventToSx({ ...event, startDate: '07/15/2026' });
	expect(mdyDateOnly?.start.toString()).toBe('2026-07-15');
	expect(mdyDateOnly?.end.toString()).toBe('2026-07-15');

	const midnightUtcUnflagged = eventToSx({
		...event,
		startDate: '2026-07-15T00:00:00.000Z',
		endDate: '2026-07-16T00:00:00.000Z'
	});
	expect(isCalendarAllDay({ startDate: '2026-07-15T00:00:00.000Z' })).toBe(true);
	expect(midnightUtcUnflagged?.start.toString()).toBe('2026-07-15');
	expect(midnightUtcUnflagged?.end.toString()).toBe('2026-07-16');

	// An event with an explicit Pacific time keeps its time even when viewed from another time zone
	const evening = eventToSx({
		...event,
		startDate: '2026-12-22T01:30:00.000Z',
		endDate: '2026-12-22T05:00:00.000Z'
	});
	expect(isCalendarAllDay({ startDate: '2026-12-22T01:30:00.000Z' })).toBe(false);
	expect(evening?.start.toString()).toBe('2026-12-21T17:30:00-08:00[America/Los_Angeles]');
	expect(evening?.end.toString()).toBe('2026-12-21T21:00:00-08:00[America/Los_Angeles]');
});

it('filters In View sidebar events strictly to the visible calendar range', () => {
	const items = [
		{ ...event, id: 'dec', slug: 'dec', title: 'Winter Feast', startDate: '2026-12-22T01:30:00Z' },
		{
			...event,
			id: 'span',
			slug: 'span',
			title: 'New Year Gathering',
			startDate: '2026-12-30',
			endDate: '2027-01-03'
		},
		{ ...event, id: 'jan', slug: 'jan', title: 'January Clinic', startDate: '2027-01-08T17:00:00Z' }
	];

	const decVisible = eventsInCalendarRange(items, { start: '2026-12-01', end: '2026-12-31' });
	expect(decVisible.map((item) => item.id)).toEqual(['dec', 'span']);

	const janVisible = eventsInCalendarRange(items, { start: '2027-01-01', end: '2027-01-31' });
	expect(janVisible.map((item) => item.id)).toEqual(['span', 'jan']);

	const weekVisible = eventsInCalendarRange(items, { start: '2026-12-20', end: '2026-12-26' });
	expect(weekVisible.map((item) => item.id)).toEqual(['dec']);
});

it('keeps all-day dates and drops events without a usable date', () => {
	const result = eventToSx({
		...event,
		startDate: '2026-06-03T00:00:00Z',
		endDate: '2026-06-05T00:00:00Z',
		isAllDay: true
	});
	expect(result?.start.toString()).toBe('2026-06-03');
	expect(result?.end.toString()).toBe('2026-06-05');
	expect(eventToSx({ ...event, startDate: 'not a date' })).toBeNull();
});

it.runIf(Boolean(process.env.DATABASE_URL))(
	'shows an all-day event through its last Pacific date',
	async () => {
		const { db } = await import('../src/lib/server/db');
		const { events } = await import('../src/lib/server/db/schema');
		const { getEvents } = await import('../src/lib/server/events');
		const { inArray } = await import('drizzle-orm');
		const { parseEventStart } = await import('../src/lib/utils/format');
		const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Los_Angeles' });
		const lastDay = new Date(today);
		const yesterday = new Date(lastDay.getTime() - 86_400_000);
		const rows = await db
			.insert(events)
			.values(
				[yesterday, lastDay].map((endDate) => ({
					title: 'All-day gathering',
					slug: crypto.randomUUID(),
					startDate: yesterday,
					endDate,
					isAllDay: true
				}))
			)
			.returning({ id: events.id });
		const ids = rows.map(({ id }) => id);
		try {
			const items = await getEvents({ futureOnly: true, ids });
			expect(items.map((item) => item.id)).toEqual([ids[1]]);
			const end = items[0].endDate;
			expect(new Date(parseEventStart(end)!).toLocaleDateString('sv-SE')).toBe(today);
			expect(eventToSx(items[0])?.end.toString()).toBe(today);
		} finally {
			await db.delete(events).where(inArray(events.id, ids));
		}
	}
);
