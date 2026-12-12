import { beforeEach, describe, expect, it, vi } from 'vitest';

// Covers three exposure gaps that predate the #26 fix: stale search entries for
// content that is no longer public, unlisted events in the public ICS feed, and
// an open redirect through the post-login redirect target.

const mocks = vi.hoisted(() => ({
	updatedRow: null as Record<string, unknown> | null,
	selectResults: [] as unknown[][],
	indexDocument: vi.fn(),
	removeDocument: vi.fn(),
	removeDocuments: vi.fn(),
	indexEvent: vi.fn(),
	reindexScope: vi.fn(),
	reindexAllEvents: vi.fn()
}));

// Every query chain resolves to the next queued select result, or to the
// updated row for update/insert/delete chains.
function chain(resolveWith: () => unknown): Record<string, unknown> {
	const node: Record<string, unknown> = {};
	for (const key of ['from', 'where', 'limit', 'orderBy', 'set', 'values', 'returning']) {
		node[key] = () => node;
	}
	node.then = (resolve: (value: unknown) => void, reject: (reason: unknown) => void) =>
		Promise.resolve().then(resolveWith).then(resolve, reject);
	return node;
}

vi.mock('$env/dynamic/public', () => ({
	env: { PUBLIC_ASSET_BASE_URL: 'https://assets.example.com/kb-uploads' }
}));

vi.mock('$lib/server/db', () => ({
	db: {
		select: () => chain(() => mocks.selectResults.shift() ?? []),
		update: () => chain(() => (mocks.updatedRow ? [mocks.updatedRow] : [])),
		insert: () => chain(() => (mocks.updatedRow ? [mocks.updatedRow] : [])),
		delete: () => chain(() => [])
	}
}));

vi.mock('$lib/server/meilisearch', () => ({
	indexDocument: mocks.indexDocument,
	removeDocument: mocks.removeDocument,
	removeDocuments: mocks.removeDocuments,
	indexEvent: mocks.indexEvent,
	reindexScope: mocks.reindexScope,
	reindexAllEvents: mocks.reindexAllEvents,
	getSearchReadiness: vi.fn()
}));

vi.mock('$lib/server/source-provenance', () => ({
	getSourceProvenanceByPublishedRecord: vi.fn()
}));

vi.mock('$lib/server/sanitize-rich-text', () => ({
	sanitizeRichTextHtml: (value: string | undefined) => value
}));

beforeEach(() => {
	mocks.updatedRow = null;
	mocks.selectResults = [];
	vi.clearAllMocks();
});

