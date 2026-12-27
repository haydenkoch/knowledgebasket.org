import 'temporal-polyfill/global';
import { expect, it } from 'vitest';
import { eventToSx } from '../src/lib/calendar/event-to-sx';
import { eventsPageItem, listingCard } from '../src/lib/server/listing-cards';

it('keeps what a card shows and leaves the rest of the record behind', () => {
	const job = {
		id: '1',
		coil: 'jobs' as const,
		slug: 'cook',
		title: 'Cook',
		openUntilFilled: false,
		compensationMin: 0,
		qualifications: 'Long text',
		applicationInstructions: 'Long text'
	};
	expect(listingCard('jobs', job)).toEqual({
		id: '1',
		coil: 'jobs',
		slug: 'cook',
		title: 'Cook',
		openUntilFilled: false,
		compensationMin: 0
	});
});

it("sends a resource's body only when it has no description to show", () => {
	const guide = { id: '1', coil: 'toolbox' as const, title: 'Guide', body: 'Body' };
	expect(listingCard('toolbox', guide).body).toBe('Body');
	expect(listingCard('toolbox', { ...guide, description: 'Short' })).not.toHaveProperty('body');
});

it('keeps what the events page filters, searches and sorts by', () => {
	const kept = {
		id: '1',
		coil: 'events' as const,
		title: 'Gathering',
		region: 'North',
		audience: 'Families',
		eventFormat: 'hybrid',
		hostOrg: 'Host',
		isAllDay: false,
		registrationDeadline: '2026-01-01'
	};
	expect(eventsPageItem({ ...kept, address: '1 Main St', waitlistUrl: 'https://a.test' })).toEqual(
		kept
	);
});

it('still shows an all-day event as all-day on the calendar', () => {
	const event = eventsPageItem({
		id: '1',
		coil: 'events',
		title: 'Big Time',
		isAllDay: true,
		startDate: '2026-06-01T07:00:00.000Z'
	});
	expect(eventToSx(event)?.start).toBeInstanceOf(Temporal.PlainDate);
});
