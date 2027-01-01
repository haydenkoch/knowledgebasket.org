<script lang="ts">
	import type { ComponentProps, Snippet } from 'svelte';
	import type { Kind } from './kinds';
	import ListingImage from './ListingImage.svelte';

	/** One record in a list: thumbnail, title, one quiet line of details, then status or time. */
	let {
		href,
		title,
		image,
		kind,
		details = [],
		aside,
		children
	}: {
		href: string;
		title: string;
		/** Leave out for records that never have a picture. */
		image?: ComponentProps<typeof ListingImage>['item'];
		/** What it is, for its icon when there is no picture. */
		kind?: Kind;
		details?: (string | null | undefined | false)[];
		aside?: Snippet;
		/** An extra line, such as an error, under the details. */
		children?: Snippet;
	} = $props();
	const shown = $derived(details.filter(Boolean));
</script>

<li>
	<a
		{href}
		class="-mx-2 flex min-h-14 items-center gap-3 rounded-md px-2 py-2 text-sm hover:bg-[var(--color-granite-50)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
	>
		{#if image || kind}<ListingImage item={image ?? {}} {kind} fallback={title} />{/if}
		<div class="min-w-0 flex-1">
			<p class="truncate font-medium text-[var(--dark)]" {title}>
				{title}
			</p>
			{#if shown.length}
				<p class="truncate text-[0.8125rem] text-[var(--mid)]">
					{#each shown as detail, i (i)}<span class:ml-2={i > 0}>{i ? ' ' : ''}{detail}</span
						>{/each}
				</p>
			{/if}
			{@render children?.()}
		</div>
		{#if aside}<div
				class="flex shrink-0 flex-col items-end gap-0.5 text-[0.8125rem] text-[var(--mid)] sm:flex-row sm:items-center sm:gap-5"
			>
				{@render aside()}
			</div>{/if}
	</a>
</li>
