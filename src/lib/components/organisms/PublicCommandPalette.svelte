<script lang="ts">
	import { trackGlobalSearchOpened, trackSearchPerformed } from '$lib/insights/events';
	import { goto } from '$app/navigation';
	import { page } from '$app/stores';
	import { onMount } from 'svelte';
	import SearchIcon from '@lucide/svelte/icons/search';
	import X from '@lucide/svelte/icons/x';
	import type { CoilKey } from '$lib/data/kb';
	import type { SearchResponse } from '$lib/server/search-contracts';
	import * as Command from '$lib/components/ui/command/index.js';
	import { Command as CommandPrimitive } from 'bits-ui';
	import * as Dialog from '$lib/components/ui/dialog/index.js';
	import * as Drawer from '$lib/components/ui/drawer/index.js';
	import SearchBrowseMenu from '$lib/components/organisms/SearchBrowseMenu.svelte';
	import SearchCommandResults from '$lib/components/organisms/search/SearchCommandResults.svelte';
	import { IsMobile } from '$lib/hooks/is-mobile.svelte';
	import { SEARCH_SCOPE_LABELS } from '$lib/search/search-constants';
	import {
		MIN_SEARCH_QUERY_LENGTH,
		SEARCH_DEBOUNCE_MS,
		buildSearchHref,
		buildScopedSearchHref,
		fetchSearchResponse,
		searchGroupsWithResults
	} from '$lib/search/search-client';
	import { PUBLIC_POPULAR_SEARCHES } from '$lib/search/public-search-presets';

	let { open = $bindable(false) }: { open?: boolean } = $props();

	type QuickLink = {
		id: string;
		label: string;
		meta: string;
		href: string;
	};

	const quickLinks: QuickLink[] = [
		{
			id: 'about',
			label: 'About Knowledge Basket',
			meta: 'Learn about the project',
			href: '/about'
		},
		{
			id: 'support',
			label: 'Support',
			meta: 'Get help with your account, submissions, or site issues',
			href: '/support'
		},
		{
			id: 'open-source',
			label: 'Open source thanks',
			meta: 'See the libraries and tools behind the site',
			href: '/open-source'
		},
		{ id: 'privacy', label: 'Privacy', meta: 'Privacy and data practices', href: '/privacy' },
		{ id: 'cookies', label: 'Cookies', meta: 'Cookie and storage choices', href: '/cookies' }
	];
	const scopeOptions = ['all', 'events', 'funding', 'redpages', 'jobs', 'toolbox'] as const;

	const isMobile = new IsMobile();
	let query = $state('');
	let search = $state<SearchResponse | null>(null);
	let loading = $state(false);
	let errorMessage = $state('');
	let timer: ReturnType<typeof setTimeout> | undefined;
	let controller: AbortController | null = null;
	let inputEl = $state<HTMLInputElement | null>(null);
	let selectedScope = $state<(typeof scopeOptions)[number]>('all');
	let lastTrackedSearchSignature = $state('');
	const pathname = $derived($page.url.pathname);
	const groups = $derived(searchGroupsWithResults(search?.groups ?? []));
	const currentScope = $derived.by((): CoilKey | null => {
		if (pathname.startsWith('/events')) return 'events';
		if (pathname.startsWith('/funding')) return 'funding';
		if (pathname.startsWith('/red-pages')) return 'redpages';
		if (pathname.startsWith('/jobs')) return 'jobs';
		if (pathname.startsWith('/toolbox')) return 'toolbox';
		return null;
	});
	const searchAllHref = $derived(buildSearchHref({ q: query, scope: selectedScope }));
	const inputBadgeLabel = $derived(SEARCH_SCOPE_LABELS[selectedScope]);
	const inputPrompt = $derived(
		selectedScope === 'all'
			? 'Search events, funding, jobs and more'
			: `Searching in ${SEARCH_SCOPE_LABELS[selectedScope]}`
	);

	$effect(() => {
		if (!open) return;
		setTimeout(() => inputEl?.focus(), 0);
	});

	function clearSearchState(keepQuery = false) {
		if (!keepQuery) query = '';
		search = null;
		loading = false;
		errorMessage = '';
		controller?.abort();
	}

	async function navigate(href: string) {
		open = false;
		clearSearchState();
		await goto(href);
	}

	async function runSearch(nextQuery: string) {
		const term = nextQuery.trim();
		if (term.length < MIN_SEARCH_QUERY_LENGTH) {
			controller?.abort();
			search = null;
			errorMessage = '';
			loading = false;
			return;
		}

		controller?.abort();
		const request = new AbortController();
		controller = request;
		loading = true;
		errorMessage = '';

		try {
			const nextSearch = await fetchSearchResponse(
				fetch,
				{
					q: term,
					surface: 'global',
					scope: selectedScope,
					limit: selectedScope === 'all' ? 4 : 10,
					sort: 'relevance'
				},
				request
			);
			search = nextSearch;
			if (query.trim() !== term) return;
			const signature = [
				term,
				selectedScope,
				nextSearch.pagination.total,
				nextSearch.resultSource,
				nextSearch.experience.degraded ? '1' : '0'
			].join('|');
			if (lastTrackedSearchSignature !== signature) {
				lastTrackedSearchSignature = signature;
				trackSearchPerformed({
					surface: 'autocomplete',
					query: term,
					scope: selectedScope,
					resultCount: nextSearch.pagination.total,
					resultSource: nextSearch.resultSource,
					isDegraded: nextSearch.experience.degraded
				});
			}
		} catch (error) {
			if ((error as Error).name === 'AbortError') return;
			search = null;
			errorMessage = 'Search is temporarily unavailable.';
		} finally {
			// A newer search may have replaced this one and still be loading.
			if (controller === request) loading = false;
		}
	}

	function onInput(event: Event) {
		query = (event.currentTarget as HTMLInputElement).value;
		clearTimeout(timer);
		timer = setTimeout(() => void runSearch(query), SEARCH_DEBOUNCE_MS);
	}

	function searchAll() {
		void navigate(searchAllHref);
	}

	function openWithQuery(nextQuery = '') {
		open = true;
		selectedScope = currentScope ?? 'all';
		trackGlobalSearchOpened(currentScope ?? 'all');
		query = nextQuery;
		lastTrackedSearchSignature = '';
		if (nextQuery.trim().length >= MIN_SEARCH_QUERY_LENGTH) {
			search = null;
			errorMessage = '';
			clearTimeout(timer);
			timer = setTimeout(() => void runSearch(nextQuery), 0);
		} else {
			search = null;
			errorMessage = '';
		}
	}

	function setScope(scope: (typeof scopeOptions)[number]) {
		selectedScope = scope;
		if (query.trim().length >= MIN_SEARCH_QUERY_LENGTH) {
			clearTimeout(timer);
			timer = setTimeout(() => void runSearch(query), 0);
			return;
		}
		search = null;
		errorMessage = '';
	}

	function clearScope() {
		setScope('all');
		inputEl?.focus();
	}

	function onInputKeydown(event: KeyboardEvent) {
		if (event.key === 'Backspace' && query === '' && selectedScope !== 'all') {
			event.preventDefault();
			clearScope();
		}
	}

	onMount(() => {
		const handleOpenSearch = (event: Event) => {
			const detail = (event as CustomEvent<{ query?: string }>).detail;
			openWithQuery(detail?.query ?? '');
		};

		const handleKeydown = (event: KeyboardEvent) => {
			if (isMobile.current) return;
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
				event.preventDefault();
				if (pathname === '/') {
					window.dispatchEvent(new CustomEvent('kb:focus-home-search'));
					return;
				}
				open = !open;
				if (!open) clearSearchState();
				return;
			}

			if (event.key === 'Escape' && open) {
				open = false;
				clearSearchState();
			}
		};

		window.addEventListener('kb:open-global-search', handleOpenSearch as EventListener);
		window.addEventListener('keydown', handleKeydown);
		return () => {
			window.removeEventListener('kb:open-global-search', handleOpenSearch as EventListener);
			window.removeEventListener('keydown', handleKeydown);
			controller?.abort();
			clearTimeout(timer);
		};
	});
