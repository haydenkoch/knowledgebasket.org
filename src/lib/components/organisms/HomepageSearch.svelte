<script lang="ts">
	import KbSearch from './KbSearch.svelte';
	import type { HomepageSearch } from '$lib/data/wordpress-homepage';
	import { HOMEPAGE_SEARCH_DEFAULTS as defaults } from '$lib/data/wordpress-homepage';
	let { settings = defaults }: { settings?: HomepageSearch } = $props();
	const headingId = $props.id();
	const widths = { compact: '560px', standard: '720px', wide: '960px' };
</script>

<section
	class="kb-homepage-search"
	class:plain={settings.background === 'plain'}
	aria-labelledby={headingId}
>
	<div class="kb-search-inner" style:max-width={widths[settings.width]}>
		<h2 id={headingId} class:sr-only={!settings.heading}>
			{settings.heading || 'Search Knowledge Basket'}
		</h2>
		<KbSearch variant="light" placeholder={settings.placeholder || defaults.placeholder} />
		{#if settings.description}<p>{settings.description}</p>{/if}
	</div>
</section>

<style>
	.kb-homepage-search {
		border-bottom: 1px solid var(--border);
		background: var(--muted);
		padding: 20px 16px 28px;
	}
	.kb-homepage-search.plain {
		background: var(--background);
	}
	.kb-search-inner {
		margin-inline: auto;
	}
	h2:not(.sr-only) {
		margin: 0 0 12px;
		font: 700 24px/1.3 var(--font-display);
	}
	p {
		margin: 8px 0 0;
		font: 400 13px/1.65 var(--font-sans);
		color: var(--muted-foreground);
	}
	@media (min-width: 640px) {
		.kb-homepage-search {
			padding-inline: 24px;
		}
	}
	@media (min-width: 1024px) {
		.kb-homepage-search {
			padding-inline: 40px;
		}
	}
</style>
