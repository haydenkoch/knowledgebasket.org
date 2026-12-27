<script lang="ts">
	import { resolve } from '$app/paths';
	import SeoHead from '$lib/components/SeoHead.svelte';
	import KbHero from '$lib/components/organisms/KbHero.svelte';
	import {
		Pagination,
		PaginationContent,
		PaginationItem,
		PaginationLink,
		PaginationPrevious,
		PaginationNext,
		PaginationEllipsis
	} from '$lib/components/ui/pagination/index.js';
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import type { PageProps } from './$types';
	import EventCard from '$lib/components/molecules/EventCard.svelte';
	import EventListItem from '$lib/components/molecules/EventListItem.svelte';
	import EventsViewSelector from '$lib/components/molecules/EventsViewSelector.svelte';
	import EventsToolbar from '$lib/components/molecules/EventsToolbar.svelte';
	import CoilTheme from '$lib/components/organisms/CoilTheme.svelte';
	import MobilePeekPanel from '$lib/components/organisms/MobilePeekPanel.svelte';
	import EventsSidebar from '$lib/components/organisms/EventsSidebarV2.svelte';
	import EventsCalendarView from '$lib/components/organisms/EventsCalendarView.svelte';
	import EventsRightSidebar from '$lib/components/organisms/EventsRightSidebar.svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import { useSidebar } from '$lib/components/ui/sidebar/index.js';
	import { formatEventCostFilterSelectionLabel } from '$lib/utils/event-pricing';
	import { parseEventStart } from '$lib/utils/format';
	import { eventsInCalendarRange, type CalendarDateRange } from '$lib/calendar/event-to-sx';
	import { useEventsFiltersV2 as useEventsFilters } from '$lib/hooks/use-events-filters-v2.svelte';
	import { buildOgImagePath } from '$lib/seo/metadata';

	type EventView = 'cards' | 'list' | 'calendar';
	const MOBILE_FILTER_PEEK_HEIGHT = 70;

	let { data }: PageProps = $props();
	const origin = $derived(data.seoOrigin ?? data.origin);
	const filters = useEventsFilters(() => data.events);

	let eventView = $derived.by((): EventView => {
		const view = page.url.searchParams.get('view');
		return view === 'cards' || view === 'calendar' ? view : 'list';
	});
	function changeView(view: EventView) {
		const url = new URL(window.location.href);
		eventView = view;
		url.searchParams.set('view', view);
		replaceState(resolve(`/events?${url.searchParams}`), page.state);
	}
	let mobileFiltersExpanded = $state(false);
	let calendarRange = $state<CalendarDateRange | null>(null);
	const publicSidebar = useSidebar();
	const sidebarWeekUpcoming = $derived(
		filters.filtered.filter((event) => {
			const start = parseEventStart(event.startDate);
			return (
				start != null && start >= filters.todayStart && start < filters.todayStart + 7 * 86_400_000
			);
		})
	);
	const sidebarCalendarInView = $derived(eventsInCalendarRange(filters.filtered, calendarRange));

	function removeType(label: string) {
		filters.typeSelect = filters.typeSelect.filter((l) => l !== label);
	}
	function formatCostLabel() {
		return formatEventCostFilterSelectionLabel(filters.costFilter);
	}
	const mobileActiveFilterCount = $derived(
		(filters.searchQuery.trim() ? 1 : 0) +
			filters.regionSelect.length +
			filters.typeSelect.length +
			filters.costFilter.length +
			filters.formatSelect.length +
			filters.audienceSelect.length +
			(filters.featuredOnly ? 1 : 0) +
			(filters.hideSoldOut ? 1 : 0) +
			(filters.registrationOpen ? 1 : 0) +
			(filters.closingThisWeek ? 1 : 0) +
			(filters.rangeStart !== filters.todayStart || filters.rangeEnd !== filters.defaultRangeEnd
				? 1
				: 0)
	);
	const mobileSearchSuggestions = $derived(
		filters.searchQuery.trim() && !mobileFiltersExpanded ? filters.filtered.slice(0, 5) : []
	);

	function collapseMobileFilters() {
		mobileFiltersExpanded = false;
	}

	// Collapse filter panel when the main nav sidebar opens on mobile
	$effect(() => {
		if (publicSidebar.openMobile) mobileFiltersExpanded = false;
	});
</script>

<SeoHead
	{origin}
	pathname="/events"
	title="Events | Knowledge Basket"
	description="Indigenous gatherings, trainings, and cultural events in the Sierra Nevada bioregion and California. Find and submit events."
	robotsMode={data.seoIndexable === false ? 'noindex-follow' : 'index'}
	ogImage={buildOgImagePath({
		title: 'Events',
		eyebrow: 'Knowledge Basket',
		theme: 'events',
		meta: 'Indigenous gatherings, trainings, and cultural events'
	})}
	ogImageAlt="Knowledge Basket events social preview"
	breadcrumbItems={[
		{ name: 'Knowledge Basket', pathname: '/' },
		{ name: 'Events', pathname: '/events' }
	]}
/>

