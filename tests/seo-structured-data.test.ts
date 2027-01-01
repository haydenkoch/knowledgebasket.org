import { describe, expect, it } from 'vitest';
import {
	buildEventJsonLd,
	buildJobPostingJsonLd,
	toSiteDateTime
} from '../src/lib/seo/structured-data';

const url = 'https://kb.example.com/events/gathering';

describe('toSiteDateTime', () => {
	it('uses the Pacific offset, including daylight saving', () => {
		expect(toSiteDateTime('2026-12-23T18:30:00.000Z')).toBe('2026-12-23T10:30:00-08:00');
		expect(toSiteDateTime('2026-07-04T18:30:00.000Z')).toBe('2026-07-04T11:30:00-07:00');
		expect(toSiteDateTime('not a date')).toBeUndefined();
	});
});

describe('buildEventJsonLd', () => {
	it('writes timed events with offsets, price and sold-out availability', () => {
		const ld = buildEventJsonLd({
			event: {
				title: 'Beading Workshop',
				startDate: '2026-12-23T18:30:00.000Z',
				endDate: '2026-12-23T20:30:00.000Z',
				location: 'River Hall',
				address: '100 River Rd, Eureka, CA',
				registrationUrl: 'https://example.com/tickets',
				hostOrg: 'River Collective',
				soldOut: true
			},
			url,
			description: 'Learn beading.',
			price: { min: 15, isFree: false }
		});
		expect(ld).toMatchObject({
			'@type': 'Event',
			startDate: '2026-12-23T10:30:00-08:00',
			endDate: '2026-12-23T12:30:00-08:00',
			eventStatus: 'https://schema.org/EventScheduled',
			location: { '@type': 'Place', name: 'River Hall', address: '100 River Rd, Eureka, CA' },
			organizer: { '@type': 'Organization', name: 'River Collective' },
			offers: {
				'@type': 'Offer',
				url: 'https://example.com/tickets',
				price: 15,
				priceCurrency: 'USD',
				availability: 'https://schema.org/SoldOut'
			}
		});
	});

	it('uses date-only values for all-day events', () => {
		const ld = buildEventJsonLd({
			event: { title: 'Gathering', startDate: '2026-12-22', endDate: '2026-12-24', isAllDay: true },
			url
		});
		expect(ld.startDate).toBe('2026-12-22');
		expect(ld.endDate).toBe('2026-12-24');
	});

	it('names the directory organization when an event has no host name', () => {
		const build = (event: { hostOrg?: string; organizationName?: string }) =>
			buildEventJsonLd({
				event: { title: 'Gathering', organizationName: 'Karuk Tribe', ...event } as never,
				url: 'https://kb.example/events/gathering'
			}) as { organizer?: { name: string } };
		expect(build({}).organizer?.name).toBe('Karuk Tribe');
		expect(build({ hostOrg: 'River Collective' }).organizer?.name).toBe('River Collective');
	});

	it('marks online events as virtual and cancelled events as cancelled', () => {
		const ld = buildEventJsonLd({
			event: {
				title: 'Story Night',
				startDate: '2026-12-23T18:30:00.000Z',
				eventFormat: 'online',
				virtualEventUrl: 'https://example.com/stream',
				location: 'River Hall',
				cancelledAt: '2026-12-01T00:00:00.000Z'
			},
			url,
			price: { min: null, isFree: true }
		});
		expect(ld.location).toEqual({ '@type': 'VirtualLocation', url: 'https://example.com/stream' });
		expect(ld.eventAttendanceMode).toBe('https://schema.org/OnlineEventAttendanceMode');
		expect(ld.eventStatus).toBe('https://schema.org/EventCancelled');
		expect(ld.offers).toMatchObject({ price: 0, priceCurrency: 'USD' });
		expect(JSON.stringify(ld)).not.toContain('undefined');
	});
});

describe('buildJobPostingJsonLd', () => {
	const base = {
		title: 'Grant Writer',
		employerName: 'River Tribe',
		publishedAt: '2026-11-01T00:00:00.000Z',
		applicationDeadline: '2027-01-10T00:00:00.000Z'
	};

	it('marks remote jobs as telecommute and maps form job types', () => {
		const ld = buildJobPostingJsonLd({
			job: { ...base, jobType: 'full-time', workArrangement: 'remote', location: 'Remote' },
			url,
			description: 'Write grants.'
		});
		expect(ld.jobLocationType).toBe('TELECOMMUTE');
		expect(ld.jobLocation).toBeUndefined();
		expect(ld.employmentType).toBe('FULL_TIME');
		expect(ld.baseSalary).toBeUndefined();
	});

	it('writes a postal address and base salary when known', () => {
		const ld = buildJobPostingJsonLd({
			job: {
				...base,
				jobType: 'contract',
				workArrangement: 'on_site',
				location: 'Eureka, CA',
				city: 'Eureka',
				state: 'CA',
				compensationType: 'hourly',
				compensationMin: 30,
				compensationMax: 40
			},
			url,
			description: 'Write grants.'
		});
		expect(ld).toMatchObject({
			employmentType: 'CONTRACTOR',
			jobLocation: {
				'@type': 'Place',
				address: { '@type': 'PostalAddress', addressLocality: 'Eureka', addressRegion: 'CA' }
			},
			baseSalary: {
				'@type': 'MonetaryAmount',
				currency: 'USD',
				value: { '@type': 'QuantitativeValue', minValue: 30, maxValue: 40, unitText: 'HOUR' }
			}
		});
	});
});
