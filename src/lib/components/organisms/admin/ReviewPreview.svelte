<script lang="ts">
	import type { Snippet } from 'svelte';
	import { formatDateTime, timeAgo } from '$lib/admin/labels';
	import type { ReviewEntry } from '$lib/admin/review';
	import ListingImage from './ListingImage.svelte';

	/** A pending listing with its picture, facts and description, as visitors would read it. */
	let {
		entry,
		heading = 'h2',
		meta,
		note,
		children
	}: {
		entry: ReviewEntry;
		heading?: 'h1' | 'h2';
		meta?: Snippet;
		/** What to look at before deciding. */
		note?: Snippet;
		children?: Snippet;
	} = $props();
	const outside = $derived(
		entry.imageUrl && URL.canParse(entry.imageUrl) ? new URL(entry.imageUrl) : undefined
	);
</script>

<div class="max-w-2xl flex-1 pb-6 wrap-anywhere">
	<svelte:element
		this={heading}
		id="review-title"
		tabindex="-1"
		class="py-0.5 text-xl leading-7 font-semibold focus:outline-none">{entry.title}</svelte:element
	>
	<div class="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.8125rem] text-[var(--mid)]">
		<span class:lg:hidden={heading === 'h2'}>{entry.type}</span>
		{#if entry.at}<time datetime={entry.at} title={formatDateTime(entry.at)}
				>Received {timeAgo(entry.at).toLowerCase()}</time
			>{/if}
		{@render meta?.()}
	</div>
	{@render note?.()}
	<!-- At its own size: a small logo stretched across the page is only a blur. -->
	<div
		class="mt-4 not-has-[*]:hidden [&_img]:aspect-auto! [&_img]:h-auto! [&_img]:max-h-60! [&_img]:w-auto! [&_img]:max-w-full! [&_img]:object-contain!"
	>
		<ListingImage item={entry} large />
		{#if outside?.protocol === 'https:' || outside?.protocol === 'http:'}
			<p class="hidden text-[0.8125rem] text-[var(--mid)] only:block">
				The picture is on {outside.hostname.replace(/^www\./, '')}.
				<a
					class="font-medium text-link hover:text-primary"
					href={outside.href}
					target="_blank"
					rel="external noreferrer">View picture</a
				>
			</p>
		{/if}
	</div>
	{#if entry.facts.length}
		<dl class="mt-4 grid grid-cols-[7rem_minmax(0,1fr)] gap-y-1.5 text-sm">
			{#each entry.facts as fact (fact.label + fact.value)}
				<dt class="text-[var(--mid)]">{fact.label}</dt>
				<dd>
					{#if fact.href}<a
							class="text-link hover:text-primary"
							href={fact.href}
							target="_blank"
							rel="external noreferrer">{fact.value}</a
						>{:else}{fact.value}{/if}
				</dd>
			{/each}
		</dl>
	{/if}
	{#if entry.html}
		<!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitized by reviewHtml on the server -->
		<div
			class="prose prose-sm mt-4 max-w-prose text-[var(--dark)] [&_:is(td,th)]:pr-4 [&_:is(td,th)]:text-left [&_:is(td,th)]:align-top"
		>
			{@html entry.html}
		</div>
	{/if}
	{@render children?.()}
</div>