{#snippet children()}
	<h2 id="upcoming-events-heading" class="sr-only">Event results</h2>
	<div class="mb-4 md:hidden">
		<EventsViewSelector bind:eventView={() => eventView, changeView} />
	</div>
	{#if data.dataUnavailable}
		<p role="alert">Events are temporarily unavailable. Please try again.</p>
	{:else}
		<div class="mb-5 border-b border-[var(--rule)] pb-4">
			<EventsToolbar filteredTotal={filters.filteredTotal} />
		</div>
		{#if eventView === 'calendar'}
			<EventsCalendarView
				events={filters.filtered}
				onRangeChange={(range) => {
					calendarRange = range;
				}}
			/>
		{:else if !filters.filteredTotal}
			<div class="py-12 text-center text-muted-foreground">
				{#if mobileActiveFilterCount}
					<p class="mb-4">No events match your filters.</p>
					<Button variant="outline" onclick={filters.clearFilters}>Clear filters</Button>
				{:else}
					<p>No events scheduled in this date range.</p>
				{/if}
			</div>
		{:else}
			<ul
				class={eventView === 'cards'
					? 'grid grid-cols-[repeat(auto-fill,minmax(min(100%,310px),1fr))] gap-5'
					: 'flex flex-col gap-4'}
			>
				{#each filters.paginatedList as event, index (event.id)}
					<li class="min-w-0">
						{#if eventView === 'cards'}<EventCard {event} {index} />
						{:else}<EventListItem {event} {index} />{/if}
					</li>
				{/each}
			</ul>
		{/if}
	{/if}
	{#if eventView !== 'calendar' && filters.totalPages > 1}
		<Pagination
			class="pt-6"
			count={filters.filteredTotal}
			perPage={filters.EVENTS_PAGE_SIZE}
			bind:page={filters.pageBinding}
		>
			{#snippet children({ pages, currentPage })}
				<PaginationContent>
					<PaginationItem>
						<PaginationPrevious />
					</PaginationItem>
					{#each pages as p (p.key)}
						{#if p.type === 'ellipsis'}
							<PaginationItem>
								<PaginationEllipsis />
							</PaginationItem>
						{:else}
							<PaginationItem>
								<PaginationLink page={p} isActive={currentPage === p.value}>
									{p.value}
								</PaginationLink>
							</PaginationItem>
						{/if}
					{/each}
					<PaginationItem>
						<PaginationNext />
					</PaginationItem>
				</PaginationContent>
			{/snippet}
		</Pagination>
	{/if}
{/snippet}
<div>
	<KbHero
		coil="events"
		title="Events"
		description="Indigenous gatherings, trainings, and cultural events across the Sierra Nevada bioregion and California."
		actionHref="/events/submit"
		actionLabel="Submit an event"
	/>

	<CoilTheme coil="events">
		<!-- Inline layout so left sidebar is a direct child (no snippet) – fixes interaction in filter bar -->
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
				class="coil-layout__left order-1 hidden w-full flex-none overflow-hidden overflow-y-auto border-b border-[var(--rule)] bg-[var(--card)] p-3 md:block md:w-[312px] md:border-r md:border-b-0 md:p-5"
			>
				<EventsSidebar
					{filters}
					bind:eventView={() => eventView, changeView}
					mobileMode={false}
					{formatCostLabel}
					activeFilterCount={mobileActiveFilterCount}
					onTypeRemove={removeType}
					onClear={filters.clearFilters}
				/>
			</div>
			{#if (eventView === 'calendar' && sidebarCalendarInView.length) || (eventView !== 'calendar' && sidebarWeekUpcoming.length)}
				<aside class="coil-layout__right order-3 hidden w-[280px] shrink-0 min-[1200px]:block">
					<EventsRightSidebar {sidebarWeekUpcoming} {sidebarCalendarInView} {eventView} />
				</aside>
			{/if}
			<section
				class="coil-layout__main order-2 min-w-0 flex-1 p-4 pb-28 md:p-5 lg:px-7"
				aria-labelledby="upcoming-events-heading"
			>
				{@render children?.()}
			</section>
		</div>

		{#if mobileFiltersExpanded && !publicSidebar.openMobile}
			<button
				type="button"
				class="events-mobile-filter-overlay md:hidden"
				onclick={collapseMobileFilters}
				aria-label="Collapse filters"
			></button>
		{/if}
		<MobilePeekPanel
			bind:expanded={mobileFiltersExpanded}
			peekHeight={MOBILE_FILTER_PEEK_HEIGHT}
			class="events-mobile-filter-panel md:hidden {publicSidebar.openMobile
				? 'peek-behind-nav'
				: ''}"
		>
			<EventsSidebar
				{filters}
				bind:eventView={() => eventView, changeView}
				mobileMode={true}
				{formatCostLabel}
				activeFilterCount={mobileActiveFilterCount}
				isExpanded={mobileFiltersExpanded}
				mobileSuggestions={mobileSearchSuggestions}
				onTypeRemove={removeType}
				onClear={filters.clearFilters}
			/>
		</MobilePeekPanel>
	</CoilTheme>
</div>

<style>
	:global(.events-mobile-filter-overlay) {
		position: fixed;
		inset: 0;
		z-index: 40;
		border: none;
		background: rgba(15, 23, 42, 0.18);
	}

	:global(.peek-behind-nav.mobile-peek-panel) {
		z-index: 39;
	}
</style>
