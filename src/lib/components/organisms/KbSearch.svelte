<script lang="ts">
	import { trackSearchPerformed } from '$lib/insights/events';
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import SearchIcon from '@lucide/svelte/icons/search';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import X from '@lucide/svelte/icons/x';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import * as Command from '$lib/components/ui/command/index.js';
	import { Command as CommandPrimitive } from 'bits-ui';
	import SearchBrowseMenu from '$lib/components/organisms/SearchBrowseMenu.svelte';
	import SearchCommandResults from '$lib/components/organisms/search/SearchCommandResults.svelte';
	import { IsMobile } from '$lib/hooks/is-mobile.svelte';
	import { SEARCH_SCOPE_LABELS } from '$lib/search/search-constants';
	import type { SearchResponse } from '$lib/server/search-contracts';
	import {
		MIN_SEARCH_QUERY_LENGTH,
		SEARCH_DEBOUNCE_MS,
		buildSearchHref,
		buildScopedSearchHref,
		fetchSearchResponse,
		searchGroupsWithResults
	} from '$lib/search/search-client';
	import { PUBLIC_POPULAR_SEARCHES } from '$lib/search/public-search-presets';

	let {
		variant = 'default',
		placeholder = 'Search events, funding, businesses, jobs and resources…'
	}: {
		variant?: 'default' | 'light';
		placeholder?: string;
	} = $props();

	const scopeOptions = ['all', 'events', 'funding', 'redpages', 'jobs', 'toolbox'] as const;
	const resultsListId = 'kb-home-search-results';

	let query = $state('');
	let focused = $state(false);
	let navigatingSuggestions = $state(false);
	let choosingScope = $state(false);
	let loading = $state(false);
	let errorMessage = $state('');
	let search = $state<SearchResponse | null>(null);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let controller: AbortController | null = null;
	let inputEl = $state<HTMLInputElement | null>(null);
	let shortcutLabel = $state('Ctrl K');
	let selectedScope = $state<(typeof scopeOptions)[number]>('all');
	let lastTrackedSearchSignature = $state('');
	const isMobile = new IsMobile();

	const badgeLabel = $derived(SEARCH_SCOPE_LABELS[selectedScope]);
	const groups = $derived(searchGroupsWithResults(search?.groups ?? []));
	const hasQuery = $derived(query.trim().length >= MIN_SEARCH_QUERY_LENGTH);
	const hasResults = $derived(groups.length > 0 && hasQuery);
	const searchAllHref = $derived(buildSearchHref({ q: query, scope: selectedScope }));
	const showSuggestions = $derived(
		focused && (choosingScope || (!hasQuery && !loading && !errorMessage))
	);
	const showResults = $derived(
		focused && !choosingScope && hasQuery && hasResults && !loading && !errorMessage
	);
	const showEmpty = $derived(focused && hasQuery && !hasResults && !loading && !errorMessage);
	const showPanel = $derived(
		showSuggestions || showResults || showEmpty || (focused && (loading || !!errorMessage))
	);

	function resetResults() {
		search = null;
		errorMessage = '';
		lastTrackedSearchSignature = '';
	}

	async function runSearch(nextQuery: string) {
		const term = nextQuery.trim();
		if (term.length < MIN_SEARCH_QUERY_LENGTH) {
			controller?.abort();
			loading = false;
			resetResults();
			return;
		}

		controller?.abort();
		const request = new AbortController();
		controller = request;
		loading = true;
		errorMessage = '';

		try {
			const payload = await fetchSearchResponse(
				fetch,
				{
					q: term,
					surface: 'autocomplete',
					scope: selectedScope,
					limit: 6,
					sort: 'relevance'
				},
				request
			);
			if (request.signal.aborted) return;
			search = payload;
			const signature = [
				term,
				selectedScope,
				payload.pagination.total,
				payload.resultSource,
				payload.experience.degraded ? '1' : '0'
			].join('|');
			if (lastTrackedSearchSignature !== signature) {
				lastTrackedSearchSignature = signature;
				trackSearchPerformed({
					surface: 'autocomplete',
					query: term,
					scope: selectedScope,
					resultCount: payload.pagination.total,
					resultSource: payload.resultSource,
					isDegraded: payload.experience.degraded
				});
			}
		} catch (error) {
			if ((error as Error).name === 'AbortError') return;
			search = null;
			errorMessage = 'Search is temporarily unavailable.';
		} finally {
			if (controller === request) loading = false;
		}
	}

	function onInput(event: Event) {
		choosingScope = false;
		navigatingSuggestions = false;
		query = (event.currentTarget as HTMLInputElement).value;
		controller?.abort();
		controller = null;
		loading = hasQuery;
		errorMessage = '';
		clearTimeout(timer);
		timer = setTimeout(() => void runSearch(query), SEARCH_DEBOUNCE_MS);
	}

	async function navigate(href: string) {
		focused = false;
		await goto(href);
	}

	function onBlur(event: FocusEvent) {
		const related = event.relatedTarget as Node | null;
		if (related && (event.currentTarget as HTMLElement).contains(related)) return;
		choosingScope = false;
		focused = false;
	}

	function onFocus() {
		navigatingSuggestions = false;
		focused = true;
	}

	function clearScope() {
		setScope('all');
		inputEl?.focus();
	}

	function onKeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			navigatingSuggestions = showResults || showSuggestions;
		}
		if (event.key === 'Enter' && !event.isComposing && !navigatingSuggestions) {
			event.preventDefault();
			event.stopPropagation();
			if (hasQuery) void navigate(searchAllHref);
			return;
		}
		if (event.key === 'Escape' && focused) {
			choosingScope = false;
			event.preventDefault();
			focused = false;
			inputEl?.blur();
		}
		if (event.key === 'Backspace' && query === '' && selectedScope !== 'all') {
			event.preventDefault();
			clearScope();
		}
	}

	function setScope(scope: (typeof scopeOptions)[number]) {
		controller?.abort();
		controller = null;
		selectedScope = scope;
		choosingScope = false;
		navigatingSuggestions = false;
		inputEl?.focus();
		focused = true;
		if (query.trim().length >= MIN_SEARCH_QUERY_LENGTH) {
			loading = true;
			clearTimeout(timer);
			timer = setTimeout(() => void runSearch(query), 0);
			return;
		}
		resetResults();
	}

	onMount(() => {
		if (navigator.platform.toLowerCase().includes('mac')) {
			shortcutLabel = '⌘K';
		}

		const handleFocusSearch = () => {
			inputEl?.focus();
		};

		window.addEventListener('kb:focus-home-search', handleFocusSearch);

		return () => {
			window.removeEventListener('kb:focus-home-search', handleFocusSearch);
			controller?.abort();
			clearTimeout(timer);
		};
	});
