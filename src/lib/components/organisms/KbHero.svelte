<script lang="ts">
	import type { Snippet } from 'svelte';
	import { getPublicAssetBaseUrl } from '$lib/config/public-assets';
	import HeroView from './hero/HeroView.svelte';
	import { resolveHeroImage, type HeroCoil } from './hero/hero';
	import type { HomepageHeroAppearance } from '$lib/data/wordpress-homepage';

	let {
		coil = 'home',
		eyebrow,
		title,
		description,
		weave,
		stats,
		bgImage,
		appearance
	}: {
		coil?: HeroCoil;
		eyebrow?: string;
		title?: string;
		description?: string;
		weave?: Snippet;
		stats?: Snippet;
		bgImage?: string;
		appearance?: Partial<HomepageHeroAppearance>;
	} = $props();
	const image = $derived(resolveHeroImage(coil, bgImage, bgImage ? '' : getPublicAssetBaseUrl()));
</script>

<HeroView {coil} {eyebrow} {title} {description} {image} {weave} {stats} {appearance} />
