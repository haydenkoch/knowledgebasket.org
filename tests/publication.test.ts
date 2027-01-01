import { expect, it } from 'vitest';
import {
	listingIssue,
	publicationIssue,
	PublicationError,
	approveSelection
} from '$lib/server/publication';

it('requires an actionable listing before staff publish it', () => {
	const url = 'https://example.org/apply';
	expect(publicationIssue({ kind: 'events' })).toMatch(/start/i);
	expect(
		publicationIssue({ kind: 'events', startDate: '2029-04-02', endDate: '2029-04-01' })
	).toMatch(/end/i);
	expect(publicationIssue({ kind: 'events', startDate: '2029-04-02' })).toBeUndefined();
	expect(
		publicationIssue({ kind: 'jobs', applyUrl: url, applicationDeadline: '2000-01-01' })
	).toMatch(/passed/i);
	expect(publicationIssue({ kind: 'jobs', applicationInstructions: '<p></p>' })).toBeTruthy();
	expect(
		publicationIssue({ kind: 'jobs', applicationInstructions: 'Apply in person' })
	).toBeUndefined();
	expect(publicationIssue({ kind: 'funding', applyUrl: url, applicationStatus: 'closed' })).toMatch(
		/closed/i
	);
	expect(publicationIssue({ kind: 'funding', applyUrl: url, deadline: '2000-01-01' })).toMatch(
		/passed/i
	);
	expect(
		publicationIssue({
			kind: 'funding',
			applyUrl: url,
			deadline: '2000-01-01',
			applicationStatus: 'rolling'
		})
	).toBeUndefined();
	expect(publicationIssue({ kind: 'red-pages' })).toBeTruthy();
	expect(publicationIssue({ kind: 'red-pages', phone: '555-0100' })).toBeUndefined();
	expect(
		publicationIssue({ kind: 'toolbox', contentMode: 'link', externalUrl: 'not a link' })
	).toBeTruthy();
	expect(
		publicationIssue({ kind: 'toolbox', contentMode: 'hosted', body: 'Read this' })
	).toBeUndefined();
});

it('asks for the details a draft was saved without before it is published', () => {
	const url = 'https://example.org/apply';
	const job = { kind: 'jobs', applyUrl: url } as const;
	const funding = { kind: 'funding', applyUrl: url } as const;
	const business = { kind: 'red-pages', phone: '555-0100' } as const;
	const resource = { kind: 'toolbox', contentMode: 'link', externalUrl: url } as const;
	expect(listingIssue(job)).toBe('Add the employer.');
	expect(listingIssue(funding)).toBe('Add the funder.');
	expect(listingIssue({ ...business, tribalAffiliation: ' ' })).toMatch(/affiliation/);
	expect(listingIssue({ ...resource, resourceType: '' })).toBe('Choose a resource type.');
	expect(listingIssue({ ...job, employerName: 'Yurok Tribe' })).toBeUndefined();
	expect(listingIssue({ ...funding, funderName: 'First Nations' })).toBeUndefined();
	expect(listingIssue({ ...business, tribalAffiliation: 'Yurok' })).toBeUndefined();
	expect(listingIssue({ ...resource, resourceType: 'guide' })).toBeUndefined();
	expect(listingIssue({ kind: 'jobs', employerName: 'Yurok Tribe' })).toMatch(/application link/);
	// An import can lack them, because its source may never say.
	for (const item of [job, funding, business, resource])
		expect(publicationIssue(item)).toBeUndefined();
});

it('reports skipped items and finishes a mixed selection once per listing', async () => {
	const tried: string[] = [];
	const result = await approveSelection(['a', 'b', 'a', 'c'], 'reviewer', async (id) => {
		tried.push(id);
		if (id === 'b') throw new PublicationError('Expired.');
		return { id };
	});
	expect(tried).toEqual(['a', 'b', 'c']);
	expect(result).toMatchObject({
		status: 400,
		data: {
			count: 2,
			skipped: 1,
			skippedIds: ['b'],
			problem: 'Expired.',
			error: '2 published. 1 was not published: Expired.'
		}
	});
});

it('says apart what had changed and what is not ready', async () => {
	const answers: Record<string, () => object | null> = {
		ready: () => ({}),
		decided: () => null,
		undated: () => {
			throw new PublicationError('Add a date.');
		},
		unlinked: () => {
			throw new PublicationError('Add a link.');
		}
	};
	const publish = async (...ids: string[]) => {
		const result = await approveSelection(ids, 'reviewer', async (id) => answers[id]());
		return 'data' in result ? result.data.error : undefined;
	};
	expect(await publish('ready')).toBeUndefined();
	expect(await publish('decided')).toBe('1 had already changed, so it was left as it is.');
	expect(await publish('ready', 'decided', 'undated', 'unlinked')).toBe(
		'1 published. 1 had already changed, so it was left as it is. 2 were not published. Open each one to see what is missing.'
	);
});

it('publishes only what is still in review when the page showed it as in review', async () => {
	const stored: Record<string, string> = {
		waiting: 'pending',
		refused: 'rejected',
		draft: 'draft'
	};
	const result = await approveSelection(
		Object.keys(stored),
		'reviewer',
		async (id, _reviewer, pendingOnly) => (pendingOnly && stored[id] !== 'pending' ? null : { id }),
		['waiting', 'refused']
	);
	expect(result).toMatchObject({ data: { count: 2, skippedIds: ['refused'] } });
});
