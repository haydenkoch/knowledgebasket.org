import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	digestHasContent,
	digestSlot,
	renderReviewDigest,
	sendReviewDigestIfDue,
	type ReviewDigest
} from '../src/lib/server/review-digest';

afterEach(() => {
	vi.unstubAllEnvs();
});

describe('digestSlot', () => {
	it.each([
		// Monday 08:00 Pacific is 16:00 UTC in winter.
		['2026-11-30T16:00:00Z', '2026-11-30T16:00:00.000Z'],
		// A minute before the slot, the previous week's slot applies.
		['2026-11-30T15:59:00Z', '2026-11-23T16:00:00.000Z'],
		['2026-12-02T20:00:00Z', '2026-11-30T16:00:00.000Z'],
		// Sunday evening Pacific is already Monday in UTC.
		['2026-12-07T05:00:00Z', '2026-11-30T16:00:00.000Z'],
		// The day after spring-forward: 08:00 PDT is 15:00 UTC.
		['2026-03-10T00:00:00Z', '2026-03-09T15:00:00.000Z'],
		['2026-03-09T14:59:00Z', '2026-03-02T16:00:00.000Z'],
		// Just before the first post-fall-back slot, the previous one is still PDT,
		// so the reporting window that ends at 2026-11-02T16:00Z is 169 hours long.
		['2026-11-02T15:59:59.999Z', '2026-10-26T15:00:00.000Z']
	])('at %s the latest slot is %s', (now, expected) => {
		expect(digestSlot(new Date(now)).toISOString()).toBe(expected);
	});
});

const sampleDigest = (overrides: Partial<ReviewDigest> = {}): ReviewDigest => ({
	periodStart: new Date('2026-11-23T16:00:00Z'),
	periodEnd: new Date('2026-11-30T16:00:00Z'),
	waiting: {
		total: 14,
		byCoil: { jobs: 9, events: 5 },
		oldest: [
			{
				id: 'c1',
				title: 'Grant <script>alert(1)</script> & more',
				coil: 'funding',
				sourceName: 'Tribal "News"',
				importedAt: new Date('2026-11-01T00:00:00Z'),
				flags: ['Link suggested by AI']
			}
		]
	},
	autoPublished: { total: 3, byCoil: { events: 3 } },
	sources: [
		{
			id: 's1',
			name: 'Job board',
			healthStatus: 'broken',
			consecutiveFailureCount: 4,
			lastSuccessfulFetchAt: null
		}
	],
	...overrides
});

describe('renderReviewDigest', () => {
	it('escapes item text and links each item to its review page', () => {
		const message = renderReviewDigest(sampleDigest(), 'https://kb.example.org/');
		expect(message.subject).toBe(
			'Knowledge Basket review: 14 waiting for review, 3 published automatically, 1 source failing'
		);
		expect(message.html).not.toContain('<script>');
		expect(message.html).toContain('Grant &lt;script&gt;alert(1)&lt;/script&gt; &amp; more');
		expect(message.html).toContain('Tribal &quot;News&quot;');
		expect(message.html).toContain('href="https://kb.example.org/admin/sources/review/c1"');
		expect(message.html).toContain('href="https://kb.example.org/admin/sources/s1"');
		expect(message.html).not.toMatch(/<a (?![^>]*text-decoration:none)/);
		expect(message.html).toContain('Events 5, Jobs 9');
		expect(message.html).toContain('The 1 that have waited longest');
		expect(message.text).toContain('waiting 4 weeks, Link suggested by AI');
		expect(message.text).toContain(
			'Broken, 4 failed checks in a row, has never fetched successfully'
		);
	});

	it('says when nothing is waiting', () => {
		const digest = sampleDigest({
			waiting: { total: 0, byCoil: {}, oldest: [] },
			sources: []
		});
		expect(digestHasContent(digest)).toBe(true);
		const message = renderReviewDigest(digest, 'https://kb.example.org');
		expect(message.subject).toBe('Knowledge Basket review: 3 published automatically');
		expect(message.text).toContain('Nothing is waiting.');
		expect(message.text).not.toContain('Sources that need attention');
		expect(digestHasContent({ ...digest, autoPublished: { total: 0, byCoil: {} } })).toBe(false);
	});
});

describe('sendReviewDigestIfDue', () => {
	it.each([undefined, 'off', 'invalid'])('leaves delivery disabled for %s', async (setting) => {
		vi.stubEnv('REVIEW_DIGEST', setting);
		const send = vi.fn();
		await expect(sendReviewDigestIfDue({ send })).resolves.toEqual({ status: 'disabled' });
		expect(send).not.toHaveBeenCalled();
	});
});

