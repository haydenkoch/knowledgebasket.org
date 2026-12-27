<script lang="ts">
	import { browser } from '$app/environment';
	import SeoHead from '$lib/components/SeoHead.svelte';
	import { trackSearchPerformed, trackSearchResultClicked } from '$lib/insights/events';
	import type { SearchFacetGroup, SearchIndexScope } from '$lib/server/search-contracts';
	import { Alert, AlertDescription, AlertTitle } from '$lib/components/ui/alert/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { SEARCH_SCOPE_LABELS } from '$lib/search/search-constants';
	import { publicSearchPresets } from '$lib/search/public-search-presets';

	import Search from '@lucide/svelte/icons/search';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import X from '@lucide/svelte/icons/x';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import { formatDisplayDate } from '$lib/utils/display';
	import { buildOgImagePath } from '$lib/seo/metadata';

	let { data } = $props();
	let filtersOpen = $state(false);
	let lastTrackedSearchSignature = $state('');

	const search = $derived(data.search);
	const query = $derived(search.query ?? '');
	const origin = $derived((data.seoOrigin ?? data.origin ?? '') as string);
	const hasStructuredSearch = $derived(
		search.request.scope !== 'all' ||
			Boolean(search.request.dateFrom) ||
			Boolean(search.request.dateTo) ||
			search.facets.some((facet) => facet.buckets.some((bucket) => bucket.active))
	);
	const hasActiveQuery = $derived(query.length >= 2 || hasStructuredSearch);
	const hasDateFilter = $derived(
		Boolean(search.request.dateFrom) || Boolean(search.request.dateTo)
	);
	/** Facets excluding "Content Areas" since scope tabs handle that */
	const refinementFacets = $derived(
		search.facets.filter((f) => f.key !== 'scope' && f.key !== 'contentArea')
	);
	const activeFilterCount = $derived(
		(hasDateFilter ? 1 : 0) +
			refinementFacets.reduce((n, f) => n + f.buckets.filter((b) => b.active).length, 0)
	);

	const sorts = [
		['relevance', 'Best match'],
		['date', 'Date'],
		['recent', 'Newest'],
		['title', 'A to Z']
	] as const;
	const dateRangeLabel = $derived.by(() => {
		const { dateFrom, dateTo } = search.request;
		if (dateFrom && dateTo) return `${formatDisplayDate(dateFrom)} to ${formatDisplayDate(dateTo)}`;
		return dateFrom
			? `From ${formatDisplayDate(dateFrom)}`
			: `Until ${formatDisplayDate(dateTo ?? '')}`;
	});

	/* ── url builders ──────────────────────────────────────── */
	function buildBaseParams(options: { excludeFacetKey?: string; includeFilters?: boolean } = {}) {
		const params = new URLSearchParams();
		if (query) params.set('q', query);
		if (search.request.scope !== 'all') params.set('coil', search.request.scope);
		if (search.request.sort !== 'relevance') params.set('sort', search.request.sort);
		if (search.request.dateFrom) params.set('from', search.request.dateFrom);
		if (search.request.dateTo) params.set('to', search.request.dateTo);
		if (options.includeFilters !== false) {
			for (const facet of search.facets) {
				if (facet.key === options.excludeFacetKey) continue;
				for (const bucket of facet.buckets) {
					if (bucket.active) params.append(facet.key, bucket.value);
				}
			}
		}
		return params;
	}

	function scopeHref(scope: string) {
		const params = buildBaseParams({ includeFilters: false });
		params.delete('coil');
		if (scope !== 'all') params.set('coil', scope);
		return `/search${params.toString() ? `?${params.toString()}` : ''}`;
	}

	function pageHref(page: number) {
		const params = buildBaseParams();
		if (page > 1) params.set('page', String(page));
		return '/search?' + params.toString();
	}
	function toggleFacetHref(facet: SearchFacetGroup, value: string) {
		const params = buildBaseParams({ excludeFacetKey: facet.key });
		const activeValues = new Set(
			facet.buckets.filter((bucket) => bucket.active).map((bucket) => bucket.value)
		);
		if (activeValues.has(value)) activeValues.delete(value);
		else activeValues.add(value);
		for (const active of activeValues) params.append(facet.key, active);
		return `/search?${params.toString()}`;
	}

	function sortHref(sort: string) {
		const params = buildBaseParams();
		if (sort === 'relevance') params.delete('sort');
		else params.set('sort', sort);
		return `/search?${params.toString()}`;
	}

	function withoutDatesHref() {
		const params = buildBaseParams();
		params.delete('from');
		params.delete('to');
		return `/search?${params.toString()}`;
	}
	function clearFiltersHref() {
		const params = buildBaseParams({ includeFilters: false });
		params.delete('from');
		params.delete('to');
		return `/search?${params.toString()}`;
	}
	const chipClass =
		'inline-flex min-h-8 items-center gap-1.5 rounded-md bg-[var(--sand)] px-2.5 text-sm font-medium text-[var(--navy)] transition-colors hover:text-link';

	function trackResultClick(item: {
		id: string;
		scope: SearchIndexScope;
		kind: string;
		slug?: string;
		href: string;
	}) {
		const position =
			search.results.findIndex((result) => result.id === item.id && result.scope === item.scope) +
			1;

		trackSearchResultClicked({
			surface: 'global',
			query,
			scope: search.request.scope as 'all' | 'events' | 'funding' | 'redpages' | 'jobs' | 'toolbox',
			resultScope: item.scope,
			resultKind: item.kind,
			resultSlug: item.slug ?? item.id,
			href: item.href,
			position
		});
	}

	$effect(() => {
		if (!browser) return;
		if (!hasActiveQuery) {
			lastTrackedSearchSignature = '';
			return;
		}

		const signature = [
			query,
			search.request.scope,
			search.pagination.total,
			search.request.sort,
			activeFilterCount,
			search.resultSource,
			search.experience.degraded ? '1' : '0'
		].join('|');

		if (lastTrackedSearchSignature === signature) return;
		lastTrackedSearchSignature = signature;

		trackSearchPerformed({
			surface: 'global',
			query,
			scope: search.request.scope as 'all' | 'events' | 'funding' | 'redpages' | 'jobs' | 'toolbox',
			resultCount: search.pagination.total,
			sort: search.request.sort,
			hasFilters: activeFilterCount > 0,
			resultSource: search.resultSource,
			isDegraded: search.experience.degraded
		});
	});
