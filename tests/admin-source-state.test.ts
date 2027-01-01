import { inArray } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import {
	byUrgency,
	checksPaused,
	foundText,
	countList,
	importProblem,
	problemFix,
	problemStep,
	problemText,
	sourceChecks,
	sourceState
} from '../src/lib/admin/source-state';

const source = {
	name: 'Tribal news',
	status: 'active',
	healthStatus: 'healthy',
	enabled: true,
	quarantined: false,
	ingestionMethod: 'rss_import',
	adapterType: 'rss_generic' as string | null,
	quarantineReason: null,
	consecutiveFailureCount: 0
};
const label = (change: Partial<typeof source>) => sourceState({ ...source, ...change }).label;

describe('what staff are told about a source', () => {
	it('names one state, and only a source being checked can have a problem', () => {
		expect(label({})).toBe('Working');
		expect(label({ quarantined: true, healthStatus: 'broken' })).toBe('On hold');
		expect(label({ status: 'deprecated' })).toBe('Retired');
		expect(label({ status: 'deprecated', quarantined: true })).toBe('Retired');
		expect(label({ ingestionMethod: 'manual_only' })).toBe('Checked by hand');
		expect(label({ ingestionMethod: 'manual_only', status: 'discovered' })).toBe('Checked by hand');
		for (const off of [{ enabled: false }, { status: 'paused' }, { status: 'deprecated' }])
			expect(sourceState({ ...source, healthStatus: 'broken', ...off }).problem).toBe(false);
		expect(sourceState({ ...source, healthStatus: 'broken' }).problem).toBe(true);
	});

	it('is only not set up until its reader is chosen', () => {
		const found = { status: 'discovered', enabled: false, healthStatus: 'unknown' };
		expect(label({ ...found, adapterType: null })).toBe('Not set up');
		expect(label(found)).toBe('Off');
		expect(label({ ...found, enabled: true })).toBe('Off');
		expect(label({ ...found, status: 'configuring' })).toBe('Setting up');
	});

	it('says why it needs attention, and nothing when it does not', () => {
		expect(problemText(source)).toBeUndefined();
		const broken = { ...source, healthStatus: 'broken' };
		expect(problemText({ ...broken, consecutiveFailureCount: 1 }, 'timeout')).toBe(
			'The website took too long to answer'
		);
		expect(problemText({ ...broken, consecutiveFailureCount: 6 }, 'not_found')).toBe(
			'The page was not found. 6 checks in a row failed'
		);
		const held = { ...source, quarantined: true };
		expect(problemText({ ...held, quarantineReason: 'Wrong dates' })).toBe('Wrong dates');
		expect(problemText({ ...held, quarantineReason: 'Quarantined by operator' })).toBe(
			'Not checked until someone removes the hold'
		);
	});

	it('says what to do about a problem, and nothing when there is none', () => {
		expect(problemStep(source)).toBeUndefined();
		const broken = { ...source, healthStatus: 'broken', consecutiveFailureCount: 6 };
		expect(problemStep(broken, 'not_found')).toContain('change the address');
		expect(problemStep(broken, 'server_error')).toContain('Open the website');
		expect(problemStep({ ...broken, consecutiveFailureCount: 1 }, 'timeout')).toContain(
			'next check'
		);
		// A hold is what stops the checks, whatever failed before it.
		expect(problemStep({ ...broken, quarantined: true }, 'not_found')).toContain('remove the hold');
	});

	it('lists problems first and sources that are switched off last', () => {
		const rows = [
			{ ...source, name: 'Off', enabled: false },
			{ ...source, name: 'Fine' },
			{ ...source, name: 'Held', quarantined: true },
			{ ...source, name: 'Broken', healthStatus: 'broken' }
		].map((row) => ({ name: row.name, state: sourceState(row) }));
		expect(rows.sort(byUrgency).map(({ name }) => name)).toEqual(['Broken', 'Held', 'Fine', 'Off']);
	});

	it('counts what a check found in words', () => {
		const run = { itemsNew: 1, itemsUpdated: 0, candidatesCreated: 1, autoApprovedCount: 0 };
		expect(foundText(run, ['events'])).toBe('Found 1 new event');
		expect(foundText({ ...run, itemsUpdated: 2, candidatesCreated: 3 }, ['events', 'jobs'])).toBe(
			'Found 3 new or changed items'
		);
		expect(foundText({ ...run, candidatesCreated: 0 }, ['jobs'])).toBe('Nothing new');
	});

	it('leaves out counts of nothing', () => {
		expect(
			countList([
				[3, 'new'],
				[0, 'changed'],
				[1, 'already listed']
			])
		).toBe('3 new, 1 already listed');
		expect(countList([[0, 'new']])).toBe('');
	});

	it('does not show a raw error when a check could not run', () => {
		expect(importProblem('The ingestion service is unavailable')).toBe(checksPaused);
		expect(importProblem('Source is already being ingested by another runner.')).toContain(
			'already being checked'
		);
		const failed = sourceChecks([], [failure], ['jobs'])[0];
		expect(importProblem('ECONNRESET 10.0.0.1')).toBe('The check did not work. Try again later.');
		expect(importProblem('ECONNRESET 10.0.0.1', failed)).toContain('under the latest check');
	});
});

