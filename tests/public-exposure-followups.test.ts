import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	updatedRow: null as Record<string, unknown> | null,
	selectResults: [] as unknown[][]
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

vi.mock('$lib/server/sanitize-rich-text', () => ({
	sanitizeRichTextHtml: (value: string | undefined) => value
}));

beforeEach(() => {
	mocks.updatedRow = null;
	mocks.selectResults = [];
	vi.clearAllMocks();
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
