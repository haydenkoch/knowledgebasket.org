import { eq, inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'admin searches treat % and _ as literal characters',
	async () => {
		const { db } = await import('$lib/server/db');
		const { sources, user } = await import('$lib/server/db/schema');
		const { getSourcesForAdmin } = await import('$lib/server/sources');
		const { listAdminManagedUsers } = await import('$lib/server/admin-users');
		const { buildDeletedEmail } = await import('$lib/server/privacy');
		const tag = crypto.randomUUID().slice(0, 8);
		const names = [`lit_${tag} 100%`, `litX${tag} 1000`];
		const ids = names.map(() => crypto.randomUUID());
		try {
			await db.insert(sources).values(
				names.map((name, i) => ({
					id: ids[i],
					name,
					slug: ids[i],
					coils: ['events' as const],
					sourceUrl: `https://example.test/${ids[i]}`
				}))
			);
			await db
				.insert(user)
				.values(names.map((name, i) => ({ id: ids[i], name, email: `${ids[i]}@example.test` })));
			const bySource = async (search: string) =>
				(await getSourcesForAdmin({ search })).items.map((row) => row.name);
			expect(await bySource(`lit_${tag}`)).toEqual([names[0]]);
			expect(await bySource(`${tag} 100%`)).toEqual([names[0]]);
			const byUser = async (search: string) =>
				(await listAdminManagedUsers({ search })).users.map((row) => row.name);
			expect(await byUser(`lit_${tag}`)).toEqual([names[0]]);
			// The emptied row of a deleted account is not a person staff can manage.
			await db
				.update(user)
				.set({ email: buildDeletedEmail(ids[0]) })
				.where(eq(user.id, ids[0]));
			expect(await byUser(`lit_${tag}`)).toEqual([]);
		} finally {
			await db.delete(sources).where(inArray(sources.id, ids));
			for (const id of ids) await db.delete(user).where(eq(user.id, id));
		}
	}
);
