<script lang="ts">
	import { resolve } from '$app/paths';
	import { tick, untrack } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import { enhance } from '$app/forms';
	import { toast } from 'svelte-sonner';
	import logoFallback from '$lib/assets/logo.png';
	import { Button } from '$lib/components/ui/button/index.js';
	import AdminCommandPalette from '$lib/components/organisms/admin/AdminCommandPalette.svelte';
	import * as Sidebar from '$lib/components/ui/sidebar/index.js';
	import * as Breadcrumb from '$lib/components/ui/breadcrumb/index.js';
	import { Toaster } from '$lib/components/ui/sonner/index.js';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Globe2 from '@lucide/svelte/icons/earth';
	import LogOut from '@lucide/svelte/icons/log-out';
	import Inbox from '@lucide/svelte/icons/inbox';
	import PanelsTopLeft from '@lucide/svelte/icons/panels-top-left';
	import UserRound from '@lucide/svelte/icons/user-round';
	import Users from '@lucide/svelte/icons/users';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import Settings from '@lucide/svelte/icons/settings';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { adminNavigation } from '$lib/admin/navigation';
	import { kinds } from '$lib/components/organisms/admin/kinds';

	let { data, children } = $props();
	let sidebarOpen = $state(untrack(() => data.sidebarOpen));
	const destinations: Record<string, typeof Inbox> = {
		'/admin': Inbox,
		'/admin/events': kinds.events.icon,
		'/admin/jobs': kinds.jobs.icon,
		'/admin/funding': kinds.funding.icon,
		'/admin/red-pages': kinds.redpages.icon,
		'/admin/toolbox': kinds.toolbox.icon,
		'/admin/organizations': kinds.organizations.icon,
		'/admin/venues': kinds.venues.icon,
		'/admin/settings/homepage': PanelsTopLeft,
		'/admin/sources': kinds.sources.icon,
		'/admin/sources/review': Inbox,
		'/admin/users': Users,
		'/admin/privacy': ShieldCheck,
		'/admin/settings': Settings,
		'/admin/account': UserRound
	};
	const navigation = $derived(
		adminNavigation(data.user?.role === 'admin', data.legacyImportEnabled)
	);
	function isActive(href: string) {
		const path = page.url.pathname;
		if (path.startsWith('/admin/sources/review')) return href === '/admin';
		return path === href || (href !== '/admin' && path.startsWith(href + '/'));
	}

	const listsHref = '/admin/events?tab=lists';
	const pathSegments = $derived(
		// The curated lists are a page of their own to staff, though they share an address with Events.
		(page.url.pathname + page.url.search === listsHref ? '/admin/events/lists' : page.url.pathname)
			.replace(/^\/admin\/?/, '')
			.split('/')
			.filter(Boolean)
	);

	const breadcrumbLabel: Record<string, string> = {
		sources: 'Sources',
		review: 'Import review',
		health: 'Needs attention',
		runs: 'Activity',
		events: 'Events',
		organizations: 'Organizations',
		venues: 'Venues',
		inbox: 'Inbox',
		settings: 'Settings',
		taxonomies: 'Categories',
		homepage: 'Homepage',
		sections: 'Sections',
		featured: 'Featured',
		preview: 'Preview',
		branding: 'Logo and site icon',
		integrations: 'Connected services',
		search: 'Test public search',
		users: 'Users',
		privacy: 'Privacy requests',
		account: 'My account',
		new: 'Add',
		import: 'Import',
		duplicates: 'Possible duplicates',
		lists: 'Curated lists',
		funding: 'Funding',
		jobs: 'Jobs',
		'red-pages': 'Red Pages',
		toolbox: 'Toolbox'
	};

	// A top-level page is already named by its heading and the sidebar.
	const nested = $derived(
		pathSegments.length > 1 && !['settings', 'inbox'].includes(pathSegments[0])
	);

	// Name the record that is open, so the path and the browser tab say which one it is.
	const recordName = $derived.by(() => {
		const { list, event, job, funding, business, resource, organization, venue, source, review } =
			page.data;
		const record =
			list ?? event ?? job ?? funding ?? business ?? resource ?? organization ?? venue ?? source;
		return (record?.title ?? record?.name ?? review?.entry?.title) as string | undefined;
	});

	// Import review belongs to the inbox, as the sidebar shows.
	const inReview = $derived(page.url.pathname.startsWith('/admin/sources/review'));

	function breadcrumbText(segment: string): string {
		if (inReview && segment === 'sources') return 'Inbox';
		if (breadcrumbLabel[segment]) return breadcrumbLabel[segment];
		if (page.error && segment === pathSegments.at(-1)) return 'Not found';
		if (/^[0-9a-f-]{8,}$/i.test(segment)) {
			if (recordName) return recordName;
			return ['events', 'jobs', 'funding', 'red-pages', 'toolbox'].includes(pathSegments[0])
				? 'Edit'
				: 'Details';
		}
		return segment.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
	}

	// A direct link has no list to return to. Only pop a known, in-app history entry.
	let backLabel = $state('');
	// The filters and page each list was last left on. The path back to it, and deleting a record
	// from inside it, return there. The sidebar still opens the whole list.
	const lastSearch = new SvelteMap<string, string>();
	afterNavigate(({ from, to, type }) => {
		if (to?.url.pathname.match(/^\/admin(\/[a-z-]+|\/sources\/review)?$/))
			lastSearch.set(to.url.pathname, to.url.search === '?tab=lists' ? '' : to.url.search);
		backLabel = '';
		// On a short window the settings links can sit below the fold of the sidebar.
		// Only the box scrolls: scrollIntoView on the link would start the next Tab there.
		void tick().then(() => {
			const link = document.querySelector('nav[aria-label="Admin"] [aria-current="page"]');
			const box = link?.closest('[data-slot="sidebar-content"]');
			if (!link || !box) return;
			const [at, room] = [link.getBoundingClientRect(), box.getBoundingClientRect()];
			box.scrollTop += Math.max(0, at.bottom - room.bottom) + Math.min(0, at.top - room.top);
		});
		// Going back puts the keyboard on the row that was open.
		if (type === 'popstate' && from)
			void tick().then(() => {
				if (document.activeElement !== document.body) return;
				document
					.querySelector<HTMLElement>(`#admin-main :is(li, tr) a[href="${from.url.pathname}"]`)
					?.focus({ preventScroll: true });
			});
		if (type !== 'link' || !from || !to) return;
		const match = to.url.pathname.match(
			/^\/admin\/(events|jobs|funding|red-pages|toolbox|organizations|venues|sources)\/(?:[a-f0-9-]{8,}|new)$/i
		);
		if (!match) return;
		if (from.url.pathname === '/admin') backLabel = 'Inbox';
		if (from.url.pathname === '/admin/' + match[1]) backLabel = breadcrumbLabel[match[1]];
	});

	// SvelteKit sends the keyboard to the top of the page after every save. Bring it back to where
	// the person was, or to what opened the dialog they saved from.
	let saving = false;
	let here: HTMLElement | undefined;
	let behind: HTMLElement | undefined;
	let caret: Range | undefined;
	let dialog: Element | null = null;
	beforeNavigate(({ from, to, cancel }) => {
		const deleted = saving && !!to && !!from?.url.pathname.startsWith(to.url.pathname + '/');
		saving = false;
		const search = deleted && !to.url.search && lastSearch.get(to.url.pathname);
		if (!search) return;
		cancel();
		void goto(to.url.pathname + search, { invalidateAll: true });
	});
	// The reload after a save drops a page that was asked for meanwhile. Open it once that is over.
	$effect(() => {
		const { to, type, complete } = navigating;
		complete?.catch(() =>
			setTimeout(() => {
				if (to && navigating.to === to) void goto(to.url, { replaceState: type === 'popstate' });
			})
		);
	});
	function submitted() {
		saving = true;
		const selection = getSelection();
		caret =
			here?.isContentEditable && selection?.rangeCount
				? selection.getRangeAt(0).cloneRange()
				: undefined;
	}
	function focusMoved({ target }: FocusEvent) {
		if (target === document.body) {
			if (saving) void returnFocus();
		} else if (target instanceof HTMLElement) {
			here = target;
			// A message about the last thing done would sit on top of the dialog that just opened. One
			// that comes up while the dialog is open belongs to it and stays.
			const inside = target.closest('[aria-modal="true"]');
			if (inside && inside !== dialog) toast.dismiss();
			dialog = inside ?? dialog;
			if (!target.closest('[role$="dialog"], [role^="menu"]')) behind = target;
		}
	}
	async function returnFocus() {
		saving = false;
		await tick();
		const places = [here, behind];
		const lost = () => document.activeElement === document.body;
		// A button stays disabled until its save has finished.
		for (let frame = 0; frame < 30 && lost(); frame++) {
			for (const place of places) if (lost()) place?.focus({ preventScroll: true });
			if (lost()) await new Promise(requestAnimationFrame);
		}
		if (lost()) {
			const heading = document.querySelector<HTMLElement>('#admin-main h1');
			if (heading) heading.tabIndex = -1;
			heading?.focus({ preventScroll: true });
		} else if (caret && document.activeElement?.contains(caret.startContainer)) {
			getSelection()?.removeAllRanges();
			getSelection()?.addRange(caret);
		}
	}

	const brandLogo = $derived(data.brandLogoUrl ?? logoFallback);
