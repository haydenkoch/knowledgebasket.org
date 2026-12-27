import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const ingestSource = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/server/ingestion/pipeline', () => ({ ingestSource }));

describe.runIf(Boolean(process.env.DATABASE_URL))('source scheduler (database)', () => {
	type Scheduler = typeof import('../src/lib/server/ingestion/scheduler');
	type Schema = typeof import('../src/lib/server/db/schema');
	let scheduler: Scheduler;
	let schema: Schema;
	let withAdvisoryLock: (typeof import('../src/lib/server/db/advisory-lock'))['withAdvisoryLock'];
	let AdvisoryLockLostError: (typeof import('../src/lib/server/db/advisory-lock'))['AdvisoryLockLostError'];
	let database: (typeof import('../src/lib/server/db'))['db'];
	let eq: (typeof import('drizzle-orm'))['eq'];
	let inArray: (typeof import('drizzle-orm'))['inArray'];
	let sql: (typeof import('drizzle-orm'))['sql'];

	const tag = `scheduler-test-${Date.now()}`;
	const sourceIds: string[] = [];

	beforeAll(async () => {
		scheduler = await import('../src/lib/server/ingestion/scheduler');
		schema = await import('../src/lib/server/db/schema');
		({ withAdvisoryLock, AdvisoryLockLostError } =
			await import('../src/lib/server/db/advisory-lock'));
		({ db: database } = await import('../src/lib/server/db'));
		({ eq, inArray, sql } = await import('drizzle-orm'));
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

	it('leaves out a source put on hold after the pass started', async () => {
		const due = {
			enabled: true,
			status: 'active',
			adapterType: 'ical_generic',
			ingestionMethod: 'ical_import'
		} as const;
		const first = await insertSource('first', { ...due, nextCheckAt: new Date('1980-01-01') });
		const held = await insertSource('held', { ...due, nextCheckAt: new Date('1980-01-02') });
		ingestSource.mockImplementation(async () => {
			await database
				.update(schema.sources)
				.set({ quarantined: true })
				.where(eq(schema.sources.id, held));
			return { success: true, candidatesCreated: 0, autoApprovedCount: 0, errors: [] };
		});
		const result = await scheduler.runDueSources({ trigger: 'cron', limit: 2 });
		expect(result.results.map((run) => run.sourceId)).toEqual([first]);
		expect(ingestSource).toHaveBeenCalledTimes(1);
		expect(result).toMatchObject({ totalSelected: 2, totalProcessed: 1, deferredForBudget: 0 });
	});

	it("closes only a source's rows older than the cutoff", async () => {
		const target = await insertSource('stale-target');
		const other = await insertSource('stale-other');
		const cutoff = new Date(Date.now() - scheduler.LOCKED_STALE_RUN_AGE_MS);
		const beforeCutoff = new Date(cutoff.getTime() - 60_000);

		const targetOld = await insertRun(target, beforeCutoff);
		const targetRecent = await insertRun(target, new Date());
		const otherOld = await insertRun(other, beforeCutoff);

		expect(await scheduler.closeStaleRuns(target, cutoff)).toBe(1);
		expect(await statusOf(targetOld)).toMatchObject({ run: 'failed', batch: 'failed' });
		expect((await statusOf(targetOld)).runErrors).toEqual([expect.stringContaining('abandoned')]);
		// Recent rows may belong to an old instance still running during a deploy.
		expect(await statusOf(targetRecent)).toMatchObject({ run: 'running', batch: 'running' });
		expect(await statusOf(otherOld)).toMatchObject({ run: 'running', batch: 'running' });
	});

	it('skips sources whose lock is held when sweeping globally', async () => {
		const busy = await insertSource('sweep-busy');
		const idle = await insertSource('sweep-idle');
		const old = new Date(Date.now() - scheduler.STALE_RUN_AGE_MS - 60_000);
		const busyRun = await insertRun(busy, old);
		const idleRun = await insertRun(idle, old);

		await withAdvisoryLock(scheduler.sourceLockKey(busy), () =>
			scheduler.sweepStaleRuns(new Date(Date.now() - scheduler.STALE_RUN_AGE_MS))
		);

		expect(await statusOf(busyRun)).toMatchObject({ run: 'running', batch: 'running' });
		expect(await statusOf(idleRun)).toMatchObject({ run: 'failed', batch: 'failed' });
	});

	it('a lock can be taken again as soon as a run finishes or fails', async () => {
		const key = `${tag}:again`;
		const run = (work: () => Promise<unknown>) =>
			withAdvisoryLock(key, async () => {
				// Other queries keep several pool connections busy, as a real run does.
				await Promise.all(Array.from({ length: 5 }, () => database.execute(sql`select 1`)));
				return work();
			});
		for (let round = 0; round < 3; round += 1) {
			expect(await run(async () => round)).toEqual({ acquired: true, value: round });
			await expect(run(() => Promise.reject(new Error('run failed')))).rejects.toThrow(
				'run failed'
			);
		}
	});

	it('reports a lost lock once its connection is gone', async () => {
		const key = `${tag}:lost`;
		const outcome = await withAdvisoryLock(key, async (lock) => {
			await lock.assertHeld();
			const [{ pid }] = await database.execute<{ pid: number }>(
				sql`select pid from pg_locks where locktype = 'advisory' and objid = hashtext(${key})::oid and granted`
			);
			await database.execute(sql`select pg_terminate_backend(${pid})`);
			return lock.assertHeld().then(
				() => 'still held',
				(error: unknown) => error
			);
		});
		expect(outcome.acquired).toBe(true);
		if (!outcome.acquired) return;
		expect(outcome.value).toBeInstanceOf(AdvisoryLockLostError);

		// The lock went with the connection, so it can be taken again.
		expect((await withAdvisoryLock(key, async () => 'retaken')).acquired).toBe(true);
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
