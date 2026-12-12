<script lang="ts">
	import type { CoilKey } from '$lib/data/kb';
	import { page } from '$app/state';
	import { coilLabels } from '$lib/data/kb';
	import type { useBrowseFilters } from '$lib/hooks/use-browse-filters.svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import type { Snippet } from 'svelte';
	import CoilTheme from '$lib/components/organisms/CoilTheme.svelte';
	import MobilePeekPanel from '$lib/components/organisms/MobilePeekPanel.svelte';
	import { useSidebar } from '$lib/components/ui/sidebar/index.js';

	interface Props {
		coil: Exclude<CoilKey, 'events'>;
		filters: ReturnType<typeof useBrowseFilters>;
		sidebar: Snippet<[boolean]>;
		toolbar?: Snippet;
		children: Snippet;
	}

	let { coil, filters, sidebar, toolbar, children }: Props = $props();
	let mobileFiltersExpanded = $state(false);
	const nouns = {
		jobs: ['job', 'jobs'],
		funding: ['opportunity', 'opportunities'],
		redpages: ['listing', 'listings'],
		toolbox: ['resource', 'resources']
	};
	const { page: current, totalPages, total } = $derived(filters.pagination);
	const pages = $derived(
		[...new Set([1, current - 1, current, current + 1, totalPages])]
			.filter((n) => n > 0 && n <= totalPages)
			.sort((a, b) => a - b)
	);

	function pageHref(next: number) {
		const url = new URL(page.url);
		if (next === 1) url.searchParams.delete('page');
		else url.searchParams.set('page', String(next));
		return url.pathname + url.search;
	}

	const publicSidebar = useSidebar();

	$effect(() => {
		if (publicSidebar.openMobile) mobileFiltersExpanded = false;
	});

	function collapseMobileFilters() {
		mobileFiltersExpanded = false;
	}
</script>

<CoilTheme {coil}>
	<div
		class="coil-layout flex w-full flex-col flex-nowrap md:flex-row"
		style="min-height: calc(100dvh - 144px)"
		role="presentation"
	>
		<div
			class="coil-layout__left order-1 hidden w-full flex-none overflow-hidden overflow-y-auto border-b border-[var(--rule)] bg-[var(--color-alpine-50,#fafaf8)] p-3 md:block md:w-[272px] md:border-r md:border-b-0 md:px-3 md:py-5"
		>
			{@render sidebar(false)}
		</div>
		<section
			aria-label={`${coilLabels[coil]} results`}
			class="coil-layout__main order-2 min-w-0 flex-1 p-4 md:p-6 md:pl-7"
			style="padding-bottom: calc(7rem + var(--kb-consent-banner-offset, 0px));"
		>
			<div class="mb-5 space-y-4 border-b border-[var(--rule)] pb-4">
				<p class="text-sm text-[var(--muted-foreground)]" role="status">
					<strong class="text-[var(--dark)]">{total.toLocaleString()}</strong>
					{nouns[coil][total === 1 ? 0 : 1]}
				</p>
				{@render toolbar?.()}
			</div>
			{#if total}
				{@render children()}
			{:else}
				<div class="py-12 text-center">
					<p class="mb-4 font-serif text-lg font-semibold">No {nouns[coil][1]} found</p>
					{#if filters.activeCount > 0}
						<Button variant="outline" onclick={filters.clearFilters}>Clear all filters</Button>
					{/if}
				</div>
			{/if}
			{#if totalPages > 1}
				<nav class="flex flex-wrap items-center justify-center gap-1 pt-6" aria-label="Pagination">
					<Button
						variant="ghost"
						href={current > 1 ? pageHref(current - 1) : undefined}
						disabled={current === 1}
						aria-label="Go to previous page">Previous</Button
					>
					{#each pages as number, index (number)}
						{#if index && number > pages[index - 1] + 1}
							<span class="px-2 text-sm" aria-hidden="true">…</span>
						{/if}
						<Button
							variant={number === current ? 'outline' : 'ghost'}
							size="icon-sm"
							href={pageHref(number)}
							aria-label={`Go to page ${number}`}
							aria-current={number === current ? 'page' : undefined}>{number}</Button
						>
					{/each}
					<Button
						variant="ghost"
						href={current < totalPages ? pageHref(current + 1) : undefined}
						disabled={current === totalPages}
						aria-label="Go to next page">Next</Button
					>
				</nav>
			{/if}
		</section>
	</div>

	{#if mobileFiltersExpanded && !publicSidebar.openMobile}
		<button
			type="button"
			class="kb-public-browse-shell__mobile-overlay md:hidden"
			onclick={collapseMobileFilters}
			aria-label="Collapse filters"
		></button>
	{/if}
	<MobilePeekPanel
		bind:expanded={mobileFiltersExpanded}
		peekHeight={70}
		class="kb-public-browse-shell__mobile-panel md:hidden {publicSidebar.openMobile
			? 'kb-public-browse-shell__mobile-panel--behind-nav'
			: ''}"
	>
		{@render sidebar(true)}
	</MobilePeekPanel>
</CoilTheme>

<style>
	:global(.kb-public-browse-shell__mobile-overlay) {
		position: fixed;
		inset: 0;
		z-index: 40;
		border: none;
		background: rgba(15, 23, 42, 0.18);
	}

	:global(.kb-public-browse-shell__mobile-panel--behind-nav.mobile-peek-panel) {
		z-index: 39;
	}
</style>
