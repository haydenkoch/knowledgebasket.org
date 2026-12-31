import { expect, it } from 'vitest';
import {
	fact,
	importEntry,
	importReasons,
	importReview,
	reviewHtml
} from '../src/lib/server/review-entries';
import { jobPay, money } from '../src/lib/utils/format';

const item = (change: Record<string, unknown> = {}) =>
	({
		id: 'import-1',
		coil: 'events',
		status: 'pending_review',
		priority: 'normal',
		dedupeResult: 'new',
		sourceName: 'Tribal calendar',
		importedAt: new Date('2026-12-01T10:00:00Z'),
		qualityFlags: [],
		extractedFacts: {},
		normalizedData: {
			title: 'Water <b>law</b> webinar',
			description: '<p>' + 'A session about water law. '.repeat(5) + '</p>',
			location_name: 'Tribal hall',
			start_date: '2029-04-02T17:00:00Z'
		},
		...change
	}) as unknown as Parameters<typeof importEntry>[0];

it('never loads a picture from unreviewed text', () => {
	const picture = '<img src="https://tracker.example/a.gif">';
	const html = reviewHtml(`<p>Hello</p>${picture}<p>there</p>`);
	expect(html).toContain('Hello');
	expect(html).not.toMatch(/<img|tracker/);
	const entry = importEntry(item({ normalizedData: { title: 'A', description: picture } }));
	expect(entry.html ?? '').not.toContain('tracker');
});

it('gives an import a plain title and no note when nothing is wrong', () => {
	expect(importEntry(item())).toMatchObject({
		title: 'Water law webinar',
		type: 'Event',
		note: undefined,
		issue: undefined,
		reasons: []
	});
	expect(importEntry(item({ normalizedData: {} })).title).toBe('Untitled import');
});

it('says why an import needs a look, most important first and once each', () => {
	expect(
		importReasons(
			item({
				status: 'needs_info',
				dedupeResult: 'ambiguous',
				qualityFlags: [{ code: 'ai_detected_conflict' }, { code: 'some_new_code' }],
				extractedFacts: { conflicts: [{}] },
				normalizedData: { title: 'A' }
			})
		)
	).toEqual([
		'Waiting on info',
		'May already be listed',
		'Details disagree',
		'No place given',
		'No description'
	]);
});

it('says when the source of an import is on hold', () => {
	const held = importEntry(item({ sourceOnHold: true, dedupeResult: 'new' }));
	expect(held).toMatchObject({ note: 'Source on hold', reasons: ['Source on hold'] });
	expect(importEntry(item({ sourceOnHold: false })).reasons).toEqual([]);
});

it('words facts and amounts for people', () => {
	expect(fact('Link', 'https://www.example.org/')).toEqual({
		label: 'Link',
		value: 'example.org',
		href: 'https://www.example.org/'
	});
	expect(fact('Link', 'javascript:alert(1)')?.href).toBeUndefined();
	expect(fact('Cost', ' ')).toBeUndefined();
	expect(money(1000, 5000)).toBe('$1,000 to $5,000');
	// Sources send 0 for an amount they don't have.
	expect(money(0, 0)).toBeUndefined();
	expect(money(0, 5000)).toBe('Up to $5,000');
	expect(money()).toBeUndefined();
	expect(money(12, 34.5)).toBe('$12 to $34.50');
	expect(jobPay({ compensationMin: 30, compensationMax: 40, compensationType: 'Hourly' })).toBe(
		'$30 to $40 an hour'
	);
	expect(jobPay({ compensationMin: 500, compensationMax: 500, compensationType: 'Stipend' })).toBe(
		'$500 (Stipend)'
	);
	expect(jobPay({ compensationType: 'Salary' })).toBeNull();
});

it('shows the amounts of an import as money', () => {
	const facts = (coil: string, normalizedData: object) =>
		importEntry(item({ coil, normalizedData: { title: 'A', ...normalizedData } }))
			.facts.filter(({ label }) => /amount|pay/i.test(label))
			.map(({ label, value }) => `${label}: ${value}`);
	expect(facts('funding', { amount_min: 5000, amount_max: 15000 })).toEqual([
		'Amount: $5,000 to $15,000'
	]);
	expect(facts('funding', { amount_min: 15000, amount_max: 15000 })).toEqual(['Amount: $15,000']);
	expect(facts('funding', { amount_max: 15000 })).toEqual(['Amount: Up to $15,000']);
	expect(facts('funding', { amount_min: 0, amount_max: 0 })).toEqual([]);
	// The source's own words stay as they are, beside its numbers.
	expect(
		facts('funding', { amount_description: 'About 15000 each', amount_min: 0, amount_max: 15000 })
	).toEqual(['Amount: About 15000 each', 'Highest amount: $15,000']);
	expect(facts('jobs', { salary_min: 52000, salary_max: 68000 })).toEqual([
		'Pay: $52,000 to $68,000'
	]);
});

