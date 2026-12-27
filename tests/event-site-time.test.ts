import { afterEach, describe, expect, it } from 'vitest';
import {
	eventGoogleCalendarUrl,
	formatEventDateRange,
	formatEventDateShort,
	formatEventTimeRange
} from '$lib/utils/format';

const zone = process.env.TZ;
afterEach(() => {
	process.env.TZ = zone;
});

// The Workers server runs in UTC and visitors browse from anywhere.
describe.each(['UTC', 'America/New_York', 'America/Los_Angeles', 'Pacific/Auckland'])(
	'event times for a viewer in %s',
	(viewer) => {
		const dates = (event: { startDate: string; endDate?: string }) =>
			new URL(eventGoogleCalendarUrl(event)!).searchParams.get('dates');

		it('shows the Pacific hour and day, in winter and in summer', () => {
			process.env.TZ = viewer;
			// 7 PM to 9 PM Pacific on 19 December: already the 20th in UTC.
			const winter = ['2026-12-20T03:00:00.000Z', '2026-12-20T05:00:00.000Z'] as const;
			expect(formatEventTimeRange(...winter)).toBe('7:00 PM – 9:00 PM');
			expect(formatEventDateRange(...winter)).toBe('Saturday, December 19, 2026');
			expect(formatEventDateShort(...winter)).toBe('Dec 19');
			// 10 AM Pacific daylight time.
			expect(formatEventTimeRange('2026-06-08T17:00:00.000Z')).toBe('10:00 AM');
			// The morning the clocks go forward: 1:30 AM PST, then 3:30 AM PDT an hour later.
			expect(formatEventTimeRange('2026-03-08T09:30:00.000Z')).toBe('1:30 AM');
			expect(formatEventTimeRange('2026-03-08T10:30:00.000Z')).toBe('3:30 AM');
		});

		it('keeps a day with no clock on its own date', () => {
			process.env.TZ = viewer;
			expect(formatEventDateRange('2026-12-20')).toBe('Sunday, December 20, 2026');
			expect(formatEventTimeRange('2026-12-20')).toBeNull();
			expect(formatEventDateShort('2026-12-20', '2026-12-22')).toBe('Dec 20 – 22');
			expect(formatEventDateShort('2031-12-20', '2031-12-22', true)).toBe('Dec 20 – 22, 2031');
			expect(formatEventDateShort('2031-12-31', '2032-01-02', true)).toBe(
				'Dec 31, 2031 – Jan 2, 2032'
			);
		});

		it('sends the real instant, or whole days, to Google Calendar', () => {
			process.env.TZ = viewer;
			expect(
				dates({ startDate: '2026-12-20T03:00:00.000Z', endDate: '2026-12-20T05:00:00.000Z' })
			).toBe('20261220T030000Z/20261220T050000Z');
			expect(dates({ startDate: '2026-12-20' })).toBe('20261220/20261221');
			expect(dates({ startDate: '2026-12-30', endDate: '2027-01-01' })).toBe('20261230/20270102');
		});
	}
);
