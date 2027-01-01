import { expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

const HOUR = 60 * 60 * 1000;

it.runIf(Boolean(process.env.DATABASE_URL))(
	'changing how often a source is checked moves its next check',
	async () => {
		const { db } = await import('$lib/server/db');
		const { sources } = await import('$lib/server/db/schema');
		const { updateSource } = await import('$lib/server/sources');
		const id = crypto.randomUUID();
		const checked = new Date('2027-01-05T10:00:00Z');
		const weekAway = new Date(checked.getTime() + 7 * 24 * HOUR);
		try {
			await db.insert(sources).values({
				id,
				name: `kbhunt ${id}`,
				slug: id,
				coils: ['events' as const],
				sourceUrl: `https://example.test/${id}`,
				fetchCadence: 'weekly',
				lastCheckedAt: checked,
				nextCheckAt: weekAway
			});

			// The edit form posts the next check it was shown along with the new cadence.
			const hourly = await updateSource(id, { fetchCadence: 'hourly', nextCheckAt: weekAway });
			expect(hourly?.source.nextCheckAt?.toISOString()).toBe(
				new Date(checked.getTime() + HOUR).toISOString()
			);

			// A next check that staff typed themselves still wins.
			const typed = new Date('2027-02-01T00:00:00Z');
			const daily = await updateSource(id, { fetchCadence: 'daily', nextCheckAt: typed });
			expect(daily?.source.nextCheckAt?.toISOString()).toBe(typed.toISOString());

			// A source set to manual has no next check.
			const manual = await updateSource(id, { fetchCadence: 'manual', nextCheckAt: typed });
			expect(manual?.source.nextCheckAt).toBeNull();
		} finally {
			await db.delete(sources).where(eq(sources.id, id));
		}
	}
);
