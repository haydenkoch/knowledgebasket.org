import { beforeEach, describe, expect, it, vi } from 'vitest';

const { getEvents } = vi.hoisted(() => ({ getEvents: vi.fn() }));

const { getListBySlug, getPublicListEventIds } = vi.hoisted(() => ({
	getListBySlug: vi.fn(),
	getPublicListEventIds: vi.fn()
}));

vi.mock('../src/lib/server/events', () => ({ getEvents }));

vi.mock('../src/lib/server/event-lists', () => ({
	getListBySlug,
	getPublicListEventIds
}));

describe('events feed list filtering', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('uses public-safe curated ids when rendering a list-specific ICS feed', async () => {
		getListBySlug.mockResolvedValue({
			id: 'list-1',
			title: 'Featured',
			slug: 'featured'
		});
		getPublicListEventIds.mockResolvedValue(['second', 'gone', 'first']);
		// Events come back by date; the feed keeps the order staff gave the list.
		getEvents.mockResolvedValue(
			['first', 'second'].map((id, day) => ({
				id,
				title: 'Curated ' + id,
				status: 'published',
				startDate: `2026-04-1${day}T18:00:00.000Z`
			}))
		);

		const mod = await import('../src/routes/events/feed.ics/+server');
		const response = await mod.GET({
			url: new URL('https://example.com/events/feed.ics?list=featured')
		} as never);

		const body = await response.text();

		expect(getPublicListEventIds).toHaveBeenCalledWith('list-1');
		expect(getEvents).toHaveBeenCalledWith({ ids: ['second', 'gone', 'first'] });
		expect(body.match(/SUMMARY:.*/g)).toEqual(['SUMMARY:Curated second', 'SUMMARY:Curated first']);
	});

	it('gives an empty calendar for a list with no public events', async () => {
		getListBySlug.mockResolvedValue({ id: 'list-1', title: 'Featured', slug: 'featured' });
		getPublicListEventIds.mockResolvedValue([]);

		const mod = await import('../src/routes/events/feed.ics/+server');
		const response = await mod.GET({
			url: new URL('https://example.com/events/feed.ics?list=featured')
		} as never);

		expect(await response.text()).not.toContain('BEGIN:VEVENT');
		expect(getEvents).not.toHaveBeenCalled();
	});

	it('escapes reserved ICS characters in public feed output', async () => {
		getListBySlug.mockResolvedValue({
			id: 'list-1',
			title: 'Featured',
			slug: 'featured'
		});
		getPublicListEventIds.mockResolvedValue(['curated-event']);
		getEvents.mockResolvedValue([
			{
				id: 'curated-event',
				title: 'Curated; event, notes \\ draft',
				location: 'Bishop; CA, Plaza \\ Lot 4',
				status: 'published',
				startDate: '2026-04-11T18:00:00.000Z',
				endDate: '2026-04-11T20:00:00.000Z'
			}
		]);

		const mod = await import('../src/routes/events/feed.ics/+server');
		const response = await mod.GET({
			url: new URL('https://example.com/events/feed.ics?list=featured')
		} as never);
		const body = await response.text();

		expect(body).toContain('SUMMARY:Curated\\; event\\, notes \\\\ draft');
		expect(body).toContain('LOCATION:Bishop\\; CA\\, Plaza \\\\ Lot 4');
	});
});