</script>

<SeoHead
	{origin}
	pathname="/search"
	title={query ? `Search results for "${query}" | Knowledge Basket` : 'Search | Knowledge Basket'}
	description={query
		? `Search Knowledge Basket for ${query}. Browse matching events, funding opportunities, Red Pages listings, jobs, and toolbox resources.`
		: 'Search Knowledge Basket across events, funding, Red Pages, jobs, and toolbox resources.'}
	robotsMode="noindex-follow"
	ogImage={buildOgImagePath({
		title: query ? `Search: ${query}` : 'Search Knowledge Basket',
		eyebrow: 'Global search',
		theme: 'site',
		meta: 'Events, funding, Red Pages, jobs, and toolbox resources'
	})}
	ogImageAlt="Knowledge Basket search social preview"
/>

{#snippet preservedState()}
	{#if search.request.scope !== 'all'}
		<input type="hidden" name="coil" value={search.request.scope} />
	{/if}
	{#if search.request.sort !== 'relevance'}
		<input type="hidden" name="sort" value={search.request.sort} />
	{/if}
	{#each search.facets as facet}
		{#each facet.buckets.filter((b) => b.active) as bucket}
			<input type="hidden" name={facet.key} value={bucket.value} />
		{/each}
	{/each}
{/snippet}

<section class="kb-detail-wrap pt-8! sm:pt-10!">
	<h1 class="font-display mb-5 text-2xl font-bold text-[var(--navy)] sm:text-3xl">
		{#if hasActiveQuery}
			{query ? `Search results for “${query}”` : 'Search results'}
		{:else}
			Search Knowledge Basket
		{/if}
	</h1>

	<form action="/search" method="GET" class="mb-8">
		<div
			class="flex items-center gap-3 rounded-lg border border-[var(--rule)] bg-white py-1.5 pr-1.5 pl-4 focus-within:border-[var(--navy)] focus-within:outline-2 focus-within:outline-[var(--navy)]"
		>
			<Search class="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
			<input
				id="search-q"
				type="search"
				name="q"
				value={query}
				aria-label="Search Knowledge Basket"
				placeholder="Events, funding, businesses, jobs, and resources"
				class="h-9 w-full min-w-0 bg-transparent text-base text-ellipsis focus:outline-none"
			/>
			{@render preservedState()}
			{#if search.request.dateFrom}
				<input type="hidden" name="from" value={search.request.dateFrom} />
			{/if}
			{#if search.request.dateTo}
				<input type="hidden" name="to" value={search.request.dateTo} />
			{/if}
			<Button type="submit" class="shrink-0">Search</Button>
		</div>
	</form>

	{#if search.readiness.state !== 'ready'}
		<Alert class="mb-6 border-amber-300 bg-amber-50 text-amber-950">
			<AlertTitle>Some search results may be missing</AlertTitle>
			<AlertDescription>Try again in a few minutes or browse a section directly.</AlertDescription>
		</Alert>
	{/if}

	{#if !hasActiveQuery}
		<h2 class="kb-detail-heading">Browse by section</h2>
		<div class="border-b border-[var(--rule)]">
			{#each publicSearchPresets() as preset (preset.scope)}
				<section
					class="grid gap-x-10 gap-y-3 border-t border-[var(--rule)] py-5 md:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]"
				>
					<div>
						<h3 class="font-serif text-lg leading-snug font-semibold">
							<a href={preset.href} class="text-[var(--navy)]">{preset.label}</a>
						</h3>
						<p class="mt-1 text-base text-[var(--mid)]">{preset.description}</p>
					</div>
					<ul class="flex flex-wrap content-start gap-x-6 gap-y-1 md:pt-0.5">
						{#each [...preset.quickLinks, ...preset.queries.map( (item) => ({ label: item.label, href: `/search?q=${encodeURIComponent(item.term)}&coil=${preset.scope}` }) )] as link (link.label)}
							<li>
								<a href={link.href} class="kb-text-link inline-flex min-h-8 items-center"
									>{link.label}</a
								>
							</li>
						{/each}
					</ul>
				</section>
			{/each}
		</div>
	{:else}
		<nav class="mb-4 flex flex-wrap gap-2" aria-label="Limit results to a section">
			{#each ['all', 'events', 'funding', 'redpages', 'jobs', 'toolbox'] as const as scope (scope)}
				{@const active = search.request.scope === scope}
				<a
					href={scopeHref(scope)}
					aria-current={active ? 'true' : undefined}
					class="inline-flex min-h-8 items-center rounded-md border px-3 text-sm font-medium no-underline transition-colors hover:no-underline {active
						? 'border-[var(--navy)] bg-[var(--navy)] text-white'
						: 'border-[var(--rule)] bg-white text-[var(--navy)] hover:bg-muted'}"
				>
					{SEARCH_SCOPE_LABELS[scope]}
				</a>
			{/each}
		</nav>

		<div
			class="mb-6 flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-[var(--rule)] pb-4"
		>
			<p class="kb-result-summary mr-auto" role="status">
				{search.pagination.total.toLocaleString()}
				{search.pagination.total === 1 ? 'result' : 'results'}
			</p>
			<nav class="flex flex-wrap items-center gap-1" aria-label="Sort results">
				<span class="mr-1 text-sm text-[var(--mid)] max-sm:sr-only">Sort by</span>
				{#each sorts as [sort, label] (sort)}
					<a
						href={sortHref(sort)}
						aria-current={search.request.sort === sort ? 'true' : undefined}
						class="inline-flex min-h-8 items-center rounded-md px-2.5 text-sm font-medium no-underline transition-colors hover:no-underline"
						class:bg-primary={search.request.sort === sort}
						class:text-primary-foreground={search.request.sort === sort}
						class:text-muted-foreground={search.request.sort !== sort}
						class:hover:bg-muted={search.request.sort !== sort}
					>
						{label}
					</a>
				{/each}
			</nav>
			<Button
				variant="outline"
				aria-expanded={filtersOpen}
				aria-controls="search-filters"
				onclick={() => (filtersOpen = !filtersOpen)}
			>
				<SlidersHorizontal />
				{activeFilterCount ? `Filters (${activeFilterCount})` : 'Filters'}
			</Button>
		</div>

		{#if activeFilterCount > 0}
			<div class="mb-6 flex flex-wrap items-center gap-2">
				{#if hasDateFilter}
					<a href={withoutDatesHref()} class={chipClass}>
						{dateRangeLabel}
						<X class="size-3.5" aria-label="Remove" />
					</a>
				{/if}
				{#each refinementFacets as facet}
					{#each facet.buckets.filter((b) => b.active) as bucket}
						<a href={toggleFacetHref(facet, bucket.value)} class={chipClass}>
							{bucket.label}
							<X class="size-3.5" aria-label="Remove" />
						</a>
					{/each}
				{/each}
				<a href={clearFiltersHref()} class="kb-text-link ml-2 text-sm">Clear filters</a>
			</div>
		{/if}

		{#if filtersOpen}
			<div id="search-filters" class="kb-detail-panel mb-6">
				<form action="/search" method="GET" class="flex flex-wrap items-end gap-4">
					<input type="hidden" name="q" value={query} />
					{@render preservedState()}
					<label class="grid gap-1.5 text-sm font-semibold max-sm:w-full">
						From date
						<Input type="date" name="from" value={search.request.dateFrom ?? ''} />
					</label>
					<label class="grid gap-1.5 text-sm font-semibold max-sm:w-full">
						To date
						<Input type="date" name="to" value={search.request.dateTo ?? ''} />
					</label>
					<Button type="submit" variant="outline">Apply dates</Button>
				</form>

				{#if refinementFacets.length > 0}
					<div class="mt-5 grid gap-5 border-t border-[var(--rule)] pt-5 lg:grid-cols-2">
						{#each refinementFacets as facet}
							<div>
								<h2 class="mb-2 text-base font-semibold text-[var(--navy)]">{facet.label}</h2>
								<div class="flex flex-wrap gap-2">
									{#each facet.buckets as bucket}
										<a
											href={toggleFacetHref(facet, bucket.value)}
											aria-current={bucket.active ? 'true' : undefined}
											class="inline-flex min-h-8 items-center gap-1.5 rounded-md border px-2.5 text-sm no-underline transition-colors hover:no-underline {bucket.active
												? 'border-[var(--navy)] bg-[var(--navy)] text-white'
												: 'border-[var(--rule)] bg-white text-[var(--foreground)] hover:bg-muted'}"
										>
											{bucket.label}
											<span class={bucket.active ? '' : 'text-muted-foreground'}
												>{bucket.count}</span
											>
										</a>
									{/each}
								</div>
							</div>
						{/each}
					</div>
				{/if}
			</div>
		{/if}

		{#if search.results.length === 0}
			<div class="max-w-[60ch] py-6">
				<h2 class="kb-detail-heading">Nothing matched your search</h2>
				<p class="text-base text-[var(--mid)]">
					Try a broader word, check the spelling, or look in another section.
				</p>
				{#if search.suggestions.length > 0}
					<ul class="mt-4 flex flex-wrap gap-x-6 gap-y-1">
						{#each search.suggestions as suggestion}
							<li>
								<a href={suggestion.href} class="kb-text-link inline-flex min-h-8 items-center"
									>{suggestion.label}</a
								>
							</li>
						{/each}
					</ul>
				{/if}
			</div>
		{:else}
			<div class="space-y-10">
				{#each search.groups as group (group.key)}
					<section aria-labelledby={`search-${group.key}`}>
						<h2
							id={`search-${group.key}`}
							class={search.request.scope === 'all' ? 'kb-detail-heading' : 'sr-only'}
						>
							{group.label}
						</h2>
						<div class="grid gap-3">
							{#each group.results as item (item.scope + '-' + item.id)}
								<a
									href={item.href}
									onclick={() => trackResultClick(item)}
									class="kb-listing block px-5 py-4"
								>
									<h3 class="kb-listing__title">{item.title}</h3>
									{#if item.meta.length}
										<p class="kb-listing__facts mt-1">
											{#each item.meta as fact}<span>{fact}</span>{/each}
										</p>
									{/if}
									{#if item.summary}
										<p class="kb-listing__excerpt kb-listing__excerpt--short mt-2 max-w-[80ch]">
											{item.summary}
										</p>
									{/if}
								</a>
							{/each}
						</div>
						{#if search.request.scope === 'all' && group.total > group.results.length}
							<a
								class="kb-text-link mt-2 inline-flex min-h-8 items-center"
								href={scopeHref(group.key)}
							>
								View all {group.total} results in {group.label}
							</a>
						{/if}
					</section>
				{/each}
			</div>
			{#if search.request.scope !== 'all' && search.pagination.totalPages > 1}
				<nav
					aria-label="Search result pages"
					class="mt-8 flex flex-wrap items-center justify-center gap-4"
				>
					{#if search.pagination.page > 1}
						<Button variant="outline" href={pageHref(search.pagination.page - 1)}>Previous</Button>
					{/if}
					<span class="text-sm"
						>Page {search.pagination.page} of {search.pagination.totalPages}</span
					>
					{#if search.pagination.page < search.pagination.totalPages}
						<Button variant="outline" href={pageHref(search.pagination.page + 1)}>Next</Button>
					{/if}
				</nav>
			{/if}
		{/if}
	{/if}
</section>