</script>

<svelte:document onsubmitcapture={submitted} onfocusin={focusMoved} />

<svelte:head>
	<title
		>{pathSegments.length ? pathSegments.map(breadcrumbText).reverse().join(' | ') : 'Inbox'} | KB Admin</title
	>
	<meta name="robots" content="noindex,nofollow" />
</svelte:head>

<a
	href="#admin-main"
	class="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-50 focus:rounded focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground focus:ring-2 focus:ring-ring focus:outline-none"
	>Skip to main content</a
>

<Sidebar.Provider
	bind:open={sidebarOpen}
	style="--sidebar-width: 13.75rem; --sidebar:var(--color-granite-50);--sidebar-accent:var(--color-granite-100)"
	class="min-h-screen bg-white"
>
	<Sidebar.Root class="border-r border-[color:var(--rule)] bg-[var(--color-granite-50)]">
		<nav aria-label="Admin" class="flex h-full min-h-0 flex-col">
			<Sidebar.Header class="h-12 justify-center border-b border-[color:var(--rule)] px-3 py-2">
				<a
					href={resolve('/admin')}
					class="flex items-center gap-2.5 no-underline hover:no-underline"
				>
					<img
						src={brandLogo}
						alt=""
						class="h-7 w-7 rounded-md bg-[var(--color-lakebed-950)] object-contain p-1.5"
					/>
					<div class="min-w-0">
						<div class="text-sm leading-tight font-semibold tracking-tight text-[var(--dark)]">
							Knowledge Basket
						</div>
					</div>
				</a>
			</Sidebar.Header>

			<Sidebar.Content class="gap-0">
				<div class="px-2 py-3">
					{#each navigation.sections as group (group.label)}
						{@const settings = group.label === 'Settings'}
						{#snippet links()}
							<Sidebar.Menu class="gap-0.5">
								{#each group.items as item (item.href)}
									<Sidebar.MenuItem>
										<Sidebar.MenuButton
											isActive={isActive(item.href)}
											class="gap-2.5 text-sm text-[var(--color-granite-950)] {settings
												? 'pl-8.5'
												: ''} data-[active=true]:bg-[var(--color-lakebed-100)] data-[active=true]:font-medium data-[active=true]:text-[var(--color-lakebed-950)] forced-colors:data-[active=true]:bg-[Highlight] forced-colors:data-[active=true]:text-[HighlightText] forced-colors:data-[active=true]:forced-color-adjust-none forced-colors:[&:not(:focus-visible)]:outline-none"
										>
											{#snippet child({ props })}
												{@const Icon = destinations[item.href]}
												<a
													{...props}
													href={item.href}
													aria-current={isActive(item.href) ? 'page' : undefined}
												>
													{#if Icon}<Icon
															aria-hidden="true"
															class="opacity-75"
														/>{/if}{item.label}{#if item.href === '/admin' && data.waiting}<span
															class="ml-auto text-[0.8125rem] font-normal text-[var(--mid)] tabular-nums"
															>{data.waiting}<span class="sr-only">&nbsp;waiting</span></span
														>{/if}</a
												>
											{/snippet}
										</Sidebar.MenuButton>
									</Sidebar.MenuItem>
								{/each}
							</Sidebar.Menu>
						{/snippet}
						{#if settings}
							<details
								class="group/settings"
								open={group.items.some((item) => isActive(item.href))}
							>
								<summary
									class="mt-0.5 flex cursor-pointer list-none items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
								>
									<Settings class="size-4 opacity-75" />Settings<ChevronRight
										class="ml-auto size-3.5 group-open/settings:rotate-90"
									/></summary
								>
								{@render links()}
							</details>
						{:else}
							{#if group.label}<p
									class="px-2 pt-4 pb-1 text-xs font-medium text-[var(--color-granite-800)]"
								>
									{group.label}
								</p>{/if}
							{@render links()}
						{/if}
					{/each}
				</div>
			</Sidebar.Content>
			<Sidebar.Footer class="border-t border-[color:var(--rule)] px-4 py-3">
				<div class="flex items-center gap-2">
					<a href="/admin/account" class="min-w-0 flex-1 hover:text-link"
						><p class="truncate text-sm font-medium">{data.user?.name ?? data.user?.email}</p>
						<p class="text-xs text-[var(--mid)]">My account</p></a
					>
					<form method="post" action="/auth/logout" use:enhance>
						<button
							type="submit"
							class="-mr-2 inline-flex size-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
							aria-label="Sign out"
							title="Sign out"
						>
							<LogOut class="h-4 w-4" />
						</button>
					</form>
				</div>
			</Sidebar.Footer>
		</nav>
	</Sidebar.Root>

	<main class="min-h-screen min-w-0 flex-1 bg-white" id="admin-main">
		<div class="admin-bar sticky top-0 z-20 border-b border-[color:var(--rule)] bg-white">
			<div class="mx-auto flex h-12 max-w-[1480px] items-center gap-2 px-3 text-sm sm:px-6">
				<Sidebar.Trigger size="icon-sm" title="Toggle sidebar" class="size-8" />
				{#if backLabel}
					<Button
						variant="ghost"
						size="sm"
						onclick={() => history.back()}
						aria-label={'Back to ' + backLabel}><ArrowLeft />{backLabel}</Button
					>
				{:else if nested}
					<Breadcrumb.Root class="min-w-0">
						<Breadcrumb.List class="flex-nowrap overflow-hidden whitespace-nowrap">
							{#each pathSegments as segment, i (i)}
								{@const current = i === pathSegments.length - 1}
								{#if i > 0}<Breadcrumb.Separator />{/if}
								<Breadcrumb.Item
									class={breadcrumbText(segment) === recordName || (current && !recordName)
										? 'min-w-0'
										: 'shrink-0'}
								>
									{#if i === pathSegments.length - 1}
										<Breadcrumb.Page class="truncate">{breadcrumbText(segment)}</Breadcrumb.Page>
									{:else if pathSegments[0] === 'preview'}
										<span>{breadcrumbText(segment)}</span>
									{:else}
										{@const list =
											inReview && i === 0
												? '/admin'
												: '/admin/' + pathSegments.slice(0, i + 1).join('/')}
										{@const pathSoFar =
											segment === 'lists' ? listsHref : list + (lastSearch.get(list) ?? '')}
										<Breadcrumb.Link href={pathSoFar} class="truncate py-2"
											>{breadcrumbText(segment)}</Breadcrumb.Link
										>
									{/if}
								</Breadcrumb.Item>
							{/each}
						</Breadcrumb.List>
					</Breadcrumb.Root>{/if}
				<div class="ml-auto flex shrink-0 items-center gap-2">
					<AdminCommandPalette quickLinks={navigation.commands} icons={destinations} /><Button
						href="/"
						variant="ghost"
						size="sm"
						target="_blank"
						rel="noreferrer"
						aria-label="View site"
					>
						<Globe2 class="h-4 w-4" aria-hidden="true" />
						<span class="hidden lg:inline">View site</span>
					</Button>
				</div>
			</div>
		</div>

		<div class="admin-page-content mx-auto max-w-[1480px] px-3 pt-0 pb-6 sm:px-6">
			{#if navigating.to}<p
					role="status"
					class="pointer-events-none fixed right-4 bottom-4 z-30 rounded-md bg-primary px-3 py-2 text-sm text-white"
				>
					Loading…
				</p>{/if}
			{@render children()}
		</div>
	</main>
	<!-- Clear of the buttons along the top of a page and those along the bottom of the inbox. -->
	<Toaster
		position="bottom-center"
		offset={{ bottom: 76 }}
		mobileOffset={{ bottom: 76, left: 16, right: 16 }}
	/>
</Sidebar.Provider>

<style>
	:global(body:has(.admin-page-content)) {
		--font-sans:
			ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
		--font-display: var(--font-sans);
		--rule: var(--color-granite-200);
		--border: var(--color-granite-200);
		--input: var(--color-granite-200);
		--muted: var(--color-granite-100);
		--accent: var(--color-lakebed-100);
		--accent-foreground: var(--color-lakebed-950);
		--popover: white;
		--card: white;
		--background: white;
		--secondary: var(--color-granite-100);
		--mid: var(--color-granite-800);
		--muted-foreground: var(--mid);
		font-family: var(--font-sans);
	}
	:global(.admin-page-content h1) {
		letter-spacing: -0.025em;
		overflow-wrap: anywhere;
	}
	/* Use the same spacing for settings, directory and import panels. */
	.admin-page-content {
		--panel-inset: clamp(0.75rem, 2vw, 1rem);
	}
	.admin-page-content :global([data-slot='card']) {
		min-width: 0;
		border-radius: 0.625rem;
		box-shadow: none;
		overflow-wrap: anywhere;
	}
	.admin-page-content :global([data-slot='card'].gap-6) {
		gap: var(--panel-inset);
	}
	.admin-page-content :global([data-slot='card'].pb-6) {
		padding-bottom: var(--panel-inset);
	}
	.admin-page-content :global([data-slot='card-header'].pt-6) {
		padding-top: var(--panel-inset);
	}
	.admin-page-content :global(:is([data-slot='card-header'], [data-slot='card-content']).px-6) {
		padding-inline: var(--panel-inset);
	}
	.admin-page-content :global([data-slot='card-title']) {
		font-size: 0.9375rem;
		line-height: 1.35;
	}
	.admin-page-content :global(:is(input, select, textarea, button, a, summary):focus-visible) {
		scroll-margin-block: 6rem;
	}
	/* Room for a finger around a short link, without moving anything. */
	@media (pointer: coarse) {
		.admin-page-content
			:global(
				:is(.text-link, .report-table a, [data-admin-page-header] a):not(
					[data-slot='button'],
					[class*='min-h-']
				)
			) {
			margin-block: -0.5rem;
			padding-block: 0.5rem;
		}
	}
	@media (min-width: 64rem) {
		:global(#listing-editor[data-focused]) {
			--format-top: 3rem;
		}
		:global(
			[data-slot='sidebar-wrapper']:has(#listing-editor[data-focused]) > [data-slot='sidebar']
		),
		:global(#admin-main:has(#listing-editor[data-focused]) .admin-bar) {
			display: none;
		}
	}

	:global(
		.admin-page-content
			> :first-child:not([data-admin-page-header]):not(:has(> [data-admin-page-header])):not(
				[class*='pt-']
			):not([class*='py-'])
	) {
		padding-top: 1rem;
	}

	.admin-page-content :global(table.stacked-rows td) {
		white-space: normal;
		overflow-wrap: anywhere;
	}
	@media (max-width: 64rem) {
		.admin-page-content :global(.stacked-rows :is(tbody, td)),
		.admin-page-content :global(table.stacked-rows) {
			display: block;
		}
		.admin-page-content :global(.stacked-rows thead) {
			display: none;
		}
		.admin-page-content :global(.stacked-rows tr) {
			display: grid;
			grid-template-columns: auto minmax(0, 1fr);
			gap: 0.25rem 0.5rem;
			padding: 0.625rem 0;
		}
		.admin-page-content :global(.stacked-rows td) {
			padding: 0;
			grid-column: 2;
		}
		.admin-page-content :global(.stacked-rows td:first-child) {
			grid-column: 1;
			grid-row: 1 / span 3;
		}
		.admin-page-content :global(.stacked-rows td:last-child > span) {
			justify-content: start;
		}
	}

	.admin-page-content :global([data-slot='table-container']:has(.report-table)) {
		container-type: inline-size;
	}
	.admin-page-content :global(.report-table :is(td, th)) {
		white-space: normal;
		overflow-wrap: break-word;
	}
	@container (max-width:42rem) {
		.admin-page-content :global(table.report-table),
		.admin-page-content :global(.report-table tbody) {
			display: block;
		}
		.admin-page-content :global(.report-table thead) {
			position: absolute;
			clip-path: inset(50%);
			width: 1px;
			height: 1px;
			overflow: hidden;
		}
		.admin-page-content :global(.report-table tr) {
			display: block;
			padding: 0.5rem 0.75rem;
		}
		.admin-page-content :global(.report-table td[data-label]) {
			display: grid;
			grid-template-columns: minmax(5.5rem, 33%) minmax(0, 1fr);
			max-width: none;
			align-items: baseline;
			gap: 0.75rem;
			padding: 0.1875rem 0;
			font-size: 0.8125rem;
		}
		.admin-page-content :global(.report-table td[data-label]::before) {
			content: attr(data-label);
			color: var(--mid);
			font-size: 0.75rem;
			font-weight: 500;
		}
		.admin-page-content :global(.report-table td[colspan]) {
			display: block;
			height: auto;
			padding: 0.5rem;
		}
	}
</style>
