<script lang="ts">
	import type { CoilKey } from '$lib/data/kb';
	import { page } from '$app/state';
	import { coilLabels } from '$lib/data/kb';
	import type { useBrowseFilters } from '$lib/hooks/use-browse-filters.svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import type { Snippet } from 'svelte';
	import CoilTheme from '$lib/components/organisms/CoilTheme.svelte';
	import MobilePeekPanel from '$lib/components/organisms/MobilePeekPanel.svelte';
	import { useSidebar } from '$lib/components/ui/sidebar/index.js';

	interface Props {
		coil: Exclude<CoilKey, 'events'>;
		filters: ReturnType<typeof useBrowseFilters>;
		sidebar: Snippet<[boolean]>;
		toolbar?: Snippet;
		/** Shows the sort links; the list's own order when the address names none. */
		defaultSort?: 'date' | 'recent';
		children: Snippet;
	}

	let { coil, filters, sidebar, toolbar, defaultSort, children }: Props = $props();
	let mobileFiltersExpanded = $state(false);
	const nouns = {
		jobs: ['job', 'jobs'],
		funding: ['opportunity', 'opportunities'],
		redpages: ['listing', 'listings'],
		toolbox: ['resource', 'resources']
	};
	const { page: current, totalPages, total } = $derived(filters.pagination);
	const searchedFor = $derived(page.url.searchParams.get('q')?.trim() ?? '');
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

	const sorts = [
		['date', 'Deadline'],
		['recent', 'Recently updated'],
		['title', 'A to Z']
	];

	function sortHref(sort: string) {
		const url = new URL(page.url);
		url.searchParams.delete('page');
		if (sort === defaultSort) url.searchParams.delete('sort');
		else url.searchParams.set('sort', sort);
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
		<!-- The panel scrolls on short screens, so the keyboard must be able to reach it. -->
		<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
		<div
			role="region"
			aria-label="Filters"
			tabindex="0"
			class="coil-layout__left order-1 hidden w-full flex-none overflow-hidden overflow-y-auto border-b border-[var(--rule)] bg-[var(--card)] p-3 md:block md:w-[272px] md:border-r md:border-b-0 md:p-5 lg:w-[296px]"
		>
			{@render sidebar(false)}
		</div>
		<section
			aria-label={`${coilLabels[coil]} results`}
			class="coil-layout__main order-2 min-w-0 flex-1 p-4 md:p-5 lg:px-7"
			style="padding-bottom: calc(7rem + var(--kb-consent-banner-offset, 0px));"
		>
			<div
				class="mb-5 flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-[var(--rule)] pb-4"
			>
				<div class="mr-auto flex flex-wrap items-center gap-x-4 gap-y-1">
					<p class="kb-result-summary" role="status" aria-atomic="true">
						{total.toLocaleString()}
						{nouns[coil][total === 1 ? 0 : 1]}
						{#if searchedFor}
							<span class="font-normal text-[var(--mid)]">for “{searchedFor}”</span>
						{/if}
					</p>
					{#if filters.activeCount > 0}
						<button
							type="button"
							class="text-sm font-semibold text-link hover:text-primary md:hidden"
							onclick={filters.clearFilters}
						>
							Clear {filters.activeCount}
							{filters.activeCount === 1 ? 'filter' : 'filters'}
						</button>
					{/if}
				</div>
				{#if defaultSort}
					<nav class="flex flex-wrap items-center gap-1" aria-label={`Sort ${nouns[coil][1]}`}>
						<span class="mr-1 text-sm text-[var(--mid)] max-sm:sr-only">Sort by</span>
						{#each sorts as [sort, label] (sort)}
							<a
								href={sortHref(sort)}
								data-sveltekit-keepfocus
								data-sveltekit-noscroll
								data-sveltekit-replacestate
								aria-current={filters.sort === sort ? 'true' : undefined}
								class="inline-flex min-h-8 items-center rounded-md px-2.5 text-sm font-medium no-underline transition-colors hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--navy)]"
								class:bg-primary={filters.sort === sort}
								class:text-primary-foreground={filters.sort === sort}
								class:text-muted-foreground={filters.sort !== sort}
								class:hover:bg-muted={filters.sort !== sort}
							>
								{label}
							</a>
						{/each}
					</nav>
				{/if}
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
						aria-label="Go to previous page"
					>
						<ChevronLeft />
						<span class="max-sm:hidden">Previous</span>
					</Button>
					{#each pages as number, index (number)}
						{#if index && number > pages[index - 1] + 1}
							<span class="px-2 text-sm" aria-hidden="true">…</span>
						{/if}
						<Button
							variant={number === current ? 'outline' : 'ghost'}
							size="icon"
							href={pageHref(number)}
							aria-label={`Go to page ${number}`}
							aria-current={number === current ? 'page' : undefined}>{number}</Button
						>
					{/each}
					<Button
						variant="ghost"
						href={current < totalPages ? pageHref(current + 1) : undefined}
						disabled={current === totalPages}
						aria-label="Go to next page"
					>
						<span class="max-sm:hidden">Next</span>
						<ChevronRight />
					</Button>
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
