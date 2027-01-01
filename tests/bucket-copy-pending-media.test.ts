import { inArray } from 'drizzle-orm';
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import {
	readStoredKeys,
	storageHostMatcher,
	unexplainedMissing
} from '../scripts/lib/bucket-copy-plan.mjs';
import { policyHostMatcher, readPublishedKeys } from '../scripts/lib/media-policy.mjs';

const policyHosts = policyHostMatcher({ siteOrigin: 'https://kb.example.com' });

// Review 2, P2-4: the copy kept only files of visible records, so a pending submission's image
// was left behind and broke once approved; a file missing from both buckets still exited 0.
describe.runIf(Boolean(process.env.DATABASE_URL))('bucket copy keeps pending media', () => {
	const marker = crypto.randomUUID();
	const ids: string[] = [];

	afterAll(async () => {
		const { db } = await import('$lib/server/db');
		const { events } = await import('$lib/server/db/schema');
		if (ids.length) await db.delete(events).where(inArray(events.id, ids));
	});

	it('reads the image of a pending record as one to copy', async () => {
		const { createEvent } = await import('$lib/server/events');
		const pending = await createEvent({
			title: 'Pending ' + marker,
			startDate: '2099-06-10T18:00:00.000Z',
			imageUrl: `https://kb.example.com/uploads/events/pending-${marker}.png`,
			description: `<p><img src="/uploads/events/inline-${marker}.png"></p>`,
			status: 'pending'
		});
		ids.push(pending.id);

		const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
		try {
			const keys = await sql.begin('read only', (tx) =>
				readStoredKeys(tx, storageHostMatcher(['kb.example.com']))
			);
			expect(keys).toContain(`events/pending-${marker}.png`);
			expect(keys).toContain(`events/inline-${marker}.png`);
			// The public-only rule the copy back to the old site uses skips it.
			const visible = await sql.begin('read only', (tx) => readPublishedKeys(tx, policyHosts));
			expect(visible).not.toContain(`events/pending-${marker}.png`);
		} finally {
			await sql.end({ timeout: 5 });
		}
	});

	// Review 3, P1-2: the copy back into the old bucket sent pending files too, and the old site
	// serves anything in its bucket to anyone.
	it('copies only public records’ files back to the old site', async () => {
		const { createEvent } = await import('$lib/server/events');
		const published = await createEvent({
			title: 'Published ' + marker,
			startDate: '2099-06-10T18:00:00.000Z',
			imageUrl: `https://kb.example.com/uploads/events/published-${marker}.png`,
			status: 'published'
		});
		ids.push(published.id);
		const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
		try {
			const back = await sql.begin('read only', (tx) => readPublishedKeys(tx, policyHosts));
			expect(back).toContain(`events/published-${marker}.png`);
			expect(back).not.toContain(`events/pending-${marker}.png`);
			expect(back).not.toContain(`events/inline-${marker}.png`);
			const forward = await sql.begin('read only', (tx) =>
				readStoredKeys(tx, storageHostMatcher(['kb.example.com']))
			);
			expect(forward).toContain(`events/pending-${marker}.png`);
		} finally {
			await sql.end({ timeout: 5 });
		}
	});
});

describe('missing linked files', () => {
	it('fails on every missing key not listed as known', () => {
		const known =
			'# accepted as lost on 2026-12-20\nevents/gone.png\n\n  events/also-gone.png  # old\n';
		expect(
			unexplainedMissing(['events/gone.png', 'events/new.png', 'events/also-gone.png'], known)
		).toEqual(['events/new.png']);
		expect(unexplainedMissing(['events/new.png'])).toEqual(['events/new.png']);
		expect(unexplainedMissing([], known)).toEqual([]);
	});
});
