<script lang="ts">
	import Search from '@lucide/svelte/icons/search';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import X from '@lucide/svelte/icons/x';
	import Input from '$lib/components/ui/input/input.svelte';
	import { getContext, onMount, type Snippet } from 'svelte';

	let ready = $state(false);
	onMount(() => {
		ready = true;
	});

	interface Props {
		/** Placeholder text for the search input */
		searchPlaceholder?: string;
		/** Bound search query value */
		searchQuery?: string;
		/** Whether any filters are active (shows clear button) */
		hasActiveFilters?: boolean;
		/** Called when "Clear all" is clicked */
		onClear?: () => void;
		/** Optional slot rendered between search and filter sections (e.g. view switcher) */
		toolbar?: Snippet;
		/** Filter sections — the main content area for facets, sliders, etc. */
		children?: Snippet;
		/** Number of active refinements, including search when present */
		activeFilterCount?: number;
		/** Whether to render the header eyebrow */
		showEyebrow?: boolean;
		/** Whether to render the toolbar section */
		showToolbar?: boolean;
		/** Whether to render the summary row */
		showSummary?: boolean;
		/** Optional content rendered in relation to the search input */
		searchSuggestions?: Snippet;
	}

	let {
		searchPlaceholder = 'Search…',
		searchQuery = $bindable(''),
		hasActiveFilters = false,
		onClear,
		toolbar,
		children,
		activeFilterCount = 0,
		showEyebrow = true,
		showToolbar = true,
		showSummary = true,
		searchSuggestions
	}: Props = $props();
	const mobilePanel = getContext<{ readonly expanded: boolean; toggle: () => void } | undefined>(
		'kb-mobile-filters'
	);
	const collapsed = $derived(mobilePanel && !mobilePanel.expanded);
</script>

