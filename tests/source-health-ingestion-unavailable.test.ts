import { beforeEach, expect, it, vi } from 'vitest';

// The ingestion Worker binding is missing (paused) or its RPC fails.
const platform = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock('$app/server', () => ({ getRequestEvent: () => ({ platform }) }));

beforeEach(() => {
	platform.env = {};
});

const event = (form: Record<string, string> = {}) => {
	const body = new FormData();
	for (const [key, value] of Object.entries(form)) body.set(key, value);
	return {
		request: new Request('http://kb.test/admin/sources/health', { method: 'POST', body }),
		url: new URL('http://kb.test/admin/sources/health'),
		locals: { user: { id: 'admin-1', role: 'admin' } }
	} as never;
};

it.runIf(Boolean(process.env.DATABASE_URL))(
	'source health loads with a notice and actions fail cleanly without the ingestion Worker',
	async () => {
		const { INGESTION_UNAVAILABLE } = await import('$lib/server/ingestion/client');
		const { load, actions } = await import('../src/routes/admin/sources/health/+page.server');

		for (const binding of [
			undefined,
			{
				validateSources: vi.fn().mockRejectedValue(new Error('Service binding error')),
				runDue: vi.fn().mockRejectedValue(new Error('Service binding error')),
				retrySource: vi.fn().mockRejectedValue(new Error('Service binding error'))
			}
		]) {
			platform.env = binding ? { INGESTION: binding } : {};
			const data = (await load(event())) as { ingestionUnavailable: string | null };
			expect(data.ingestionUnavailable).toBe(INGESTION_UNAVAILABLE);

			for (const result of [
				await actions.runDueNow(event()),
				await actions.retrySource(event({ sourceId: crypto.randomUUID() }))
			]) {
				expect(result).toMatchObject({ status: 503, data: { error: INGESTION_UNAVAILABLE } });
			}
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))(
	'source detail loads with a notice instead of failing without the ingestion Worker',
	async () => {
		const { INGESTION_UNAVAILABLE } = await import('$lib/server/ingestion/client');
		const { db } = await import('$lib/server/db');
		const { sources } = await import('$lib/server/db/schema');
		const { eq } = await import('drizzle-orm');
		const { loadSourceOpsDetail } = await import('$lib/server/admin-source-pages');

		const slug = `unavailable-${crypto.randomUUID()}`;
		const [source] = await db
			.insert(sources)
			.values({ name: 'Paused source', slug, sourceUrl: 'https://example.test/feed.ics' })
			.returning({ id: sources.id });
		try {
			for (const binding of [
				undefined,
				{ validateSources: vi.fn().mockRejectedValue(new Error('Service binding error')) }
			]) {
				platform.env = binding ? { INGESTION: binding } : {};
				const detail = await loadSourceOpsDetail(source.id);
				expect(detail).toMatchObject({
					validation: null,
					ingestionUnavailable: INGESTION_UNAVAILABLE
				});
			}
		} finally {
			await db.delete(sources).where(eq(sources.id, source.id));
		}
	}
);

it('Test source, Run import and Retry now say runs are paused instead of the raw error', async () => {
	const { INGESTION_UNAVAILABLE } = await import('$lib/server/ingestion/client');
	const { _createSourceRunActions } = await import('$lib/server/admin-source-pages');
	const { SourceBusyError } = await import('$lib/server/ingestion/busy');
	const raw = new Error('Worker "knowledgebasket-ingestion" not found');
	const deps = {
		previewSource: vi.fn().mockRejectedValue(raw),
		ingestSource: vi.fn().mockRejectedValue(raw),
		runSourceNow: vi.fn().mockRejectedValue(raw)
	};
	const actions = _createSourceRunActions(deps as never);
	const args = { params: { id: 'source-1' }, locals: { user: { id: 'admin-1' } } } as never;
	const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

	for (const result of [
		await actions.testSource(args),
		await actions.runImport(args),
		await actions.retrySource(args)
	]) {
		expect(result).toMatchObject({ status: 503, data: { error: INGESTION_UNAVAILABLE } });
	}
	expect(logged).toHaveBeenCalledTimes(3);

	// A source that is already running keeps its own message.
	deps.ingestSource.mockRejectedValue(new SourceBusyError());
	expect(await actions.runImport(args)).toMatchObject({ status: 409 });
	logged.mockRestore();
});