const failure = {
	id: 'log',
	attemptedAt: new Date('2026-12-01T10:00:00Z'),
	status: 'failure',
	httpStatusCode: 404,
	responseTimeMs: 90,
	itemsFound: null,
	itemsNew: null,
	errorCategory: 'not_found',
	errorMessage: 'HTTP 404'
};

it('shows a run and its page request as one check', () => {
	const at = new Date('2026-12-01T10:00:00Z');
	const run = {
		id: 'run',
		status: 'failed',
		trigger: 'admin_retry',
		startedAt: at,
		durationMs: 2000,
		itemsFetched: 0,
		itemsNew: 0,
		itemsUpdated: 0,
		itemsDuplicate: 0,
		itemsFailed: 0,
		candidatesCreated: 0,
		autoApprovedCount: 0,
		warnings: [],
		errors: []
	};
	const log = { ...failure, id: 'same check', attemptedAt: new Date(at.getTime() + 2000) };
	const later = {
		...log,
		id: 'later check',
		attemptedAt: new Date(at.getTime() + 86_400_000),
		status: 'success',
		itemsNew: 2
	};
	expect(sourceChecks([run], [later, log], ['jobs'])).toMatchObject([
		{ id: 'later check', tone: 'good', text: 'Found 2 new jobs', byStaff: false },
		{ id: 'run', tone: 'bad', text: 'The page was not found', byStaff: true }
	]);
});

it('counts events that were already over apart from new ones', () => {
	const run = {
		id: 'run',
		status: 'completed',
		trigger: 'scheduler',
		startedAt: new Date('2026-12-01T10:00:00Z'),
		durationMs: 2000,
		itemsFetched: 40,
		itemsNew: 40,
		itemsUpdated: 0,
		itemsDuplicate: 0,
		itemsFailed: 0,
		candidatesCreated: 28,
		autoApprovedCount: 0,
		warnings: [],
		errors: []
	};
	const read = (metrics: object) => sourceChecks([{ ...run, metrics }], [], ['events'])[0].read;
	expect(read({ endedEventsSkipped: 12 })).toMatch(/: 28 new, 12 already over\.$/);
	expect(read({ endedEventsSkipped: 12, closedListingsSkipped: 3, titlesSkipped: 5 })).toMatch(
		/: 20 new, 12 already over, 3 already closed, 5 left out by title\.$/
	);
	expect(read({})).toMatch(/: 40 new\.$/);
});

describe('source settings', () => {
	const post = (form: Record<string, string>) => {
		const body = new FormData();
		for (const [key, value] of Object.entries(form)) body.set(key, value);
		return {
			params: { id: 'source-1' },
			request: new Request('http://kb.test/admin/sources/source-1', { method: 'POST', body })
		} as never;
	};
	const actionsWith = async (updateSource: unknown, fetchCadence = 'weekly') => {
		const { _createSourceDetailActions } = await import('../src/lib/server/admin-source-pages');
		const getSourceById = async () => ({ source: { fetchCadence } });
		return _createSourceDetailActions({ updateSource, getSourceById } as never);
	};

	it('turning checks on clears every way they were turned off, but not a hold', async () => {
		const update = vi.fn();
		await (await actionsWith(update)).resumeSource(post({}));
		expect(update).toHaveBeenCalledWith('source-1', {
			status: 'active',
			enabled: true,
			deprecatedAt: null,
			pausedAt: null,
			pauseReason: null
		});
	});

	it('turning checks on gives a source that was only checked by staff a schedule', async () => {
		const update = vi.fn();
		await (await actionsWith(update, 'manual')).resumeSource(post({}));
		expect(update.mock.calls[0][1]).toMatchObject({ enabled: true, fetchCadence: 'daily' });
	});

	it('explains settings that could not be saved without the raw error', async () => {
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		const failWith = async (error: Error) =>
			(await actionsWith(vi.fn().mockRejectedValue(error))).updateSource(
				post({ name: 'Feed', sourceUrl: 'https://example.test/' })
			);
		const taken = new Error('Failed query: update "sources"', {
			cause: { constraint_name: 'sources_source_url_active_unique' }
		});
		expect(await failWith(taken)).toMatchObject({
			status: 400,
			data: { error: 'Another source already uses this web address' }
		});
		const feedTaken = new Error('Failed query: update "sources"', {
			cause: { constraint_name: 'sources_fetch_url_active_unique' }
		});
		expect(await failWith(feedTaken)).toMatchObject({
			status: 400,
			data: { error: 'Another source already uses this feed address' }
		});
		expect(await failWith(new Error('Failed query: update "sources"'))).toMatchObject({
			status: 400,
			data: { error: expect.not.stringContaining('Failed query') }
		});
		logged.mockRestore();
	});
});

