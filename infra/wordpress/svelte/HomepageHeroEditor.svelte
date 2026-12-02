<script lang="ts">
	import HeroView from '$lib/components/organisms/hero/HeroView.svelte';
	import HomepageStats from '$lib/components/organisms/hero/HomepageStats.svelte';
	import HomepageWeave from '$lib/components/organisms/hero/HomepageWeave.svelte';
	import { resolveHeroImage } from '$lib/components/organisms/hero/hero';
	import type { HomepageHero, HomepageCounts } from '$lib/data/wordpress-homepage';

	let {
		attributes,
		counts,
		assetBaseUrl
	}: {
		attributes: HomepageHero;
		counts: HomepageCounts | null;
		assetBaseUrl: string;
	} = $props();
	const image = $derived(resolveHeroImage(attributes.palette, attributes.imageUrl, assetBaseUrl));
</script>

{#snippet weave()}<HomepageWeave />{/snippet}
{#snippet stats()}<HomepageStats {counts} kinds={attributes.statKinds} />{/snippet}

<HeroView
	coil={attributes.palette}
	{image}
	{weave}
	appearance={attributes}
	stats={attributes.showStats && attributes.statKinds.length ? stats : undefined}
	editing
/>
