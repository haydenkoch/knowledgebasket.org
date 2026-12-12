import 'temporal-polyfill/global';
import { expect, it } from 'vitest';
import { eventToSx } from '../src/lib/calendar/event-to-sx';

const event = { id: '1', slug: 'walk', title: 'Plant walk', coil: 'events' } as const;

it('keeps actual event times, even across a Pacific clock change', () => {
	const result = eventToSx({
		...event,
		startDate: '2026-03-08T09:30:00Z',
		endDate: '2026-03-08T10:15:00Z'
	});
	expect(result?.id).toBe('walk');
	expect(result?.start.toString()).toBe('2026-03-08T01:30:00-08:00[America/Los_Angeles]');
	expect(result?.end.toString()).toBe('2026-03-08T03:15:00-07:00[America/Los_Angeles]');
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
