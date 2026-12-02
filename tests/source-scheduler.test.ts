import { afterAll, beforeAll, describe, expect, it } from 'vitest';

describe.runIf(Boolean(process.env.DATABASE_URL))('source scheduler (database)', () => {
	type Scheduler = typeof import('../src/lib/server/ingestion/scheduler');
	type Schema = typeof import('../src/lib/server/db/schema');
	let scheduler: Scheduler;
	let schema: Schema;
	let withAdvisoryLock: (typeof import('../src/lib/server/db/advisory-lock'))['withAdvisoryLock'];
	let database: (typeof import('../src/lib/server/db'))['db'];
	let eq: (typeof import('drizzle-orm'))['eq'];
	let inArray: (typeof import('drizzle-orm'))['inArray'];

	const tag = `scheduler-test-${Date.now()}`;
	const sourceIds: string[] = [];

	beforeAll(async () => {
		scheduler = await import('../src/lib/server/ingestion/scheduler');
		schema = await import('../src/lib/server/db/schema');
		({ withAdvisoryLock } = await import('../src/lib/server/db/advisory-lock'));
		({ db: database } = await import('../src/lib/server/db'));
		({ eq, inArray } = await import('drizzle-orm'));
	});

	afterAll(async () => {
		if (sourceIds.length)
			await database.delete(schema.sources).where(inArray(schema.sources.id, sourceIds));
	});

	async function insertSource(
		suffix: string,
		values: Partial<typeof schema.sources.$inferInsert> = {}
	) {
		const [row] = await database
			.insert(schema.sources)
			.values({
				name: `${tag} ${suffix}`,
				slug: `${tag}-${suffix}`,
				sourceUrl: `https://example.invalid/${tag}/${suffix}`,
				...values
			})
			.returning({ id: schema.sources.id });
		sourceIds.push(row!.id);
		return row!.id;
	}

	async function insertRun(sourceId: string, startedAt: Date) {
		const [run] = await database
			.insert(schema.sourceRuns)
			.values({ sourceId, trigger: 'scheduler', status: 'running', startedAt })
			.returning({ id: schema.sourceRuns.id });
		const [batch] = await database
			.insert(schema.importBatches)
			.values({ sourceId, sourceRunId: run!.id, status: 'running', startedAt })
			.returning({ id: schema.importBatches.id });
		return { runId: run!.id, batchId: batch!.id };
	}

	async function statusOf(ids: { runId: string; batchId: string }) {
		const [run] = await database
			.select({ status: schema.sourceRuns.status, errors: schema.sourceRuns.errors })
			.from(schema.sourceRuns)
			.where(eq(schema.sourceRuns.id, ids.runId));
		const [batch] = await database
			.select({ status: schema.importBatches.status })
			.from(schema.importBatches)
			.where(eq(schema.importBatches.id, ids.batchId));
		return { run: run!.status, runErrors: run!.errors, batch: batch!.status };
	}

	it('refuses a second holder and releases the lock afterwards, even on error', async () => {
		const key = `${tag}:lock`;
		const inner = await withAdvisoryLock(key, () => withAdvisoryLock(key, async () => 'nested'));
		// The nested call runs on a different connection, so it must be refused.
		expect(inner).toEqual({ acquired: true, value: { acquired: false } });

		await expect(
			withAdvisoryLock(key, async () => {
				throw new Error('boom');
			})
		).rejects.toThrow('boom');

		expect(await withAdvisoryLock(key, async () => 'again')).toEqual({
			acquired: true,
			value: 'again'
		});
	});

	it('reports a refused run instead of a failure when another pass holds the lock', async () => {
		const outcome = await withAdvisoryLock(scheduler.RUN_DUE_LOCK_KEY, () =>
			scheduler.runDueSources({ trigger: 'cron', budgetMs: 0 })
		);
		expect(outcome.acquired).toBe(true);
		if (!outcome.acquired) return;
		expect(outcome.value).toMatchObject({
			lockRefused: true,
			totalFailed: 0,
			totalProcessed: 0,
			results: []
		});
	});

	it('defers due sources once the time budget is spent', async () => {
		await insertSource('due', {
			enabled: true,
			status: 'active',
			adapterType: 'ical_generic',
			ingestionMethod: 'ical_import',
			nextCheckAt: new Date('1990-01-01T00:00:00Z')
		});
		const result = await scheduler.runDueSources({ trigger: 'cron', budgetMs: 0 });
		expect(result.lockRefused).toBeUndefined();
		expect(result.totalProcessed).toBe(0);
		expect(result.totalSelected).toBeGreaterThan(0);
		expect(result.deferredForBudget).toBe(result.totalSelected);
	});

	it('closes every running row for a locked source, and only old rows globally', async () => {
		const target = await insertSource('stale-target');
		const other = await insertSource('stale-other');
		const recent = new Date();
		const old = new Date(Date.now() - scheduler.STALE_RUN_AGE_MS - 60_000);

		const targetRecent = await insertRun(target, recent);
		const otherRecent = await insertRun(other, recent);
		const otherOld = await insertRun(other, old);

		expect(await scheduler.closeStaleRuns({ sourceId: target })).toBe(1);
		expect(await statusOf(targetRecent)).toMatchObject({ run: 'failed', batch: 'failed' });
		expect((await statusOf(targetRecent)).runErrors).toEqual([
			expect.stringContaining('abandoned')
		]);
		expect(await statusOf(otherRecent)).toMatchObject({ run: 'running', batch: 'running' });

		await scheduler.closeStaleRuns({
			olderThan: new Date(Date.now() - scheduler.STALE_RUN_AGE_MS)
		});
		expect(await statusOf(otherOld)).toMatchObject({ run: 'failed', batch: 'failed' });
		expect(await statusOf(otherRecent)).toMatchObject({ run: 'running', batch: 'running' });
	});

	it('refuses a manual import while a scheduled run holds the source', async () => {
		const sourceId = await insertSource('busy');
		const outcome = await withAdvisoryLock(scheduler.sourceLockKey(sourceId), () =>
			scheduler.ingestSourceExclusive(sourceId, { trigger: 'manual_import' }).then(
				() => 'ran',
				(error: unknown) => error
			)
		);
		expect(outcome.acquired).toBe(true);
		if (!outcome.acquired) return;
		expect(outcome.value).toBeInstanceOf(scheduler.SourceBusyError);
	});
});