it.runIf(Boolean(process.env.DATABASE_URL))(
	'the inbox counts the same sources as the page it opens',
	async () => {
		const { db } = await import('../src/lib/server/db');
		const { sources } = await import('../src/lib/server/db/schema');
		const { getAdminQueueSnapshot } = await import('../src/lib/server/admin-review');
		const { listSources } = await import('../src/lib/server/admin-source-pages');
		const counts = async () => [
			(await getAdminQueueSnapshot()).sourceIssues,
			(await listSources()).filter(({ state }) => state.problem).length
		];
		const [before] = await counts();
		const rows = [
			{ healthStatus: 'broken' as const },
			{ healthStatus: 'degraded' as const },
			{ quarantined: true },
			{ healthStatus: 'broken' as const, enabled: false },
			{ healthStatus: 'healthy' as const }
		].map((row) => {
			const id = crypto.randomUUID();
			return {
				enabled: true,
				status: 'active' as const,
				ingestionMethod: 'rss_import' as const,
				...row,
				id,
				name: `Count ${id}`,
				slug: id,
				coils: ['events' as const],
				sourceUrl: `https://example.test/${id}`
			};
		});
		const ids = rows.map(({ id }) => id);
		try {
			await db.insert(sources).values(rows);
			expect(await counts()).toEqual([before + 3, before + 3]);
		} finally {
			await db.delete(sources).where(inArray(sources.id, ids));
		}
	}
);

it.runIf(Boolean(process.env.DATABASE_URL))('the sidebar counts what the inbox lists', async () => {
	const { db } = await import('../src/lib/server/db');
	const { events, jobs } = await import('../src/lib/server/db/schema');
	const { getAdminQueueSnapshot, getWaitingCount } = await import('../src/lib/server/admin-review');
	const listed = async (isAdmin: boolean) => (await getAdminQueueSnapshot('all', 1, isAdmin)).total;
	const before = await getWaitingCount(true);
	const slug = crypto.randomUUID();
	try {
		await db.insert(events).values({ slug, title: 'Waiting', status: 'pending' });
		await db.insert(jobs).values([
			{ slug, title: 'Waiting', status: 'pending' },
			{ slug: `${slug}-draft`, title: 'Not waiting', status: 'draft' }
		]);
		expect(await getWaitingCount(true)).toBe(before + 2);
		for (const isAdmin of [true, false])
			expect(await getWaitingCount(isAdmin)).toBe(await listed(isAdmin));
	} finally {
		await db.delete(events).where(inArray(events.slug, [slug]));
		await db.delete(jobs).where(inArray(jobs.slug, [slug, `${slug}-draft`]));
	}
});

describe('the setting that fixes a problem', () => {
	const broken = {
		status: 'active',
		healthStatus: 'broken',
		enabled: true,
		quarantined: false,
		ingestionMethod: 'ical_import',
		adapterType: 'ical_generic',
		consecutiveFailureCount: 3,
		sourceUrl: 'https://example.org/events',
		fetchUrl: 'https://example.org/events.ics' as string | null,
		adapterConfig: {} as unknown
	};

	it('is the address that checks really read', () => {
		expect(problemFix(broken, 'not_found')?.field).toBe('fetchUrl');
		expect(problemFix({ ...broken, fetchUrl: null }, 'not_found')?.field).toBe('sourceUrl');
		expect(problemFix({ ...broken, fetchUrl: broken.sourceUrl }, 'timeout')?.field).toBe(
			'sourceUrl'
		);
		expect(
			problemFix({ ...broken, adapterConfig: { fetchUrl: 'https://x.example/feed' } })?.field
		).toBe('fetchUrl');
	});

	it('is the reader or the schedule when the address is fine, and nothing for one bad check', () => {
		expect(problemFix(broken, 'parse')?.field).toBe('adapterType');
		expect(problemFix(broken, 'rate_limit')?.field).toBe('fetchCadence');
		expect(problemFix({ ...broken, consecutiveFailureCount: 1 }, 'timeout')).toBeUndefined();
		expect(problemFix({ ...broken, quarantined: true }, 'not_found')).toBeUndefined();
	});
});