it('says before Publish is tried that an import cannot be published as it is', () => {
	const undated = item({ normalizedData: { title: 'A' }, bulkEligible: true });
	// It can still be rejected together with others.
	expect(importEntry(undated)).toMatchObject({
		issue: 'No start date',
		selectable: true
	});
	expect(importEntry(item({ bulkEligible: true })).selectable).toBe(true);
	// An update keeps what the listing already has, and a decided import needs nothing.
	expect(importEntry(item({ normalizedData: {}, matchedCanonicalId: 'x' })).issue).toBeUndefined();
	expect(importEntry(item({ normalizedData: {}, status: 'rejected' })).issue).toBeUndefined();

	const job = (change = {}) => importEntry(item({ coil: 'jobs', normalizedData: {}, ...change }));
	expect(job().issue).toBe('No application link');
	const link = [{ url: 'https://example.org/apply' }];
	expect(job({ urlRoles: { application: link } }).issue).toBeUndefined();
	expect(
		job({ normalizedData: { url: 'https://example.org', closing_date: '2020-01-01' } }).issue
	).toBe('The deadline has passed');
});

it('says when an imported event is already over', () => {
	const event = (dates: object) =>
		importEntry(item({ normalizedData: { title: 'A', ...dates } })).note;
	expect(event({ start_date: '2020-01-01' })).toBe('The date has passed');
	expect(event({ start_date: '2020-01-01', end_date: '2099-01-01' })).toBeUndefined();
	expect(event({ start_date: '2099-01-01' })).toBeUndefined();
});

it('does not promise a change to a listing that was never matched', () => {
	expect(importReasons(item({ dedupeResult: 'update' }))).toEqual(['May already be listed']);
	expect(importReasons(item({ dedupeResult: 'update', matchedCanonicalId: 'x' }))).toEqual([
		'Changes an existing listing'
	]);
});

it('gives the place of a job once', () => {
	const { facts } = importEntry(
		item({
			coil: 'jobs',
			normalizedData: {
				title: 'Clerk',
				location_city: 'Oroville',
				location_state: 'California',
				region: 'California'
			}
		})
	);
	expect(facts?.filter(({ value }) => /Oroville|California/.test(value))).toEqual([
		{ label: 'Location', value: 'Oroville, California' }
	]);
});

it('says where to look when a possible match was not found', () => {
	const review = (coil: string, dedupeResult: string) =>
		importReview({
			candidate: item({ coil, dedupeResult, urlRoles: {} }),
			suggestedMatches: [],
			suggestedOrganizations: [],
			suggestedVenues: []
		} as unknown as Parameters<typeof importReview>[0]);
	expect(review('events', 'ambiguous').searchHref).toBe(
		'/admin/events?search=Water%20law%20webinar'
	);
	expect(review('events', 'new').searchHref).toBeNull();
	expect(review('red_pages', 'ambiguous').searchHref).toMatch(/^\/admin\/red-pages\?/);
});

it('links an accepted import to its listing', () => {
	const review = (coil: string, status: string) =>
		importReview({
			candidate: item({ coil, status, matchedCanonicalId: 'match', urlRoles: {} }),
			canonical: { id: 'match', canonicalTitle: 'Water law webinar', publishedRecordId: 'listing' },
			suggestedMatches: [],
			suggestedOrganizations: [],
			suggestedVenues: []
		} as unknown as Parameters<typeof importReview>[0]).listingHref;
	expect(review('events', 'approved')).toBe('/admin/events/listing');
	expect(review('red_pages', 'auto_approved')).toBe('/admin/red-pages/listing');
	expect(review('events', 'pending_review')).toBeNull();
	expect(review('events', 'rejected')).toBeNull();
});

it('offers to publish an organization or venue only when it is not in the directory', () => {
	const listed = (reasons: string[]) => {
		const { organizationListed, venueListed } = importReview({
			candidate: item({ urlRoles: {} }),
			suggestedMatches: [],
			suggestedOrganizations: [{ organization: { id: 'o', name: 'Karuk Tribe' }, reasons }],
			suggestedVenues: [{ venue: { id: 'v', name: 'Community Center' }, reasons }]
		} as unknown as Parameters<typeof importReview>[0]);
		return [organizationListed, venueListed];
	};
	expect(listed(['Same name'])).toEqual([true, false]);
	expect(listed(['Very similar name', 'Same city'])).toEqual([false, false]);
	// Another town can have a venue with the same name.
	expect(listed(['Same venue name'])).toEqual([false, false]);
	expect(listed(['Same venue name', 'Same city'])).toEqual([false, true]);
});
