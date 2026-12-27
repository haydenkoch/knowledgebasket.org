export function adminNavigation(isAdmin: boolean, legacyImport: boolean) {
	const sections = [
		{ label: '', items: [{ href: '/admin', label: 'Inbox' }] },
		{
			label: 'Listings',
			items: [
				{ href: '/admin/events', label: 'Events' },
				{ href: '/admin/funding', label: 'Funding' },
				{ href: '/admin/jobs', label: 'Jobs' },
				{ href: '/admin/red-pages', label: 'Red Pages' },
				{ href: '/admin/toolbox', label: 'Toolbox' }
			]
		},
		...(isAdmin
			? [
					{
						label: 'Directory',
						items: [
							{ href: '/admin/organizations', label: 'Organizations' },
							{ href: '/admin/venues', label: 'Venues' }
						]
					}
				]
			: []),
		{
			label: 'Site',
			items: [
				{ href: '/admin/settings/homepage', label: 'Homepage' },
				{ href: '/admin/sources', label: 'Sources' },
				...(isAdmin
					? [
							{ href: '/admin/users', label: 'Users' },
							{ href: '/admin/privacy', label: 'Privacy requests' }
						]
					: [])
			]
		},
		...(isAdmin
			? [
					{
						label: 'Settings',
						items: [
							{ href: '/admin/settings/taxonomies', label: 'Categories' },
							{ href: '/admin/settings/branding', label: 'Logo and site icon' },
							{ href: '/admin/settings/integrations', label: 'Connected services' },
							{ href: '/admin/settings/search', label: 'Test public search' }
						]
					}
				]
			: [])
	];
	const commands = [
		{ href: '/admin/events/new', label: 'Add event', meta: 'Add' },
		{ href: '/admin/jobs/new', label: 'Add job', meta: 'Add' },
		{ href: '/admin/funding/new', label: 'Add funding opportunity', meta: 'Add' },
		{ href: '/admin/red-pages/new', label: 'Add Red Pages business', meta: 'Add' },
		{ href: '/admin/toolbox/new', label: 'Add resource', meta: 'Add' },
		...sections.flatMap((group) =>
			group.items.map((item) => ({ ...item, meta: group.label || 'Review' }))
		),
		{ href: '/admin/account', label: 'My account', meta: 'Account' },
		{ href: '/admin/sources/review', label: 'Import review', meta: 'Inbox' },
		{ href: '/admin/sources/health', label: 'Needs attention', meta: 'Sources' },
		{ href: '/admin/events/duplicates', label: 'Possible duplicates', meta: 'Events' },
		{ href: '/admin/events?tab=lists', label: 'Curated lists', meta: 'Events' },
		...(legacyImport
			? [{ href: '/admin/events/import', label: 'Calendar import', meta: 'Events' }]
			: [])
	];
	return { sections, commands };
}
