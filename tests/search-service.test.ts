import { beforeEach, describe, expect, it, vi } from 'vitest';
const sourcesMock = vi.hoisted(() => ({
	getSourcesForAdmin: vi.fn(async () => ({ items: [], total: 0 }))
}));

vi.mock('$lib/server/sources', () => sourcesMock);
vi.mock('$lib/server/search-postgres', () => ({
	searchContent: async () => ({ results: [], total: 0, counts: {} })
}));
describe('search scope access', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});
	it('does not let a URL choose the admin surface', async () => {
		const { parseSearchRequestFromUrl } = await import('$lib/server/search-service');
		const request = parseSearchRequestFromUrl(
			new URL('http://localhost/search?q=feed&surface=admin&scope=sources')
		);
		expect(request.surface).toBe('global');
	});

	it('drops NUL bytes from the query and filters, which PostgreSQL would reject', async () => {
		const { parseSearchRequestFromUrl } = await import('$lib/server/search-service');
		const request = parseSearchRequestFromUrl(
			new URL('http://localhost/search?q=bas%00ket%00&region=Cali%00fornia&region=%00&type=%00')
		);
		expect(request.q).toBe('basket');
		expect(request.filters.region).toEqual(['California']);
		expect(request.filters.type).toEqual([]);
		expect(JSON.stringify(request)).not.toContain('\\u0000');
	});

	it.each(['global', 'autocomplete', 'browse'] as const)(
		'serves public scopes instead of sources on the %s surface',
		async (surface) => {
			const { runUnifiedSearch } = await import('$lib/server/search-service');
			const response = await runUnifiedSearch({
				q: 'feed',
				surface,
				scope: 'sources',
				page: 1,
				limit: 5,
				sort: 'relevance',
				filters: {}
			});
			expect(sourcesMock.getSourcesForAdmin).not.toHaveBeenCalled();
			expect(response.request.scope).toBe('all');
			expect(response.groups.map((group) => group.key)).not.toContain('sources');
		}
	);

	it('still searches sources on the admin surface', async () => {
		const { runUnifiedSearch } = await import('$lib/server/search-service');
		await runUnifiedSearch({
			q: 'feed',
			surface: 'admin',
			scope: 'sources',
			page: 1,
			limit: 5,
			sort: 'relevance',
			filters: {}
		});
		expect(sourcesMock.getSourcesForAdmin).toHaveBeenCalled();
	});
});
