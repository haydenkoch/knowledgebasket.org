import { beforeEach, describe, expect, it, vi } from 'vitest';
import { icalEventDates, toCalendarDate } from '../src/lib/server/ical';

const mocks = vi.hoisted(() => ({
	getEvents: vi.fn(),
	getEventById: vi.fn(),
	getEventBySlugOrIcalId: vi.fn(),
	getEventsForAdmin: vi.fn(),
	getListBySlug: vi.fn(),
	getPublicListEventIds: vi.fn(),
	getPersonalCalendarFeedByToken: vi.fn(),
	getPersonalCalendarFeedEvents: vi.fn()
}));

vi.mock('../src/lib/server/events', () => ({
	getEvents: mocks.getEvents,
	getEventById: mocks.getEventById,
	getEventBySlugOrIcalId: mocks.getEventBySlugOrIcalId,
	getEventsForAdmin: mocks.getEventsForAdmin
}));
vi.mock('../src/lib/server/event-lists', () => ({
	getListBySlug: mocks.getListBySlug,
	getPublicListEventIds: mocks.getPublicListEventIds
}));
vi.mock('../src/lib/server/personalization', () => ({
	getPersonalCalendarFeedByToken: mocks.getPersonalCalendarFeedByToken,
	getPersonalCalendarFeedEvents: mocks.getPersonalCalendarFeedEvents
}));

const origin = 'https://example.com';
const staff = { user: { id: 'staff-1', role: 'admin' } };

function vevents(body: string) {
	return body.split('BEGIN:VEVENT').slice(1);
}

describe('calendar dates', () => {
	it('reads the calendar day from plain dates, UTC midnight and Pacific instants', () => {
		expect(toCalendarDate('2027-04-11')).toBe('2027-04-11');
		expect(toCalendarDate('2027-04-11T00:00:00.000Z')).toBe('2027-04-11');
		expect(toCalendarDate(new Date('2027-04-11T07:00:00.000Z'))).toBe('2027-04-11');
		expect(toCalendarDate('2027-04-12T06:30:00.000Z')).toBe('2027-04-11');
		expect(toCalendarDate(undefined)).toBeNull();
		expect(toCalendarDate('not a date')).toBeNull();
	});

	it('writes all-day events as DATE values with an exclusive end', () => {
		expect(icalEventDates({ startDate: '2027-04-11', isAllDay: true })).toEqual([
			'DTSTART;VALUE=DATE:20270411',
			'DTEND;VALUE=DATE:20270412'
		]);
		expect(
			icalEventDates({
				startDate: '2027-04-11T07:00:00.000Z',
				endDate: '2027-04-13T07:00:00.000Z',
				isAllDay: true
			})
		).toEqual(['DTSTART;VALUE=DATE:20270411', 'DTEND;VALUE=DATE:20270414']);
		// Same-day and earlier ends cover the start day only; month ends roll over.
		expect(
			icalEventDates({ startDate: '2027-04-30', endDate: '2027-04-29', isAllDay: true })
		).toEqual(['DTSTART;VALUE=DATE:20270430', 'DTEND;VALUE=DATE:20270501']);
	});

	it('keeps timed events at their instants and never ends before the start', () => {
		expect(
			icalEventDates({
				startDate: '2026-04-10T18:00:00.000Z',
				endDate: '2026-04-10T20:00:00.000Z'
			})
		).toEqual(['DTSTART:20260410T180000Z', 'DTEND:20260410T200000Z']);
		expect(icalEventDates({ startDate: new Date('2026-04-10T18:00:00.000Z') })).toEqual([
			'DTSTART:20260410T180000Z',
			'DTEND:20260410T180000Z'
		]);
		expect(
			icalEventDates({
				startDate: '2026-04-10T20:00:00.000Z',
				endDate: '2026-04-10T17:00:00.000Z'
			})
		).toEqual(['DTSTART:20260410T200000Z', 'DTEND:20260410T200000Z']);
		expect(icalEventDates({ startDate: null })).toBeNull();
		expect(icalEventDates({ startDate: 'not a date', isAllDay: true })).toBeNull();
	});
});