describe('search index drops content that is no longer public', () => {
	const coils = [
		{ scope: 'jobs', load: async () => (await import('../src/lib/server/jobs')).updateJob },
		{
			scope: 'funding',
			load: async () => (await import('../src/lib/server/funding')).updateFunding
		},
		{
			scope: 'redpages',
			load: async () => (await import('../src/lib/server/red-pages')).updateBusiness
		},
		{
			scope: 'toolbox',
			load: async () => (await import('../src/lib/server/toolbox')).updateResource
		}
	] as const;

	for (const { scope, load } of coils) {
		it(`removes a ${scope} item from search when it is made unlisted`, async () => {
			mocks.updatedRow = { id: `${scope}-1`, status: 'published', unlisted: true };
			const update = await load();

			await update(`${scope}-1`, { unlisted: true });

			expect(mocks.indexDocument).not.toHaveBeenCalled();
			expect(mocks.removeDocument).toHaveBeenCalledWith(scope, `${scope}-1`);
		});
	}

	it('removes an event from search when an admin saves it as unlisted', async () => {
		vi.doMock('$lib/server/events', () => ({
			getEventById: vi.fn(async () => ({ id: 'event-1', status: 'published', unlisted: true })),
			updateEvent: vi.fn(async () => ({})),
			getEventSubmissionInfo: vi.fn(),
			approveEvent: vi.fn(),
			rejectEvent: vi.fn(),
			cancelEvent: vi.fn(),
			deleteEvent: vi.fn(),
			getChildEvents: vi.fn(),
			cloneEvent: vi.fn()
		}));
		vi.doMock('$lib/server/organizations', () => ({ getAllOrganizations: vi.fn() }));
		vi.doMock('$lib/server/venues', () => ({ getAllVenues: vi.fn() }));
		vi.doMock('$lib/server/taxonomy', () => ({ getTags: vi.fn(), getOptions: vi.fn() }));
		vi.doMock('$lib/server/upload', () => ({ uploadImage: vi.fn() }));

		const { actions } = await import('../src/routes/admin/events/[id]/+page.server');
		const body = new FormData();
		body.set('title', 'Gathering');
		body.set('status', 'published');
		body.set('unlisted', 'on');

		await actions.update({
			params: { id: 'event-1' },
			request: new Request('http://localhost/admin/events/event-1', { method: 'POST', body }),
			locals: { user: { id: 'admin-1', role: 'admin' } }
		} as never);

		expect(mocks.indexEvent).not.toHaveBeenCalled();
		expect(mocks.removeDocument).toHaveBeenCalledWith('events', 'event-1');
		vi.doUnmock('$lib/server/events');
	});

	it('removes merged-away events from search', async () => {
		const { mergeEvents } = await import('../src/lib/server/events');
		const keeper = { id: 'keeper', title: 'Keeper', status: 'published', unlisted: false };
		mocks.selectResults = [[keeper], [{ id: 'dupe-1' }, { id: 'dupe-2' }], [keeper]];

		const result = await mergeEvents('keeper', ['dupe-1', 'dupe-2']);

		expect(result).toMatchObject({ event: { id: 'keeper' }, searchSynced: true });
		expect(mocks.removeDocuments).toHaveBeenCalledWith('events', ['dupe-1', 'dupe-2']);
		expect(mocks.indexEvent).toHaveBeenCalledWith(expect.objectContaining({ id: 'keeper' }), {
			strict: true
		});
	});

	it('reports a committed merge as successful when search sync fails', async () => {
		const keeper = { id: 'keeper', title: 'Keeper', status: 'published', unlisted: false };
		mocks.selectResults = [[keeper], [{ id: 'dupe-1' }, { id: 'dupe-2' }], [keeper]];
		mocks.removeDocuments.mockRejectedValueOnce(new Error('Meilisearch unavailable'));
		const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
		vi.doMock('$lib/server/events', async (importOriginal) => importOriginal());

		const { actions } = await import('../src/routes/admin/events/duplicates/+page.server');
		const body = new FormData();
		body.set('keeperId', 'keeper');
		body.append('mergeIds', 'dupe-1');
		body.append('mergeIds', 'dupe-2');

		const result = await actions.merge({
			request: new Request('http://localhost/admin/events/duplicates', { method: 'POST', body })
		} as never);

		expect(result).toMatchObject({ success: true, warning: expect.stringContaining('Reindex') });
		// A failed step does not stop the remaining sync steps.
		expect(mocks.removeDocuments).toHaveBeenCalledWith('events', ['dupe-1', 'dupe-2']);
		expect(mocks.indexEvent).toHaveBeenCalledWith(expect.objectContaining({ id: 'keeper' }), {
			strict: true
		});
		expect(consoleError).toHaveBeenCalledWith(
			'[events] Search sync failed after merging duplicates',
			expect.any(Error)
		);
		consoleError.mockRestore();
		vi.doUnmock('$lib/server/events');
	});

	it('leaves unlisted items out of a full reindex', async () => {
		const listed = { id: 'listed', title: 'Listed', status: 'published', unlisted: false };
		const unlisted = { id: 'unlisted', title: 'Unlisted', status: 'published', unlisted: true };
		vi.doMock('$lib/server/jobs', () => ({ getPublishedJobs: async () => [listed, unlisted] }));

		const { reindexPublishedContentCoil } = await import('../src/lib/server/search-ops');
		await reindexPublishedContentCoil('jobs');

		const [, docs] = mocks.reindexScope.mock.calls[0] as [string, Array<{ id: string }>];
		expect(docs.map((doc) => doc.id)).toEqual(['listed']);
		vi.doUnmock('$lib/server/jobs');
	});
});

describe('public events ICS feed', () => {
	it('does not include unlisted events', async () => {
		vi.doMock('$lib/server/events', () => ({
			getEvents: vi.fn(async () => [
				{
					id: 'listed',
					title: 'Listed event',
					status: 'published',
					startDate: '2026-04-10T18:00:00.000Z'
				},
				// Returned regardless of options, so the route itself must filter it.
				{
					id: 'unlisted',
					title: 'Unlisted event',
					status: 'published',
					unlisted: true,
					startDate: '2026-04-11T18:00:00.000Z'
				}
			])
		}));

		const { GET } = await import('../src/routes/events/feed.ics/+server');
		const response = await GET({ url: new URL('https://example.com/events/feed.ics') } as never);
		const body = await response.text();

		expect(body).toContain('SUMMARY:Listed event');
		expect(body).not.toContain('Unlisted event');
		vi.doUnmock('$lib/server/events');
	});
});

describe('post-login redirect target', () => {
	it('keeps same-origin paths', async () => {
		const { safeRedirectPath } = await import('../src/lib/server/social-auth');
		expect(safeRedirectPath('/events?region=north#top')).toBe('/events?region=north#top');
		expect(safeRedirectPath('/admin/events')).toBe('/admin/events');
		expect(safeRedirectPath(null)).toBe('/');
	});

	it.each([
		'//evil.example',
		'/\\evil.example',
		'/\\/evil.example',
		'/\t/evil.example',
		'/\n/evil.example',
		'/.//evil.example',
		'https://evil.example',
		'javascript:alert(1)',
		'evil.example'
	])('rejects %j', async (target) => {
		const { safeRedirectPath } = await import('../src/lib/server/social-auth');
		expect(safeRedirectPath(target)).toBe('/');
	});

	it('does not redirect off-site after Google sign-in completes', async () => {
		vi.doMock('$lib/server/google-profile', () => ({ backfillGoogleProfile: vi.fn() }));
		const { GET } = await import('../src/routes/auth/google/complete/+server');

		const result = await Promise.resolve()
			.then(() =>
				GET({
					locals: { user: { id: 'user-1' } },
					request: new Request('http://localhost/auth/google/complete'),
					url: new URL('http://localhost/auth/google/complete?next=/%5Cevil.example')
				} as never)
			)
			.catch((thrown: unknown) => thrown);

		expect(result).toMatchObject({ status: 303, location: '/' });
	});
});
