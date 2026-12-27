<script lang="ts">
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { coilLabels, coilPaths, type CoilKey } from '$lib/data/kb';
	import { Button } from '$lib/components/ui/button/index.js';
	import SearchIcon from '@lucide/svelte/icons/search';

	const status = $derived(page.status);
	const isNotFound = $derived(status === 404);
	const heading = $derived(isNotFound ? 'Page not found' : 'Something went wrong');
	const message = $derived(
		isNotFound
			? 'This listing may have moved, expired, or the link may be typed wrong.'
			: page.error?.message || 'We could not load this page right now. Try again in a moment.'
	);
	const pageTitle = $derived(
		isNotFound ? 'Page not found | Knowledge Basket' : `Error ${status} | Knowledge Basket`
	);
</script>

<svelte:head>
	<title>{pageTitle}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<section class="mx-auto max-w-2xl px-5 py-16 sm:py-24">
	<p class="mb-2 font-sans text-sm font-semibold text-[var(--mid)]">
		Error {status}
	</p>
	<h1 class="mb-3 font-serif text-3xl leading-tight font-bold text-[var(--navy)] sm:text-[2.25rem]">
		{heading}
	</h1>
	<p class="mb-8 max-w-prose text-base leading-relaxed text-[var(--mid)]">
		{message}
	</p>

	<form action="/search" method="GET" class="mb-8">
		<label for="error-search" class="sr-only">Search Knowledge Basket</label>
		<div
			class="flex items-center gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] p-1.5 pl-3 focus-within:ring-2 focus-within:ring-[var(--ring)]"
		>
			<SearchIcon class="size-4 shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
			<input
				id="error-search"
				type="search"
				name="q"
				placeholder="Search all sections"
				class="w-full min-w-0 bg-transparent text-base text-[var(--foreground)] focus:outline-none"
			/>
			<Button type="submit">Search</Button>
		</div>
	</form>

	<div class="border-t border-[var(--border)] pt-6">
		<p class="mb-3 font-sans text-base font-semibold text-[var(--navy)]">Browse a section</p>
		<div class="flex flex-wrap gap-2">
			<Button href={resolve('/')} variant="outline">Home</Button>
			{#each Object.entries(coilLabels) as [key, label] (key)}
				<Button href={resolve(`/${coilPaths[key as CoilKey]}`)} variant="outline">
					{label}
				</Button>
			{/each}
		</div>
	</div>
</section>