describe('all-day events in every calendar download', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('single event download', async () => {
		mocks.getEventBySlugOrIcalId.mockResolvedValue({
			id: 'e1',
			slug: 'gathering',
			title: 'Gathering',
			status: 'published',
			startDate: '2027-04-11',
			isAllDay: true
		});
		const mod = await import('../src/routes/events/[slug]/feed.ics/+server');
		const res = await mod.GET({
			params: { slug: 'gathering' },
			url: new URL(`${origin}/events/gathering/feed.ics`)
		} as never);
		const body = await res.text();
		expect(body).toContain('DTSTART;VALUE=DATE:20270411\r\nDTEND;VALUE=DATE:20270412\r\n');
		expect(body).not.toMatch(/DTSTART:\d/);
	});

	it('single event download still rejects an event without a start', async () => {
		mocks.getEventBySlugOrIcalId.mockResolvedValue({
			id: 'e1',
			slug: 'tba',
			title: 'TBA',
			status: 'published'
		});
		const mod = await import('../src/routes/events/[slug]/feed.ics/+server');
		await expect(
			mod.GET({ params: { slug: 'tba' }, url: new URL(`${origin}/events/tba/feed.ics`) } as never)
		).rejects.toMatchObject({ status: 400 });
	});

	it('public feed and curated list feed', async () => {
		mocks.getEvents.mockResolvedValue([
			{ id: 'a', title: 'All day', status: 'published', startDate: '2027-04-11', isAllDay: true },
			{
				id: 't',
				title: 'Timed',
				status: 'published',
				startDate: '2026-04-10T18:00:00.000Z',
				endDate: '2026-04-10T20:00:00.000Z'
			},
			{ id: 'n', title: 'No date', status: 'published' }
		]);
		const mod = await import('../src/routes/events/feed.ics/+server');
		const body = await (
			await mod.GET({ url: new URL(`${origin}/events/feed.ics`) } as never)
		).text();
		const [allDay, timed, ...rest] = vevents(body);
		expect(rest).toEqual([]);
		expect(allDay).toContain('DTSTART;VALUE=DATE:20270411\r\nDTEND;VALUE=DATE:20270412');
		expect(timed).toContain('DTSTART:20260410T180000Z\r\nDTEND:20260410T200000Z');

		// List events come from the staff-shaped item, which keeps the stored instant.
		mocks.getListBySlug.mockResolvedValue({ id: 'list-1' });
		mocks.getPublicListEventIds.mockResolvedValue(['l']);
		mocks.getEventById.mockResolvedValue({
			id: 'l',
			title: 'Weekend',
			status: 'published',
			startDate: '2027-04-11T07:00:00.000Z',
			endDate: '2027-04-12T07:00:00.000Z',
			isAllDay: true
		});
		const list = await (
			await mod.GET({ url: new URL(`${origin}/events/feed.ics?list=weekend`) } as never)
		).text();
		expect(list).toContain('DTSTART;VALUE=DATE:20270411\r\nDTEND;VALUE=DATE:20270413');
	});

	it('personal feed', async () => {
		mocks.getPersonalCalendarFeedByToken.mockResolvedValue({ userId: 'u1', token: 'abc' });
		mocks.getPersonalCalendarFeedEvents.mockResolvedValue([
			{
				id: 'p',
				slug: 'saved',
				title: 'Saved',
				startDate: new Date('2027-04-11T07:00:00.000Z'),
				endDate: null,
				isAllDay: true
			}
		]);
		const mod = await import('../src/routes/account/calendar/feed/[token]/+server');
		const body = await (
			await mod.GET({
				params: { token: 'abc' },
				url: new URL(`${origin}/account/calendar/feed/abc`)
			} as never)
		).text();
		expect(body).toContain('DTSTART;VALUE=DATE:20270411\r\nDTEND;VALUE=DATE:20270412');
	});

	it('staff iCal and CSV exports', async () => {
		const allDay = {
			id: 'x',
			slug: 'x',
			title: 'All day',
			status: 'draft',
			startDate: '2027-04-11T07:00:00.000Z',
			isAllDay: true
		};
		const timed = {
			id: 'y',
			slug: 'y',
			title: 'Timed',
			status: 'draft',
			startDate: '2026-04-10T18:00:00.000Z',
			endDate: '2026-04-10T20:00:00.000Z'
		};
		mocks.getEventsForAdmin.mockResolvedValue({ events: [allDay, timed], total: 2 });
		const mod = await import('../src/routes/admin/events/export/+server');

		const ical = await (
			await mod.GET({
				url: new URL(`${origin}/admin/events/export?format=ical`),
				locals: staff
			} as never)
		).text();
		expect(ical).toContain('DTSTART;VALUE=DATE:20270411\r\nDTEND;VALUE=DATE:20270412');
		expect(ical).toContain('DTSTART:20260410T180000Z\r\nDTEND:20260410T200000Z');

		const csv = (
			await (
				await mod.GET({
					url: new URL(`${origin}/admin/events/export?format=csv`),
					locals: staff
				} as never)
			).text()
		).split('\n');
		expect(csv[1]).toBe('x,x,All day,draft,2027-04-11,,,,,,,,,');
		expect(csv[2]).toBe(
			'y,y,Timed,draft,2026-04-10T18:00:00.000Z,2026-04-10T20:00:00.000Z,,,,,,,,'
		);
	});
});

