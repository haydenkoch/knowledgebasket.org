<script lang="ts">
	import Search from '@lucide/svelte/icons/search';
	import AdminPageHeader from '$lib/components/organisms/admin/AdminPageHeader.svelte';
	import AdminRow from '$lib/components/organisms/admin/AdminRow.svelte';
	import { kindOf } from '$lib/components/organisms/admin/kinds';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Test public search | KB Admin</title></svelte:head>

<div class="max-w-4xl pb-8">
	<AdminPageHeader title="Test public search" />
	<form method="GET" role="search" data-sveltekit-keepfocus class="flex items-center gap-2">
		<div class="relative min-w-0 flex-1">
			<Search
				aria-hidden="true"
				class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-[var(--mid)]"
			/>
			<Input
				class="pl-8"
				type="search"
				name="q"
				maxlength={256}
				value={data.query}
				aria-label="Search as a visitor"
				placeholder="Search as a visitor…"
				required
			/>
		</div>
		<Button type="submit">Search</Button>
	</form>
	{#each data.groups as group (group.key)}
		<section class="mt-4">
			<h2 class="text-sm font-semibold">
				{group.label}
				<span class="font-normal text-[var(--mid)] tabular-nums"
					>{group.total > group.results.length
						? `${group.results.length} of ${group.total}`
						: group.total}</span
				>
			</h2>
			<ul class="mt-1 divide-y border-y">
				{#each group.results as result (result.id)}
					<AdminRow href={result.href} title={result.title} kind={kindOf(group.key)} />
				{/each}
			</ul>
			{#if group.total > group.results.length}
				<a
					class="inline-flex min-h-8 items-center text-sm text-link"
					href="/search?q={encodeURIComponent(data.query)}&coil={group.key}"
					target="_blank"
					rel="noreferrer">See all {group.total} on the site</a
				>
			{/if}
		</section>
	{:else}
		<p class="mt-3 text-sm wrap-anywhere text-[var(--mid)]" role="status">
			{data.query
				? `Visitors find nothing for “${data.query}”. Check that the listing is published and not hidden.`
				: 'Results appear here as visitors see them. Only published listings can be found.'}
		</p>
	{/each}
</div>
