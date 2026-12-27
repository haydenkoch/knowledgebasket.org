<script lang="ts">
	import { page } from '$app/stores';
	import { resolve } from '$app/paths';

	let { data, children } = $props();
	let navElement = $state<HTMLElement>();
	const organization = $derived(data.organization);

	const links = $derived(
		(
			[
				{ href: `/orgs/${organization.slug}`, label: 'Overview', show: true },
				{ href: `/orgs/${organization.slug}/settings`, label: 'Settings', show: data.can.settings },
				{ href: `/orgs/${organization.slug}/team`, label: 'Team', show: data.can.team },
				{ href: `/orgs/${organization.slug}/events`, label: 'Events', show: true },
				{ href: `/orgs/${organization.slug}/jobs`, label: 'Jobs', show: true },
				{ href: `/orgs/${organization.slug}/resources`, label: 'Resources', show: true }
			] as const
		).filter((link) => link.show)
	);
	const intro = $derived.by(() => {
		const abilities = [
			'submit listings',
			data.can.team ? 'manage your team' : '',
			data.can.settings ? 'edit your public profile' : ''
		].filter(Boolean);
		return `You are an ${data.membership.role} here. You can ${new Intl.ListFormat('en-US').format(abilities)}.`;
	});
	const currentLink = $derived(links.find((link) => isActive(link.href)) ?? links[0]);

	function isActive(href: string) {
		if (href === `/orgs/${organization.slug}`) return $page.url.pathname === href;
		return $page.url.pathname === href || $page.url.pathname.startsWith(href + '/');
	}

	// On a phone the links scroll sideways: keep the current one in view.
	$effect(() => {
		void $page.url.pathname;
		const active = navElement?.querySelector<HTMLElement>('[aria-current="page"]');
		if (navElement && active) {
			navElement.scrollLeft = active.offsetLeft - (navElement.clientWidth - active.clientWidth) / 2;
		}
	});
</script>

<svelte:head>
	<title>{currentLink.label} | {organization.name} | Knowledge Basket</title>
	<meta name="robots" content="noindex,nofollow" />
</svelte:head>

<section class="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6 lg:py-12">
	<div class="space-y-3">
		<h1 class="font-serif text-3xl leading-tight font-semibold text-[var(--navy)] sm:text-4xl">
			{organization.name}
		</h1>
		<p class="max-w-prose text-base text-[var(--mid)]">
			{intro}
		</p>
	</div>

	<nav
		bind:this={navElement}
		class="-mx-4 flex gap-1 overflow-x-auto border-b border-[var(--rule)] px-4 pb-3 sm:mx-0 sm:px-0"
		aria-label="Organization workspace"
	>
		{#each links as link (link.href)}
			<a
				href={resolve(link.href)}
				aria-current={isActive(link.href) ? 'page' : undefined}
				class={`flex min-h-9 shrink-0 items-center rounded-md px-3 text-[15px] leading-none text-[var(--navy)] no-underline transition-colors hover:no-underline ${
					isActive(link.href)
						? 'bg-[var(--color-alpine-snow-200)] font-semibold'
						: 'hover:bg-[var(--color-alpine-snow-100)]'
				}`}
			>
				{link.label}
			</a>
		{/each}
	</nav>

	{@render children()}
</section>
