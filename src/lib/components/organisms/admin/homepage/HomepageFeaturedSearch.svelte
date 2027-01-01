<script lang="ts">
	import { tick } from 'svelte';
	import { Input } from '$lib/components/ui/input/index.js';
	import { coilLabels, type CoilKey } from '$lib/data/kb';
	import Search from '@lucide/svelte/icons/search';
	import ListingImage from '../ListingImage.svelte';
	import {
		MIN_SEARCH_QUERY_LENGTH,
		SEARCH_DEBOUNCE_MS,
		fetchSearchResponse,
		searchGroupsWithResults
	} from '$lib/search/search-client';

	let {
		onadd,
		existingIds
	}: {
		onadd: (item: { coil: CoilKey; itemId: string; title: string }, imageUrl?: string) => void;
		existingIds: string[];
	} = $props();

	let searchQuery = $state('');
	type Result = {
		coil: CoilKey;
		itemId: string;
		title: string;
		about: string;
		imageUrl?: string;
	};
	let searchResults = $state<Result[]>([]);
	let searchOpen = $state(false);
	let searching = $state(false);
	let nothing = $state('');
	let field = $state<HTMLInputElement | null>(null);
	let list = $state<HTMLUListElement | null>(null);
	let timer: ReturnType<typeof setTimeout> | undefined;

	async function runSearch(query: string) {
		if (query.trim().length < MIN_SEARCH_QUERY_LENGTH) {
			searchResults = [];
			searchOpen = false;
			searching = false;
			return;
		}
		searching = true;
		nothing = '';
		try {
			const payload = await fetchSearchResponse(fetch, {
				q: query.trim(),
				surface: 'autocomplete',
				scope: 'all',
				limit: 5,
				sort: 'relevance'
			});
			// A slow answer to words that have changed since is dropped.
			if (query !== searchQuery) return;
			searchResults = searchGroupsWithResults(payload.groups)
				.filter((group) => ['events', 'funding', 'jobs', 'redpages', 'toolbox'].includes(group.key))
				.flatMap((group) =>
					group.results.map((item) => ({
						coil: group.key as CoilKey,
						itemId: item.id,
						title: item.title,
						about: item.presentation.subtitle,
						imageUrl: item.imageUrl
					}))
				);
			if (!searchResults.length) nothing = `No published listing matches “${query.trim()}”.`;
		} catch {
			if (query !== searchQuery) return;
			searchResults = [];
			nothing = 'The search did not work. Try again.';
		} finally {
			if (query === searchQuery) {
				searching = false;
				searchOpen = true;
			}
		}
	}

	function onSearchInput(event: Event) {
		searchQuery = (event.currentTarget as HTMLInputElement).value;
		clearTimeout(timer);
		if (searchQuery.trim().length < MIN_SEARCH_QUERY_LENGTH) return void runSearch(searchQuery);
		// The matches on screen are for the words before.
		searching = true;
		timer = setTimeout(() => void runSearch(searchQuery), SEARCH_DEBOUNCE_MS);
	}

	function handleAdd({ coil, itemId, title, imageUrl }: Result) {
		onadd({ coil, itemId, title }, imageUrl);
		searchQuery = '';
		searchResults = [];
		searching = false;
		nothing = '';
		searchOpen = false;
		field?.focus();
	}

	/** Up and down go through the box and the matches; Escape goes back to the box. */
	async function onkeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			field?.focus();
			searchOpen = false;
		} else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			// After Escape, Down opens the matches again.
			if (event.key === 'ArrowDown' && searchResults.length) searchOpen = true;
			await tick();
			const stops = [field, ...(list?.querySelectorAll<HTMLElement>('button:enabled') ?? [])];
			const at = stops.indexOf(document.activeElement as HTMLInputElement);
			stops[at + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
		} else if (event.key === 'Enter' && event.target === field) {
			// Enter here adds the first match. It must not save the page.
			event.preventDefault();
			const first = searchResults.find(({ itemId }) => !existingIds.includes(itemId));
			if (first && searchOpen && !searching) handleAdd(first);
		}
	}
</script>

<div
	class="relative"
	onfocusout={(event) => {
		if (!event.currentTarget.contains(event.relatedTarget as Node | null)) searchOpen = false;
	}}
>
	<Search
		aria-hidden="true"
		class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-[var(--mid)]"
	/>
	<Input
		bind:ref={field}
		value={searchQuery}
		oninput={onSearchInput}
		onfocus={() => (searchOpen = searchResults.length > 0 || !!nothing)}
		{onkeydown}
		aria-label="Find a published listing to add"
		placeholder="Find a published listing to add…"
		class="pl-8"
	/>
	<p class="sr-only" role="status">{searching ? 'Searching' : searchOpen ? nothing : ''}</p>
	{#if searchOpen}
		<ul
			bind:this={list}
			class="absolute inset-x-0 top-full z-20 mt-1 max-h-72 overflow-y-auto rounded-md border bg-white p-1 shadow-md"
		>
			{#each searchResults as result (result.itemId)}
				<li>
					<button
						type="button"
						class="flex min-h-10 w-full items-center gap-3 rounded px-2 text-left text-sm hover:bg-muted focus-visible:bg-muted disabled:text-[var(--mid)]"
						{onkeydown}
						onclick={() => handleAdd(result)}
						disabled={existingIds.includes(result.itemId)}
					>
						<ListingImage
							item={{ imageUrl: result.imageUrl, status: 'published' }}
							kind={result.coil}
						/>
						<span class="min-w-0 flex-1 py-1">
							<span class="block truncate font-medium">{result.title}</span>
							{#if result.about}<span class="block truncate text-xs text-[var(--mid)]"
									>{result.about}</span
								>{/if}
						</span>
						<span class="shrink-0 text-[0.8125rem] text-[var(--mid)]"
							>{existingIds.includes(result.itemId) ? 'Added' : coilLabels[result.coil]}</span
						>
					</button>
				</li>
			{:else}
				<li class="px-2 py-2 text-sm text-[var(--mid)]">{nothing}</li>
			{/each}
		</ul>
	{/if}
</div>
