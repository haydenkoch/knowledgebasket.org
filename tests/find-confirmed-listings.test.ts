import { describe, expect, it, vi } from 'vitest';

// findConfirmedListings takes its lookups as arguments. Stub the database module,
// which throws at import without DATABASE_URL, so these run without a database.
vi.mock('../src/lib/server/db', () => ({ db: {} }));

describe('findConfirmedListings', () => {
	const jobCandidate = (overrides: Record<string, unknown> = {}) =>
		({
			normalizedData: { coil: 'jobs', url: 'https://example.org/jobs/42' },
			sourceItemId: null,
			dedupe: { result: 'new', match: null, strategyUsed: null },
			...overrides
		}) as never;
	const lookup = (
		byUrl: string | null,
		byExternalId: string | null = null,
		byFingerprint: string | null = null
	) => ({
		byFingerprint: vi.fn(async () =>
			byFingerprint
				? ({ strategy: 'content_hash', publishedRecordId: byFingerprint } as never)
				: null
		),
		byUrl: vi.fn(async () =>
			byUrl ? ({ strategy: 'url_match', publishedRecordId: byUrl } as never) : null
		),
		byExternalId: vi.fn(async () =>
			byExternalId ? ({ strategy: 'external_id', publishedRecordId: byExternalId } as never) : null
		)
	});

	it('confirms the listing an exact match points at', async () => {
		const { findConfirmedListings } = await import('../src/lib/server/ingestion/pipeline');
		const result = await findConfirmedListings(
			'source-1',
			[
				jobCandidate({
					dedupe: {
						result: 'duplicate',
						match: { strategy: 'url_match', publishedRecordId: 'job-1' },
						strategyUsed: 'url_match'
					}
				})
			],
			lookup(null)
		);
		expect(result).toEqual({ jobs: ['job-1'], funding: [] });
	});

	it('checks the URL directly when dedupe settled on a composite match', async () => {
		const { findConfirmedListings } = await import('../src/lib/server/ingestion/pipeline');
		const result = await findConfirmedListings(
			'source-1',
			[
				jobCandidate({
					dedupe: {
						result: 'update',
						match: { strategy: 'composite_key', publishedRecordId: 'other-job' },
						strategyUsed: 'composite_key'
					}
				})
			],
			lookup('job-2')
		);
		expect(result.jobs).toEqual(['job-2']);
	});

	it('checks the fingerprint when an item has no id or URL', async () => {
		const { findConfirmedListings } = await import('../src/lib/server/ingestion/pipeline');
		const result = await findConfirmedListings(
			'source-1',
			[
				jobCandidate({
					normalizedData: { coil: 'funding', title: 'Same grant' },
					dedupe: {
						result: 'update',
						match: { strategy: 'composite_key', publishedRecordId: 'other-grant' },
						strategyUsed: 'composite_key'
					}
				})
			],
			lookup(null, null, 'grant-1')
		);
		expect(result).toEqual({ jobs: [], funding: ['grant-1'] });
	});

	it('does not confirm a listing from a composite or fuzzy match alone', async () => {
		const { findConfirmedListings } = await import('../src/lib/server/ingestion/pipeline');
		const result = await findConfirmedListings(
			'source-1',
			[
				jobCandidate({
					dedupe: {
						result: 'update',
						match: { strategy: 'title_fuzzy', publishedRecordId: 'other-job' },
						strategyUsed: 'title_fuzzy'
					}
				})
			],
			lookup(null)
		);
		expect(result.jobs).toEqual([]);
	});
});