</script>

{#snippet searchSurface()}
	<Command.Root shouldFilter={false} class="bg-white text-[var(--dark)]">
		<div class="flex items-center gap-2 border-b border-[color:var(--rule)] py-1 pr-12 pl-4">
			<SearchIcon class="size-4 shrink-0 text-[var(--mid)]" aria-hidden="true" />
			{#if !isMobile.current && selectedScope !== 'all'}
				<button
					type="button"
					class="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-secondary px-2 text-sm font-semibold text-[var(--dark)] transition-colors hover:bg-secondary/80"
					aria-label={`Search everything instead of ${inputBadgeLabel}`}
					onclick={clearScope}
					onmousedown={(e) => e.preventDefault()}
				>
					{inputBadgeLabel}
					<X class="size-3.5" aria-hidden="true" />
				</button>
			{/if}
			<div class="min-w-0 flex-1">
				<CommandPrimitive.Input bind:ref={inputEl} bind:value={query} placeholder={inputPrompt}>
					{#snippet child({ props })}
						<input
							{...props}
							oninput={onInput}
							onkeydown={onInputKeydown}
							class="h-10 w-full min-w-0 bg-transparent text-base text-[var(--dark)] outline-none placeholder:text-[var(--mid)]"
							autocomplete="off"
						/>
					{/snippet}
				</CommandPrimitive.Input>
			</div>
		</div>

		<Command.List class="max-h-[60vh] px-2 py-2">
			{#if query.trim().length < MIN_SEARCH_QUERY_LENGTH}
				<SearchBrowseMenu
					{query}
					initialScope={selectedScope === 'all' ? (currentScope ?? 'events') : selectedScope}
					compact={isMobile.current}
					onNavigate={(href) => navigate(href)}
					onScopeChange={setScope}
				/>

				<div
					class="mt-1 border-t border-[color:var(--rule)] px-3 pt-3 pb-1 text-sm font-semibold text-[var(--dark)]"
				>
					Trending
				</div>
				<Command.Group class="px-1 pb-1">
					{#each isMobile.current ? PUBLIC_POPULAR_SEARCHES.slice(0, 3) : PUBLIC_POPULAR_SEARCHES as term (term)}
						<Command.Item
							value={`popular:${term}`}
							onSelect={() => void navigate(buildScopedSearchHref(term, selectedScope))}
							class="rounded-md px-2 py-2 aria-selected:bg-[color-mix(in_srgb,var(--color-lakebed-950)_8%,white)] aria-selected:text-[var(--dark)]"
						>
							<SearchIcon class="h-3.5 w-3.5 shrink-0 text-[var(--mid)]" />
							<span class="truncate text-sm font-medium text-[var(--dark)]">{term}</span>
						</Command.Item>
					{/each}
				</Command.Group>

				<div
					class="mt-1 border-t border-[color:var(--rule)] px-3 pt-3 pb-1 text-sm font-semibold text-[var(--dark)]"
				>
					Jump to
				</div>
				<Command.Group class="px-1 pb-1">
					{#each isMobile.current ? quickLinks.slice(0, 2) : quickLinks as link (link.id)}
						<Command.Item
							value={`quick:${link.id}`}
							onSelect={() => void navigate(link.href)}
							class="rounded-md px-2 py-2 aria-selected:bg-[color-mix(in_srgb,var(--color-lakebed-950)_8%,white)] aria-selected:text-[var(--dark)]"
						>
							<span class="truncate text-sm font-medium text-[var(--dark)]">{link.label}</span>
							<span class="ml-auto hidden truncate text-sm text-[var(--mid)] sm:inline">
								{link.meta}
							</span>
						</Command.Item>
					{/each}
				</Command.Group>
			{:else if loading}
				<div class="px-4 py-6 text-sm text-[var(--mid)]">Searching…</div>
			{:else if errorMessage}
				<div class="px-4 py-6 text-sm text-[var(--color-ember-700)]">{errorMessage}</div>
			{:else}
				{#if search?.experience.degraded && search.experience.degradedLabel}
					<div
						class="mb-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950"
					>
						{search.experience.degradedLabel}
					</div>
				{/if}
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
			{/if}
		</Command.List>

		{#if !isMobile.current}
			<div
				class="flex items-center gap-3 border-t border-[color:var(--rule)] px-4 py-2 text-xs text-[var(--mid)]"
			>
				<span><kbd class="font-sans">↑↓</kbd> navigate</span>
				<span><kbd class="font-sans">↵</kbd> open</span>
				{#if selectedScope !== 'all'}
					<span><kbd class="font-sans">⌫</kbd> clear scope</span>
				{/if}
				<span><kbd class="font-sans">esc</kbd> close</span>
			</div>
		{/if}
	</Command.Root>
{/snippet}

{#if isMobile.current}
	<Drawer.Root
		bind:open={
			() => open,
			(value) => {
				open = value;
				if (!value) clearSearchState();
			}
		}
	>
		<Drawer.Content
			class="max-h-[70vh] overflow-hidden border-[color:var(--rule)] bg-[var(--background)] p-0 shadow-xl"
		>
			<Drawer.Header class="sr-only">
				<Drawer.DrawerTitle>Search Knowledge Basket</Drawer.DrawerTitle>
				<Drawer.DrawerDescription>
					Search across events, funding, Red Pages, jobs, and toolbox resources.
				</Drawer.DrawerDescription>
			</Drawer.Header>
			{@render searchSurface()}
		</Drawer.Content>
	</Drawer.Root>
{:else}
	<Dialog.Root
		bind:open={
			() => open,
			(value) => {
				open = value;
				if (!value) clearSearchState();
			}
		}
	>
		<Dialog.Content
			class="max-w-[min(40rem,calc(100vw-2rem))] overflow-hidden rounded-lg border-[color:var(--rule)] bg-[var(--background)] p-0 shadow-xl sm:max-w-[min(40rem,calc(100vw-2rem))]"
		>
			<Dialog.Header class="sr-only">
				<Dialog.Title>Search Knowledge Basket</Dialog.Title>
				<Dialog.Description>
					Search across events, funding, Red Pages, jobs, and toolbox resources.
				</Dialog.Description>
			</Dialog.Header>
			{@render searchSurface()}
		</Dialog.Content>
	</Dialog.Root>
{/if}
