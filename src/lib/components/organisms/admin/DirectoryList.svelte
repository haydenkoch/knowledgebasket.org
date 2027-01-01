<script lang="ts">
	import type { Snippet } from 'svelte';
	import AdminRow from './AdminRow.svelte';
	import ListToolbar from './ListToolbar.svelte';
	import Pager from './Pager.svelte';
	let {
		area,
		records,
		total,
		currentPage,
		search,
		sort,
		pageSize,
		actions
	}: {
		area: 'organizations' | 'venues';
		records: {
			id: string;
			name: string;
			logoUrl?: string | null;
			imageUrl?: string | null;
			/** Listings or events that name this record. */
			linked: number;
			details: (string | null | undefined)[];
		}[];
		total: number;
		currentPage: number;
		search: string;
		sort: 'name' | 'updated';
		pageSize: number;
		actions?: Snippet;
	} = $props();
	const title = $derived(area === 'organizations' ? 'Organizations' : 'Venues');
	const linkedNoun = $derived(area === 'organizations' ? 'listing' : 'event');
	const sorts = { name: 'A to Z', updated: 'Last updated' };
	let sortOpen = $state(false);
	const address = (search: string, sort: string) => {
		const params = new URLSearchParams();
		if (search) params.set('search', search);
		if (sort !== 'name') params.set('sort', sort);
		return `/admin/${area}${params.size ? '?' + params : ''}`;
	};
</script>

<ListToolbar
	{title}
	count={total}
	{search}
	{actions}
	keep={sort === 'name' ? {} : { sort }}
	filtersLabel="Sort"
	bind:filtersOpen={sortOpen}
	chips={sort === 'name'
		? []
		: [{ text: sorts[sort], href: address(search, 'name'), label: 'Reset sorting' }]}
>
	{#snippet filters()}
		{#each Object.entries(sorts) as [value, label] (value)}
			<a
				href={address(search, value)}
				aria-current={sort === value ? 'true' : undefined}
				class="block rounded px-2 py-1.5 text-sm hover:bg-muted aria-[current]:bg-[var(--color-lakebed-100)] aria-[current]:font-semibold"
				onclick={() => (sortOpen = false)}>{label}</a
			>
		{/each}
	{/snippet}
</ListToolbar>
{#if records.length}
	<ul class="divide-y divide-border border-y border-border">
		{#each records as record (record.id)}
			<AdminRow
				href="/admin/{area}/{record.id}"
				title={record.name}
				image={record}
				details={record.details}
			>
				{#snippet aside()}
					<span class="tabular-nums"
						>{record.linked || 'No'} {linkedNoun}{record.linked === 1 ? '' : 's'}</span
					>
				{/snippet}
			</AdminRow>
		{/each}
	</ul>
{:else}
	<p class="py-10 text-center text-sm text-[var(--mid)]" role="status">
		No {area} found. <a class="font-medium text-link" href="/admin/{area}">Show all {area}</a>
	</p>
{/if}
<Pager {total} current={currentPage} {pageSize} />
