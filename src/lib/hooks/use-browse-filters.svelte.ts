import { goto } from '$app/navigation';
import { page } from '$app/state';
import { onDestroy } from 'svelte';
import type { SearchResponse } from '$lib/server/search-contracts';

export function useBrowseFilters(
	search: () => Pick<SearchResponse, 'request' | 'pagination' | 'facets'>
) {
	// Only the text being typed can differ from the URL.
	let query = $derived(page.url.searchParams.get('q') ?? '');
	let timer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => clearTimeout(timer));

	function activeValues(key: string) {
		return page.url.searchParams.getAll(key).filter(Boolean);
	}

	function update(change?: (params: URLSearchParams) => void) {
		clearTimeout(timer);
		const url = new URL(page.url);
		if (query.trim()) url.searchParams.set('q', query.trim());
		else url.searchParams.delete('q');
		url.searchParams.delete('page');
		change?.(url.searchParams);
		void goto(url, { keepFocus: true, noScroll: true, replaceState: true });
	}

	function toggleFacet(key: string, value: string) {
		update((params) => {
			if (params.getAll(key).includes(value)) params.delete(key, value);
			else params.append(key, value);
			if (key === 'status') {
				if (params.has(key)) params.delete('future');
				else params.set('future', '0');
			}
		});
	}

	function clearFilters() {
		query = '';
		update((params) => {
			for (const facet of search().facets) params.delete(facet.key);
			for (const key of ['subsection', 'future', 'from', 'to']) params.delete(key);
		});
	}

	return {
		get query() {
			return query;
		},
		set query(value: string) {
			query = value;
			clearTimeout(timer);
			timer = setTimeout(update, 220);
		},
		get activeCount() {
			const keys = [...search().facets.map((facet) => facet.key), 'subsection', 'from', 'to'];
			return keys.reduce(
				(count, key) => count + activeValues(key).length,
				search().request.q ? 1 : 0
			);
		},
		get sort() {
			return search().request.sort;
		},
		get pagination() {
			return search().pagination;
		},
		facetOptions: (key: string) =>
			search().facets.find((facet) => facet.key === key)?.buckets ?? [],
		activeValues,
		toggleFacet,
		clearFilters,
		setSection(section: string) {
			update((params) => {
				if (section) params.set('subsection', section);
				else params.delete('subsection');
			});
		}
	};
}
