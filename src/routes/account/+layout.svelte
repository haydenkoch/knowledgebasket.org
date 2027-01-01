<script lang="ts">
	import { page } from '$app/stores';
	import type { Pathname } from '$app/types';
	import { resolve } from '$app/paths';
	import * as Avatar from '$lib/components/ui/avatar/index.js';

	let { data, children } = $props();

	type NavItem = {
		href: Extract<Pathname, `/account${string}`>;
		label: string;
		desc: string;
	};

	const links: NavItem[] = [
		{
			href: '/account',
			label: 'Overview',
			desc: 'Your profile, organizations and activity.'
		},
		{
			href: '/account/saved',
			label: 'Saved',
			desc: 'Events, jobs, funding and other listings you bookmarked.'
		},
		{
			href: '/account/following',
			label: 'Following',
			desc: 'Organizations whose news and events you follow.'
		},
		{
			href: '/account/notifications',
			label: 'Notifications',
			desc: 'What we tell you about, and recent alerts.'
		},
		{
			href: '/account/organizations',
			label: 'Organizations',
			desc: 'Organizations you manage and claims you have made.'
		},
		{
			href: '/account/calendar',
			label: 'Calendar feed',
			desc: 'See events from organizations you follow, and events you saved, in your own calendar app.'
		},
		{
			href: '/account/settings',
			label: 'Account settings',
			desc: 'Change your email, password and active sessions.'
		},
		{
			href: '/account/privacy',
			label: 'Privacy & data',
			desc: 'Download, correct or delete your data.'
		}
	];

	function isActive(href: string): boolean {
		const p = $page.url.pathname;
		if (href === '/account') return p === '/account';
		return p === href || p.startsWith(href + '/');
	}

	const currentLink = $derived(links.find((l) => isActive(l.href)) ?? links[0]);

	const userImage = $derived((data.user as { image?: string | null })?.image ?? null);
	const name = $derived(data.user?.name || data.user?.email?.split('@')[0] || 'Account');
	const email = $derived(data.user?.email ?? '');
	const initial = $derived(name.charAt(0).toUpperCase());
	let navElement = $state<HTMLElement>();

	// On a phone the links scroll sideways: keep the current one in view.
	$effect(() => {
		void $page.url.pathname;
		const active = navElement?.querySelector<HTMLElement>('[aria-current="page"]');
		if (navElement && active) {
			navElement.scrollLeft = active.offsetLeft - (navElement.clientWidth - active.clientWidth) / 2;
		}
	});

	const role = $derived(((data.user as { role?: string })?.role ?? 'contributor') as string);
	const isStaff = $derived(role === 'admin' || role === 'moderator');
</script>

<svelte:head>
	<title>{currentLink.label} | Knowledge Basket</title>
	<meta name="robots" content="noindex,nofollow" />
</svelte:head>

<!-- On a phone the floating Search button and the cookie question need room below the last control. -->
<div
	class="kb-account mx-auto w-full max-w-6xl px-4 py-8 max-md:pb-[calc(5rem+var(--kb-consent-banner-offset,0px))] sm:px-6 lg:py-12"
>
	<div class="flex items-center gap-4 border-b border-[var(--rule)] pb-6">
		<Avatar.Root class="size-14 border border-[var(--rule)]">
			{#if userImage}
				<Avatar.Image src={userImage} alt="" class="object-cover" />
			{/if}
			<Avatar.Fallback class="bg-muted text-xl leading-none font-semibold">
				{initial}
			</Avatar.Fallback>
		</Avatar.Root>
		<div class="min-w-0 flex-1">
			<h1 class="truncate font-sans text-lg leading-snug font-semibold text-[var(--navy)]">
				{name}
			</h1>
			<div class="mt-0.5 flex flex-wrap gap-x-4 text-base leading-snug text-[var(--mid)]">
				<span class="truncate">{email}</span>
				{#if isStaff}
					<a href={resolve('/admin')} class="kb-text-link">Admin console</a>
				{/if}
			</div>
		</div>
	</div>

	<div class="grid gap-8 pt-6 lg:grid-cols-[12rem_minmax(0,45rem)] lg:gap-14 lg:pt-8">
		<nav
			bind:this={navElement}
			class="-mx-4 overflow-x-auto px-4 sm:-mx-6 sm:px-6 lg:sticky lg:top-20 lg:mx-0 lg:self-start lg:overflow-visible lg:px-0"
			aria-label="Account"
		>
			<ul class="flex w-max list-none gap-1 p-0 lg:w-auto lg:flex-col">
				{#each links as link (link.href)}
					<li class="shrink-0">
						<a
							href={resolve(link.href)}
							class={`flex min-h-9 items-center rounded-md px-3 text-[15px] leading-none text-[var(--navy)] no-underline transition-colors ${
								isActive(link.href)
									? 'bg-[var(--color-alpine-snow-200)] font-semibold'
									: 'hover:bg-[var(--color-alpine-snow-100)]'
							}`}
							aria-current={isActive(link.href) ? 'page' : undefined}
						>
							{link.label}
						</a>
					</li>
				{/each}
			</ul>
		</nav>

		<section class="min-w-0" aria-labelledby="account-section-heading">
			<header class="mb-8">
				<h2
					id="account-section-heading"
					class="font-serif text-3xl leading-tight font-semibold text-[var(--navy)]"
				>
					{currentLink.label}
				</h2>
				<p class="mt-2 text-base text-[var(--mid)]">{currentLink.desc}</p>
			</header>
			<div class="flex flex-col gap-8">
				{@render children()}
			</div>
		</section>
	</div>
</div>

<style>
	/* Account pages are plain ruled sections, so the shared Card drops its box here. */
	.kb-account :global([data-slot='card']) {
		gap: 1.25rem;
		padding: 0;
		border: 0;
		border-radius: 0;
		background: none;
		box-shadow: none;
	}

	.kb-account :global([data-slot='card'] + [data-slot='card']) {
		padding-top: 2rem;
		border-top: 1px solid var(--rule);
	}

	.kb-account :global([data-slot='card-header']),
	.kb-account :global([data-slot='card-content']) {
		padding: 0;
	}

	.kb-account :global([data-slot='card-title']) {
		font-family: var(--font-serif);
		font-size: 1.25rem;
		line-height: 1.3;
		color: var(--navy);
	}

	.kb-account :global([data-slot='card-description']) {
		font-size: 1rem;
		line-height: 1.5;
		color: var(--mid);
	}
</style>
