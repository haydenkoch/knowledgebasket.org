import { expect, it } from 'vitest';
import { publicationIssue, PublicationError, approveSelection } from '$lib/server/publication';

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
		data: { count: 2, skipped: 1, error: '2 published, 1 skipped. Expired.' }
	});
});
