import { inArray } from 'drizzle-orm';
import { expect, it } from 'vitest';

// A tag named in another script slugged to nothing: the first got an empty
// slug and the next ones "-1", "-2", none of which make a usable address.
it.runIf(Boolean(process.env.DATABASE_URL))(
	'a tag with no Latin letters in its name still gets a usable slug',
	async () => {
		const { db } = await import('$lib/server/db');
		const { taxonomyTags } = await import('$lib/server/db/schema');
		const { createTag } = await import('$lib/server/taxonomy');
		const first = await createTag({ label: 'ᏣᎳᎩ', group: 'kbhunt' });
		const second = await createTag({ label: 'ᎦᏬᏂᎯᏍᏗ', group: 'kbhunt' });
		try {
			expect(first.slug).toMatch(/^[a-z0-9]/);
			expect(second.slug).toMatch(/^[a-z0-9]/);
			expect(second.slug).not.toBe(first.slug);
		} finally {
			await db.delete(taxonomyTags).where(inArray(taxonomyTags.id, [first.id, second.id]));
		}
	}
);