<div class="kb-sidebar" inert={!ready}>
	<div class="kb-sidebar__panel">
		<div class="kb-sidebar__header">
			{#if showEyebrow}
				<div class="kb-sidebar__eyebrow">
					<SlidersHorizontal class="size-[18px]" aria-hidden="true" />
					<span>Filters</span>
					{#if activeFilterCount > 0}
						<span class="kb-sidebar__badge">{activeFilterCount}</span>
					{/if}
					{#if hasActiveFilters && onClear}
						<button
							type="button"
							class="kb-sidebar__clear-link ml-auto"
							onclick={onClear}
							aria-label="Clear all filters">Clear all</button
						>
					{/if}
				</div>
			{/if}
			<div class="kb-sidebar__search-row">
				<div class="kb-sidebar__search">
					<div data-kb-sidebar-search class="kb-sidebar__search-wrap">
						<span class="kb-sidebar__search-icon" aria-hidden="true">
							<Search class="h-4 w-4" />
						</span>
						<Input
							type="search"
							aria-label={searchPlaceholder.replace('…', '')}
							placeholder={searchPlaceholder}
							class="kb-sidebar__search-input rounded-lg border-[var(--border)] bg-white pl-9 shadow-none {searchQuery
								? 'pr-10'
								: ''}"
							bind:value={searchQuery}
						/>
						{#if searchQuery}
							<button
								type="button"
								class="kb-sidebar__search-clear"
								aria-label="Clear search"
								onclick={() => (searchQuery = '')}
							>
								<X class="h-3.5 w-3.5" />
							</button>
						{/if}
					</div>
					{#if searchSuggestions}
						<div class="kb-sidebar__search-suggestions">
							{@render searchSuggestions()}
						</div>
					{/if}
				</div>
				{#if mobilePanel}
					<button
						type="button"
						class="flex shrink-0 items-center gap-1.5 rounded-lg bg-[var(--navy)] px-3 text-sm font-semibold text-white"
						aria-expanded={mobilePanel.expanded}
						onclick={mobilePanel.toggle}
					>
						<SlidersHorizontal class="size-4" aria-hidden="true" />
						{mobilePanel.expanded ? 'Done' : 'Filters'}
						{#if collapsed && activeFilterCount > 0}
							<span>({activeFilterCount})</span>
						{/if}
					</button>
				{/if}
			</div>
			{#if ((showSummary && !showEyebrow) || mobilePanel?.expanded) && hasActiveFilters}
				<div class="kb-sidebar__summary">
					<span class="kb-sidebar__badge" role="status">{activeFilterCount} active</span>
					{#if onClear}
						<button
							type="button"
							class="kb-sidebar__clear-link"
							onclick={onClear}
							aria-label="Clear all filters"
						>
							Clear all
						</button>
					{/if}
				</div>
			{/if}
		</div>

		{#if toolbar && showToolbar}
			<div class="kb-sidebar__toolbar" inert={collapsed}>
				{@render toolbar()}
			</div>
		{/if}

		{#if children}
			<div class="kb-sidebar__filters" inert={collapsed}>
				{@render children()}
			</div>
		{/if}
	</div>
</div>

<style>
	.kb-sidebar {
		width: 100%;
		min-width: 0;
		box-sizing: border-box;
	}
	.kb-sidebar__panel {
		display: flex;
		flex-direction: column;
		gap: 1.25rem;
		width: 100%;
		min-width: 0;
		padding: 0;
		border: none;
		border-radius: 0;
		background: transparent;
		box-shadow: none;
	}
	.kb-sidebar__header {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
	.kb-sidebar__eyebrow {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 1.75rem;
		color: var(--navy);
		font-size: 1.125rem;
		font-weight: 650;
		line-height: 1.25;
	}
	.kb-sidebar__search {
		position: relative;
		flex: 1 1 auto;
		min-width: 0;
	}
	.kb-sidebar__search-wrap {
		position: relative;
	}
	.kb-sidebar__search-row {
		display: flex;
		align-items: stretch;
		gap: 0.5rem;
		min-width: 0;
	}
	:global(.kb-sidebar__search-input::-webkit-search-cancel-button),
	:global(.kb-sidebar__search-input::-webkit-search-decoration) {
		-webkit-appearance: none;
		appearance: none;
		display: none;
	}
	.kb-sidebar__search-clear {
		position: absolute;
		top: 50%;
		right: 5px;
		transform: translateY(-50%);
		display: flex;
		align-items: center;
		justify-content: center;
		width: 1.75rem;
		height: 1.75rem;
		border: none;
		border-radius: 9999px;
		background: color-mix(in srgb, var(--muted-foreground) 18%, transparent);
		color: var(--muted-foreground);
		cursor: pointer;
		padding: 0;
		z-index: 1;
		transition:
			background 120ms ease,
			color 120ms ease;
	}
	.kb-sidebar__search-clear:hover {
		background: color-mix(in srgb, var(--muted-foreground) 30%, transparent);
		color: var(--foreground);
	}
	.kb-sidebar__search-suggestions {
		position: absolute;
		right: 0;
		bottom: calc(100% + 0.55rem);
		left: 0;
		z-index: 20;
	}
	.kb-sidebar__search-icon {
		position: absolute;
		top: 50%;
		left: 12px;
		transform: translateY(-50%);
		display: flex;
		align-items: center;
		color: var(--muted-foreground);
		pointer-events: none;
		z-index: 1;
	}
	.kb-sidebar__summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		flex-wrap: wrap;
		padding-bottom: 0.25rem;
		border-bottom: 1px solid color-mix(in srgb, var(--rule, #e5e5e5) 60%, transparent);
	}
	.kb-sidebar__badge {
		display: inline-flex;
		align-items: center;
		padding: 0.22rem 0.55rem;
		border-radius: 9999px;
		background: color-mix(in srgb, var(--primary) 15%, transparent);
		color: var(--primary);
		font-family: var(--font-sans);
		font-size: 0.72rem;
		font-weight: 700;
		letter-spacing: 0.03em;
	}

	.kb-sidebar__toolbar {
		padding-bottom: 1.25rem;
		border-bottom: 1px solid var(--rule);
	}

	.kb-sidebar__filters {
		display: flex;
		flex-direction: column;
		gap: 0;
		min-width: 0;
	}

	/* All five coils share controls and spacing, including the mobile drawer. */
	.kb-sidebar__filters :global(.kb-section + .kb-section) {
		margin-top: 1.125rem;
	}
	.kb-sidebar__filters :global(.kb-section__title) {
		font-size: 0.9375rem;
		font-weight: 600;
		line-height: 1.4;
		color: var(--navy);
		margin-bottom: 0.5rem;
	}
	.kb-sidebar__filters :global(.kb-refine-select) {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		width: 100%;
		height: 2.25rem;
		padding: 0 0.75rem;
		font-size: 0.875rem;
		color: var(--foreground);
		background: var(--card);
		border: 1px solid var(--border);
		border-radius: 0.5rem;
		cursor: pointer;
		text-align: left;
	}
	.kb-sidebar__filters :global(.kb-refine-select > :first-child) {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.kb-sidebar__filters :global(.kb-refine-select:is(:hover, [aria-expanded='true'])) {
		border-color: var(--ring);
	}
	.kb-sidebar__filters :global(.kb-refine-select[aria-expanded='true'] > svg:last-child) {
		transform: rotate(180deg);
	}
	.kb-sidebar__filters :global(.kb-pill-group) {
		display: flex;
		flex-wrap: wrap;
		gap: 0.375rem;
	}
	.kb-sidebar__filters :global(.kb-pill) {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		padding: 0.1875rem 0.625rem;
		min-height: 1.875rem;
		font-size: 0.875rem;
		cursor: pointer;
		border: 1px solid var(--border);
		background: var(--card);
		border-radius: 999px;
		transition:
			background 120ms ease,
			border-color 120ms ease;
	}
	.kb-sidebar__filters :global(.kb-pill:hover) {
		border-color: var(--ring);
		background: var(--sand);
	}
	.kb-sidebar__filters :global(.kb-pill[aria-pressed='true']) {
		background: var(--navy);
		color: white;
		border-color: var(--navy);
	}
	.kb-sidebar__filters :global(.kb-pill__count) {
		font-size: 0.8125rem;
		font-variant-numeric: tabular-nums;
		opacity: 0.78;
	}
	.kb-sidebar :global(button:focus-visible) {
		outline: 2px solid var(--navy);
		outline-offset: 2px;
	}

	/* Popovers are portalled outside the drawer. */
	:global(.kb-filter-popover-content) {
		width: var(--bits-popover-anchor-width);
		max-width: calc(100vw - 1.5rem);
	}
	:global(.kb-filter-popover-content [data-slot='command-list']) {
		scrollbar-width: thin;
		max-height: min(19rem, 42dvh);
	}
	:global(.kb-filter-popover-content .kb-filter-item) {
		min-height: 2rem;
		gap: 0.5rem;
		cursor: pointer;
		font-size: 0.875rem;
	}
	:global(.kb-filter-popover-content .kb-filter-item__label) {
		min-width: 0;
		white-space: normal;
		overflow-wrap: anywhere;
	}
	:global(.kb-filter-popover-content .kb-filter-item__badge) {
		margin-left: auto;
		font-size: 0.8125rem;
		font-variant-numeric: tabular-nums;
	}
	:global(.kb-filter-popover-content .kb-filter-item--checked) {
		font-weight: 700;
	}
	:global(.kb-filter-popover-content .kb-filter-item[aria-selected='true']) {
		color: var(--navy);
		background: var(--sand);
	}
	.kb-sidebar__clear-link {
		appearance: none;
		background: transparent;
		border: none;
		padding: 0.125rem 0;
		font-family: var(--font-sans);
		font-size: 0.875rem;
		font-weight: 600;
		letter-spacing: 0.01em;
		color: var(--link);
		cursor: pointer;
		transition: color 120ms ease;
	}
	.kb-sidebar__clear-link:hover,
	.kb-sidebar__clear-link:focus-visible {
		color: var(--navy);
	}
	@media (max-width: 767px) {
		.kb-sidebar__header {
			position: sticky;
			top: 0;
			z-index: 3;
			background: var(--background);
			gap: 0.5rem;
		}
	}
</style>
