<script lang="ts">
	import { resolve } from '$app/paths';
	import './layout.css';
	import sansFontUrl from '$lib/assets/fonts/kb-sans-latin-normal.woff2';
	import { coilPaths } from '$lib/data/kb';
	import * as Sentry from '@sentry/sveltekit';
	import { browser } from '$app/environment';
	import { page } from '$app/stores';
	import { identifyAnalyticsUser, resetAnalyticsUser } from '$lib/insights/provider.client';
	import KbHeader from '$lib/components/organisms/KbHeader.svelte';
	import KbPublicNavSidebar from '$lib/components/organisms/KbPublicNavSidebar.svelte';
	import ConsentManager from '$lib/components/organisms/ConsentManager.svelte';
	import KbActionDock from '$lib/components/organisms/KbActionDock.svelte';
	import PublicCommandPalette from '$lib/components/organisms/PublicCommandPalette.svelte';
	import Search from '@lucide/svelte/icons/search';
	import * as Sidebar from '$lib/components/ui/sidebar/index.js';
	import * as Tooltip from '$lib/components/ui/tooltip/index.js';

	let { data, children } = $props();
	let publicNavOpen = $state(false);

	const isAdmin = $derived($page.url.pathname.startsWith('/admin'));
	const isAuth = $derived($page.url.pathname.startsWith('/auth'));
	const isHome = $derived($page.url.pathname === '/');
	const isSearch = $derived($page.url.pathname === '/search');
	const hasMobileBrowseBar = $derived(
		Object.values(coilPaths).some((segment) => $page.url.pathname === `/${segment}`)
	);
	const preview = $derived.by(() => {
		if (!['admin', 'moderator'].includes(data.user?.role ?? '')) return null;
		const section = Object.values(coilPaths).find(
			(name) => name === $page.url.pathname.split('/')[1]
		);
		const item = $page.data.event ?? $page.data.item;
		if (!item?.id || !section) return null;
		// Staff can open a listing the public cannot, so say so however they got here.
		const status = item.status ?? 'published';
		const visible =
			status === 'published' || (['cancelled', 'closed'].includes(status) && item.publishedAt);
		if (visible && $page.url.searchParams.get('preview') !== '1') return null;
		return {
			status: visible ? status : 'only staff can see this page',
			href: `/admin/${section}/${item.id}` as const
		};
	});

	function openGlobalSearch() {
		if (isHome) {
			window.dispatchEvent(new CustomEvent('kb:focus-home-search'));
		} else {
			window.dispatchEvent(new CustomEvent('kb:open-global-search'));
		}
	}

	$effect(() => {
		if (!browser) return;

		const user = data.user;

		if (user?.id) {
			const email = user.email?.trim() || undefined;
			const role = user.role?.trim() || undefined;

			Sentry.setUser({ id: user.id });
			identifyAnalyticsUser(user.id, {
				email: email ?? null,
				role: role ?? null
			});
			return;
		}

		Sentry.setUser(null);
		resetAnalyticsUser();
	});
</script>

<svelte:head>
	<link rel="preload" href={sansFontUrl} as="font" type="font/woff2" crossorigin="anonymous" />
	{#if data.brandFaviconUrl}
		<link rel="icon" href={data.brandFaviconUrl} />
	{:else}
		<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
		<link rel="icon" type="image/x-icon" href="/favicon.ico" />
		<link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png" />
		<link rel="icon" type="image/png" sizes="512x512" href="/icon-512.png" />
	{/if}
	<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
	<link rel="manifest" href="/manifest.webmanifest" />
	<meta name="theme-color" content="#132533" />
	<link rel="dns-prefetch" href="//use.typekit.net" />
	<link rel="dns-prefetch" href="//p.typekit.net" />
	<!-- Browsers fetch fonts over a separate crossorigin connection, and stylesheets over a plain one. -->
	<link rel="preconnect" href="https://use.typekit.net" crossorigin="anonymous" />
	<link rel="preconnect" href="https://p.typekit.net" />
	<link rel="stylesheet" href="https://use.typekit.net/fkv3aem.css" />
	<noscript>
		<link rel="stylesheet" href="https://use.typekit.net/fkv3aem.css" />
	</noscript>
</svelte:head>

{#if isAdmin || isAuth}
	<!-- A public page keeps showing for a moment after its address changes to one of these. -->
	<Tooltip.Provider delayDuration={0}>{@render children()}</Tooltip.Provider>
{:else}
	<Sidebar.Provider bind:open={publicNavOpen} remember={false} class="block min-h-screen">
		<KbPublicNavSidebar logoUrl={data.brandLogoUrl} user={data.user} />
		<div class="flex min-h-screen w-full flex-col">
			<nav aria-label="Skip links">
				<a href="#main" class="skip-link">Skip to main content</a>
			</nav>
			<svelte:boundary onerror={(e) => console.error('KbHeader error:', e)}>
				<KbHeader logoUrl={data.brandLogoUrl} user={data.user} />
			</svelte:boundary>
			<main
				id="main"
				tabindex="-1"
				class="min-h-screen bg-[var(--background)] text-[var(--foreground)] outline-none"
			>
				{#if preview}
					<div class="flex items-center justify-between gap-3 bg-muted px-5 py-3 text-sm">
						<span><span class="font-semibold">Staff preview:</span> {preview.status}</span>
						<a href={resolve(preview.href)} class="font-semibold text-link hover:text-primary"
							>Open in editor</a
						>
					</div>
				{/if}
				{@render children()}
			</main>
			{#if !isHome && !isSearch && !publicNavOpen && !hasMobileBrowseBar && !$page.url.pathname.endsWith('/submit')}
				<button
					type="button"
					class="fixed left-4 z-40 flex min-h-9 items-center gap-2 rounded-[var(--radius)] border border-[var(--input)] bg-[var(--card)] px-3 text-sm font-semibold text-[var(--navy)] shadow-[0_2px_8px_rgb(23_38_71/14%)] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[var(--navy)] md:hidden"
					style="bottom: calc(1rem + env(safe-area-inset-bottom, 0px) + var(--kb-consent-banner-offset, 0px));"
					onclick={openGlobalSearch}
				>
					<Search class="size-4" aria-hidden="true" />
					Search
				</button>
			{/if}
			<ConsentManager />
			<KbActionDock />
			<PublicCommandPalette />
		</div>
	</Sidebar.Provider>
{/if}
