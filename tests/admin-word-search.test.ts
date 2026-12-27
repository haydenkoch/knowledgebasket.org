import { inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';
import { directoryOptions } from '$lib/components/organisms/admin/editor-support';
import { hasWords } from '$lib/search/fold';
import { linesOrNull } from '$lib/server/admin-content';

it('pickers match whole typed pieces of a name, not scattered letters', () => {
	expect(hasWords('Tule River Tribe', 'tule')).toBe(true);
	expect(hasWords('The Utility Alliance', 'tule')).toBe(false);
	expect(hasWords('Two Rivers Center', 'rivers two')).toBe(true);
	expect(hasWords('O’Brien Hawaiʻi Fund', "o'brien hawaii")).toBe(true);
	expect(hasWords('Anything', '')).toBe(true);
});

it('shows the city only where two records share a name', () => {
	expect(
		directoryOptions([
			{ id: '1', name: 'Community Hall', city: 'Redding' },
			{ id: '2', name: 'community hall', city: null },
			{ id: '3', name: 'Library', city: 'Ukiah' }
		]).map(({ label }) => label)
	).toEqual(['Community Hall (Redding)', 'community hall (no city)', 'Library']);
});

it('keeps the commas in names entered one per line', () => {
	const form = new FormData();
	form.set('certifications', 'Native-Owned, Certified\r\n\r\nB Corp');
	expect(linesOrNull(form, 'certifications')).toEqual(['Native-Owned, Certified', 'B Corp']);
	expect(linesOrNull(form, 'missing')).toBeNull();
});

it.runIf(Boolean(process.env.DATABASE_URL))(
	'list search ignores accents, apostrophes and word order, and finds the linked organization',
	async () => {
		const { db } = await import('$lib/server/db');
		const { events, organizations, venues } = await import('$lib/server/db/schema');
		const { getEventsForAdmin } = await import('$lib/server/events');
		const { getOrganizations } = await import('$lib/server/organizations');
		const { getVenues } = await import('$lib/server/venues');
		const tag = crypto.randomUUID().slice(0, 8);
		const [organization, venue, event] = [0, 1, 2].map(() => crypto.randomUUID());
		try {
			await db.insert(organizations).values({
				id: organization,
				slug: organization,
				name: `O’Brien Núñez ${tag}`,
				aliases: [`Hawaiʻi Circle ${tag}`]
			});
			await db.insert(venues).values({ id: venue, slug: venue, name: `Hawaiʻi Hall ${tag}` });
			await db.insert(events).values({
				id: event,
				slug: event,
				title: `Basket 100% day ${tag}`,
				organizationId: organization,
				status: 'draft'
			});
			const find = async (search: string) => {
				const [a, b, c] = await Promise.all([
					getOrganizations({ search }),
					getVenues({ search }),
					getEventsForAdmin({ search })
				]);
				expect(c.total).toBe(c.events.length);
				return [a.total, b.total, c.total];
			};
			expect(await find(` ${tag} nunez o'brien`)).toEqual([1, 0, 1]);
			expect(await find(`hawaii ${tag}`)).toEqual([1, 1, 0]);
			expect(await find(`${tag} basket`)).toEqual([0, 0, 1]);
			expect(await find(`${tag} 1_0%`)).toEqual([0, 0, 0]);
			expect(await find(`’ʻ`)).toEqual([0, 0, 0]);
		} finally {
			await db.delete(events).where(inArray(events.id, [event]));
			await db.delete(venues).where(inArray(venues.id, [venue]));
			await db.delete(organizations).where(inArray(organizations.id, [organization]));
		}
	}
);