describe.runIf(Boolean(process.env.DATABASE_URL))('review digest (database)', () => {
	beforeEach(() => {
		vi.stubEnv('REVIEW_DIGEST', 'on');
	});
	type Schema = typeof import('../src/lib/server/db/schema');
	let schema: Schema;
	let database: (typeof import('../src/lib/server/db'))['db'];
	let eq: (typeof import('drizzle-orm'))['eq'];
	let digest: typeof import('../src/lib/server/review-digest');

	// Fixtures live in 1989 and 1990 so the period never includes real rows.
	const NOW = new Date('1990-01-15T20:00:00Z'); // Monday, noon Pacific
	const SLOT = '1990-01-15T16:00:00.000Z';
	const tag = `digest-test-${Date.now()}`;

	beforeAll(async () => {
		schema = await import('../src/lib/server/db/schema');
		({ db: database } = await import('../src/lib/server/db'));
		({ eq } = await import('drizzle-orm'));
		digest = await import('../src/lib/server/review-digest');
	});

	type Executor = Pick<typeof database, 'insert' | 'select' | 'update' | 'delete'>;
	class Rollback extends Error {}
	const inRollback = async (body: (tx: Executor) => Promise<void>) => {
		await expect(
			database.transaction(async (tx) => {
				await body(tx);
				throw new Rollback();
			})
		).rejects.toBeInstanceOf(Rollback);
	};

	const seed = async (tx: Executor) => {
		await tx
			.delete(schema.siteSettings)
			.where(eq(schema.siteSettings.key, digest.REVIEW_DIGEST_SETTING_KEY));
		const [source] = await tx
			.insert(schema.sources)
			.values({
				name: `${tag} <source>`,
				slug: `${tag}-source`,
				sourceUrl: 'https://example.org/feed',
				enabled: true,
				status: 'active',
				healthStatus: 'broken',
				consecutiveFailureCount: 5,
				coils: ['jobs']
			})
			.returning({ id: schema.sources.id });
		const [batch] = await tx
			.insert(schema.importBatches)
			.values({ sourceId: source!.id })
			.returning({ id: schema.importBatches.id });
		const candidate = (
			title: string,
			fields: Partial<Schema['importedCandidates']['$inferInsert']>
		) => ({
			sourceId: source!.id,
			batchId: batch!.id,
			coil: 'jobs' as const,
			rawData: {},
			normalizedData: { title },
			...fields
		});
		const rows = await tx
			.insert(schema.importedCandidates)
			.values([
				candidate(`${tag} waiting <b>`, {
					importedAt: new Date('1989-12-01T00:00:00Z'),
					qualityFlags: [{ code: 'ai_suggested_link', severity: 'warning' }]
				}),
				candidate(`${tag} published`, {
					status: 'auto_approved',
					reviewedAt: new Date('1990-01-10T00:00:00Z')
				}),
				candidate(`${tag} published last week`, {
					status: 'auto_approved',
					reviewedAt: new Date('1990-01-05T00:00:00Z')
				})
			])
			.returning({ id: schema.importedCandidates.id });
		// Automatic publications are counted from merge history. The first was
		// later approved by a reviewer, which must not drop it from the count.
		const [canonical] = await tx
			.insert(schema.canonicalRecords)
			.values({ coil: 'jobs', publishedRecordId: crypto.randomUUID(), canonicalTitle: tag })
			.returning({ id: schema.canonicalRecords.id });
		await tx
			.update(schema.importedCandidates)
			.set({ status: 'approved' })
			.where(eq(schema.importedCandidates.id, rows[1]!.id));
		const merge = (candidateId: string, mergedAt: string, notes: string) => ({
			canonicalRecordId: canonical!.id,
			candidateId,
			sourceId: source!.id,
			mergeType: 'manual_merge' as const,
			mergedAt: new Date(mergedAt),
			notes
		});
		await tx.insert(schema.mergeHistory).values([
			merge(rows[1]!.id, '1990-01-10T00:00:00Z', 'Auto-approved by source-ops scheduler'),
			merge(rows[2]!.id, '1990-01-05T00:00:00Z', 'Auto-approved by source-ops scheduler'),
			// A reviewer's publication whose account was later deleted.
			merge(rows[1]!.id, '1990-01-11T00:00:00Z', 'Looks good')
		]);
		return { sourceId: source!.id, waitingId: rows[0]!.id };
	};

	it('sends once per slot to each configured address', async () => {
		vi.stubEnv('REVIEW_DIGEST_TO', 'a@example.org, b@example.org, not-an-email, A@example.org');
		await inRollback(async (tx) => {
			const { sourceId, waitingId } = await seed(tx);
			const sent: Array<{ to: string; html: string; subject: string }> = [];
			const send = vi.fn(async (message: { to: string; html: string; subject: string }) => {
				sent.push(message);
			});

			const outcome = await digest.sendReviewDigestIfDue({
				now: NOW,
				database: tx,
				send,
				origin: 'https://kb.example.org'
			});
			expect(outcome).toEqual({ status: 'sent', slot: SLOT, recipients: 2, failed: 0 });
			expect(sent.map((message) => message.to)).toEqual(['a@example.org', 'b@example.org']);
			const html = sent[0]!.html;
			expect(html).toContain(`${tag} waiting &lt;b&gt;`);
			expect(html).toContain(`/admin/sources/review/${waitingId}`);
			expect(html).toContain('Link suggested by AI');
			expect(html).toContain(`${tag} &lt;source&gt;`);
			expect(html).toContain(`/admin/sources/${sourceId}`);
			// Only the automatic publication inside the week counts, even after a review.
			expect(html).toContain('Trusted sources published 1 item without review: Jobs 1.');

			await expect(digest.sendReviewDigestIfDue({ now: NOW, database: tx, send })).resolves.toEqual(
				{ status: 'not_due' }
			);
			expect(send).toHaveBeenCalledTimes(2);
		});
	});

	it('releases the slot when every send fails, so the next check retries', async () => {
		vi.stubEnv('REVIEW_DIGEST_TO', 'a@example.org');
		vi.spyOn(console, 'error').mockImplementation(() => {});
		await inRollback(async (tx) => {
			await seed(tx);
			const failing = vi.fn(async () => {
				throw new Error('SMTP down');
			});
			await expect(
				digest.sendReviewDigestIfDue({ now: NOW, database: tx, send: failing })
			).resolves.toEqual({ status: 'failed', slot: SLOT, recipients: 1 });
			const [row] = await tx
				.select()
				.from(schema.siteSettings)
				.where(eq(schema.siteSettings.key, digest.REVIEW_DIGEST_SETTING_KEY));
			expect(row).toBeUndefined();

			const send = vi.fn(async () => {});
			await expect(
				digest.sendReviewDigestIfDue({ now: NOW, database: tx, send })
			).resolves.toMatchObject({ status: 'sent' });
		});
	});

	it('claims each slot once and never moves backwards', async () => {
		await inRollback(async (tx) => {
			await tx
				.delete(schema.siteSettings)
				.where(eq(schema.siteSettings.key, digest.REVIEW_DIGEST_SETTING_KEY));
			const slot = new Date(SLOT);
			const earlier = new Date('1990-01-08T16:00:00Z');
			expect(await digest.claimDigestSlot(slot, tx)).toBe(true);
			expect(await digest.claimDigestSlot(slot, tx)).toBe(false);
			expect(await digest.claimDigestSlot(earlier, tx)).toBe(false);

			await digest.releaseDigestSlot(slot, earlier.toISOString(), tx);
			expect(await digest.claimDigestSlot(slot, tx)).toBe(true);
		});
	});

	it('sends to verified moderators and admins who are not banned', async () => {
		vi.stubEnv('REVIEW_DIGEST_TO', '');
		await inRollback(async (tx) => {
			await tx.insert(schema.user).values([
				{
					id: `${tag}-mod`,
					name: 'Mod',
					email: `${tag}-mod@example.org`,
					role: 'moderator',
					emailVerified: true
				},
				{
					id: `${tag}-unverified`,
					name: 'Unverified',
					email: `${tag}-unverified@example.org`,
					role: 'moderator'
				},
				{
					id: `${tag}-banned`,
					name: 'Banned',
					email: `${tag}-banned@example.org`,
					role: 'admin',
					emailVerified: true,
					banned: true
				},
				{ id: `${tag}-user`, name: 'User', email: `${tag}-user@example.org` }
			]);
			const recipients = await digest.digestRecipients(tx);
			expect(recipients).toContain(`${tag}-mod@example.org`);
			expect(recipients).not.toContain(`${tag}-banned@example.org`);
			expect(recipients).not.toContain(`${tag}-unverified@example.org`);
			expect(recipients).not.toContain(`${tag}-user@example.org`);
		});
	});
});
