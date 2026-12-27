import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'merge keeps the affiliation and types only the duplicate organization had',
	async () => {
		const { db } = await import('$lib/server/db');
		const { organizations } = await import('$lib/server/db/schema');
		const { mergeOrganizations } = await import('$lib/server/organizations');
		const { inArray } = await import('drizzle-orm');
		const marker = crypto.randomUUID();
		const [keeper, duplicate] = await db
			.insert(organizations)
			.values([
				{ name: 'Keeper ' + marker, slug: 'keeper-' + marker },
				{
					name: 'Duplicate ' + marker,
					slug: 'duplicate-' + marker,
					tribalAffiliation: 'Paiute',
					tribalAffiliations: ['Paiute'],
					orgTypes: ['nonprofit'],
					socialLinks: { instagram: 'https://instagram.example/dup' }
				}
			])
			.returning({ id: organizations.id });
		try {
			const merged = await mergeOrganizations(keeper.id, [duplicate.id]);
			expect(merged).toMatchObject({
				tribalAffiliation: 'Paiute',
				tribalAffiliations: ['Paiute'],
				orgTypes: ['nonprofit'],
				socialLinks: { instagram: 'https://instagram.example/dup' }
			});
		} finally {
			await db.delete(organizations).where(inArray(organizations.id, [keeper.id, duplicate.id]));
		}
	}
);
