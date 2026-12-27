import { expect, it } from 'vitest';
import { adminNavigation } from '../src/lib/admin/navigation';
it('shares allowed destinations between the sidebar and quick find', () => {
	for (const admin of [true, false]) {
		const { sections, commands } = adminNavigation(admin, false);
		const links = commands.map((item) => item.href);
		for (const item of sections.flatMap((section) => section.items))
			expect(links).toContain(item.href);
		expect(links).toContain('/admin/settings/homepage');
		for (const path of [
			'organizations',
			'venues',
			'users',
			'privacy',
			'settings/taxonomies',
			'settings/branding',
			'settings/integrations',
			'settings/search'
		])
			expect(links.includes('/admin/' + path)).toBe(admin);
		for (const section of ['events', 'jobs', 'funding', 'toolbox', 'red-pages']) {
			expect(links).toContain('/admin/' + section + '/new');
		}
		expect(links).not.toContain('/admin/events/import');
		expect(links).toContain('/admin/sources/review');
	}
	expect(
		adminNavigation(false, true).commands.some((item) => item.href === '/admin/events/import')
	).toBe(true);
});