</script>

<div class="relative" onfocusout={onBlur}>
	<Command.Root
		label="Search Knowledge Basket"
		shouldFilter={false}
		class="overflow-visible bg-transparent"
	>
		<div
			class="flex min-h-12 min-w-0 items-center gap-3 rounded-lg border border-[var(--rule)] py-1.5 pr-1.5 pl-4 shadow-sm transition-shadow focus-within:border-[var(--navy)] focus-within:ring-2 focus-within:ring-[var(--navy)]/15 sm:min-h-[52px] {variant ===
			'light'
				? 'bg-white'
				: 'bg-background'}"
		>
			<SearchIcon
				class="size-5 shrink-0 text-[var(--navy)] {selectedScope === 'all'
					? ''
					: 'hidden md:block'}"
				aria-hidden="true"
			/>
			<div
				class="shrink-0 items-center gap-1 border-r border-[var(--rule)] pr-3 md:flex md:pr-4 {selectedScope ===
				'all'
					? 'hidden'
					: 'flex'}"
			>
				<button
					type="button"
					class="inline-flex min-h-8 items-center gap-1.5 rounded text-sm font-semibold text-[var(--navy)] transition-colors hover:text-link"
					aria-label="Search category, {badgeLabel}"
					aria-expanded={showSuggestions}
					onclick={() => {
						choosingScope = !choosingScope;
						focused = true;
						inputEl?.focus();
					}}
					onmousedown={(e) => e.preventDefault()}
				>
					{badgeLabel}
					<ChevronDown class="size-4" aria-hidden="true" />
				</button>
				{#if selectedScope !== 'all'}
					<button
						type="button"
						class="inline-flex size-7 items-center justify-center rounded-full text-[var(--mid)] hover:bg-[var(--sand)]"
						aria-label="Clear scope filter"
						onclick={clearScope}
						onmousedown={(e) => e.preventDefault()}
					>
						<X class="size-4" />
					</button>
				{/if}
			</div>
			<CommandPrimitive.Input
				bind:ref={inputEl}
				bind:value={query}
				placeholder={selectedScope !== 'all'
					? 'Search…'
					: isMobile.current
						? 'Search the basket…'
						: placeholder}
			>
				{#snippet child({ props })}
					<input
						{...props}
						oninput={onInput}
						onfocus={onFocus}
						aria-label="Search Knowledge Basket"
						onkeydown={onKeydown}
						aria-controls={showPanel ? resultsListId : undefined}
						aria-expanded={showPanel}
						class="h-9 min-w-0 flex-1 bg-transparent text-base text-[var(--dark)] placeholder:text-[var(--mid)]/80 focus:outline-none"
						autocomplete="off"
					/>
				{/snippet}
			</CommandPrimitive.Input>
			<span
				class="pointer-events-none hidden shrink-0 rounded border border-[var(--rule)] px-1.5 py-0.5 text-xs font-semibold text-[var(--mid)] lg:inline"
				aria-hidden="true"
			>
				{shortcutLabel}
			</span>
			<button
				type="button"
				class="inline-flex h-9 shrink-0 items-center justify-center rounded-md bg-[var(--navy)] px-2.5 text-sm font-semibold text-white transition-colors hover:bg-[var(--color-lakebed-900)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-flicker-400)] sm:px-4"
				aria-label="Submit search"
				onclick={() => void navigate(searchAllHref)}
			>
				<span class="hidden sm:inline">Search</span><ChevronRight
					class="size-5 sm:hidden"
					aria-hidden="true"
				/>
			</button>
		</div>

		{#if showPanel}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				class="absolute top-full right-0 left-0 z-50 mt-2 overflow-hidden rounded-lg border border-[var(--rule)] bg-white text-[var(--dark)] shadow-lg"
				onmousedown={(e) => e.preventDefault()}
			>
				<Command.List id={resultsListId} class="max-h-[min(480px,60vh)]">
					{#if loading && !choosingScope}
						<div class="flex items-center gap-2 px-4 py-4 text-sm text-[var(--mid)]">
							<LoaderCircle class="h-4 w-4 animate-spin" />
							Searching…
						</div>
					{:else if errorMessage && !choosingScope}
						<div class="px-4 py-4 text-sm text-[var(--mid)]">{errorMessage}</div>
					{:else if showSuggestions}
						<SearchBrowseMenu
							{query}
							initialScope={selectedScope === 'all' ? 'events' : selectedScope}
							compact={isMobile.current}
							onNavigate={navigate}
							onScopeChange={setScope}
						/>

						<div
							class="border-t border-[color:var(--rule)] px-3 pt-3 pb-1 text-sm font-semibold text-[var(--dark)]"
						>
							Trending
						</div>
						<Command.Group class="px-1 pb-1">
							{#each PUBLIC_POPULAR_SEARCHES.slice(0, 4) as term}
								<Command.Item
									value={`popular ${term}`}
									onSelect={() => void navigate(buildScopedSearchHref(term, selectedScope))}
									class="min-h-8 rounded-md px-2 py-1.5 aria-selected:bg-[color-mix(in_srgb,var(--color-lakebed-950)_8%,white)] aria-selected:text-[var(--dark)]"
								>
									<SearchIcon class="h-3.5 w-3.5 shrink-0 text-[var(--mid)]" />
									<span class="text-sm text-[var(--dark)]">{term}</span>
								</Command.Item>
							{/each}
						</Command.Group>
					{:else if showEmpty}
						<div class="px-4 py-4 text-sm text-[var(--mid)]">
							No quick matches yet. Press Enter to open the full search page.
						</div>
					{:else if showResults}
						<div class="px-2 py-2">
							<SearchCommandResults
								{groups}
								onNavigate={navigate}
								{searchAllHref}
								searchAllLabel={`View all results for "${query.trim()}"`}
								emptyLabel="No quick matches yet."
								surface="autocomplete"
								{query}
								{selectedScope}
							/>
						</div>
					{/if}
				</Command.List>

				{#if !isMobile.current && (showResults || showSuggestions)}
					<div
						class="flex items-center gap-3 border-t border-[color:var(--rule)] px-4 py-2 text-xs text-[var(--mid)]"
					>
						<span><kbd class="font-sans">↑↓</kbd> navigate</span>
						<span><kbd class="font-sans">↵</kbd> {navigatingSuggestions ? 'open' : 'search'}</span>
						{#if selectedScope !== 'all'}
							<span><kbd class="font-sans">⌫</kbd> clear scope</span>
						{/if}
						<span><kbd class="font-sans">esc</kbd> close</span>
					</div>
				{/if}
			</div>
		{/if}
	</Command.Root>
</div>
