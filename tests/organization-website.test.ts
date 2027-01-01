import { expect, it } from 'vitest';

it.runIf(Boolean(process.env.DATABASE_URL))(
	'an organization website is stored only when it is a web address',
	async () => {
		const { createOrganization, updateOrganization, deleteOrganization } =
			await import('$lib/server/organizations');
		const created = await createOrganization({
			name: 'Website check ' + crypto.randomUUID(),
			website: 'javascript:alert(document.cookie)'
		});
		try {
			expect(created.website).toBeNull();
			expect(
				(await updateOrganization(created.id, { website: 'https://example.org/about' }))?.website
			).toBe('https://example.org/about');
			expect(
				(await updateOrganization(created.id, { website: ' JavaScript:alert(1)' }))?.website
			).toBeNull();
			expect(
				(await updateOrganization(created.id, { website: 'data:text/html,<script>1</script>' }))
					?.website
			).toBeNull();
			// An update that does not mention the website leaves it alone.
			await updateOrganization(created.id, { website: 'http://example.org' });
			expect((await updateOrganization(created.id, { region: 'Sierra' }))?.website).toBe(
				'http://example.org'
			);
		} finally {
			await deleteOrganization(created.id);
		}
	}
);