describe('staff event export', () => {
	const rows = Array.from({ length: 2001 }, (_, i) => ({
		id: `event-${String(i).padStart(4, '0')}`,
		slug: `event-${i}`,
		title: `Draft ${i}`,
		status: 'draft'
	}));

	beforeEach(() => {
		vi.clearAllMocks();
		mocks.getEventsForAdmin.mockImplementation(
			async ({ page, limit, order }: { page: number; limit: number; order: string }) => {
				const sorted = order === 'asc' ? rows : [...rows].reverse();
				return { events: sorted.slice((page - 1) * limit, page * limit), total: rows.length };
			}
		);
	});

	async function exportCsv(query: string) {
		const mod = await import('../src/routes/admin/events/export/+server');
		const res = await mod.GET({
			url: new URL(`${origin}/admin/events/export?format=csv${query}`),
			locals: staff
		} as never);
		return (await res.text()).split('\n').slice(1);
	}

	it('exports every matching row, in the requested order', async () => {
		const asc = await exportCsv('&status=draft&search=x&sort=title&order=asc');
		const desc = await exportCsv('&status=draft&search=x&sort=title&order=desc');

		expect(asc).toHaveLength(2001);
		expect(new Set(asc).size).toBe(2001);
		expect(asc[0]).toMatch(/^event-0000,/);
		expect(desc[0]).toMatch(/^event-2000,/);
		expect(desc).toEqual([...asc].reverse());
		expect(mocks.getEventsForAdmin).toHaveBeenCalledWith({
			status: 'draft',
			search: 'x',
			page: 5,
			limit: 500,
			sort: 'title',
			order: 'asc'
		});
	});

	it('falls back to the list defaults for unknown sort values', async () => {
		await exportCsv('&sort=drop&order=sideways');
		expect(mocks.getEventsForAdmin).toHaveBeenCalledWith(
			expect.objectContaining({ status: undefined, sort: 'updated', order: 'desc' })
		);
	});

	it('writes a row once when an edit moves it across a page boundary', async () => {
		mocks.getEventsForAdmin
			.mockResolvedValueOnce({ events: rows.slice(0, 500), total: 501 })
			.mockResolvedValueOnce({ events: [rows[499], rows[500]], total: 501 });
		const lines = await exportCsv('');
		expect(lines).toHaveLength(501);
	});

	it('still refuses non-staff', async () => {
		const mod = await import('../src/routes/admin/events/export/+server');
		const res = await mod.GET({
			url: new URL(`${origin}/admin/events/export`),
			locals: { user: { id: 'u', role: 'user' } }
		} as never);
		expect(res.status).toBe(403);
		expect(mocks.getEventsForAdmin).not.toHaveBeenCalled();
	});
});
