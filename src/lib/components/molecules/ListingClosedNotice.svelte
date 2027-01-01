<script lang="ts">
	import { formatDisplayDate } from '$lib/utils/display.js';

	let {
		noun,
		closedAt,
		cancelled = false,
		browseHref,
		browseLabel
	}: {
		/** What closed, in a sentence: "job", "funding opportunity". */
		noun: string;
		closedAt?: string | null;
		cancelled?: boolean;
		browseHref: string;
		browseLabel: string;
	} = $props();

	const closedOn = $derived(
		closedAt
			? formatDisplayDate(
					closedAt,
					{ month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/Los_Angeles' },
					''
				)
			: ''
	);
</script>

<div class="kb-listing-closed" role="status">
	<p>
		{#if cancelled}
			This {noun} has been cancelled.
		{:else if closedOn}
			This {noun} closed on {closedOn} and is no longer accepting applications.
		{:else}
			This {noun} is closed and no longer accepting applications.
		{/if}
		<a href={browseHref}>{browseLabel}</a>
	</p>
</div>

<style>
	.kb-listing-closed {
		margin: 1rem 0 0;
		padding: 0.75rem 1rem;
		border-radius: 6px;
		background: var(--muted);
		color: var(--foreground);
		font-size: 0.9375rem;
		line-height: 1.5;
	}
	.kb-listing-closed a {
		margin-left: 0.25rem;
		color: var(--link);
		font-weight: 600;
	}
	.kb-listing-closed a:hover {
		color: var(--navy);
	}
</style>
