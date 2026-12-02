<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HeroCoil, HeroImage } from './hero';
	import type { HomepageHeroAppearance } from '$lib/data/wordpress-homepage';
	let {
		coil = 'home',
		eyebrow,
		title,
		description,
		image,
		weave,
		stats,
		editing = false,
		appearance = {}
	}: {
		coil?: HeroCoil;
		eyebrow?: string;
		title?: string;
		description?: string;
		image: HeroImage;
		weave?: Snippet;
		stats?: Snippet;
		editing?: boolean;
		appearance?: Partial<HomepageHeroAppearance>;
	} = $props();
</script>

<section class="kb-shared-hero" data-palette={coil}>
	<img
		src={image.src}
		srcset={image.srcSet}
		sizes={image.sizes}
		alt=""
		aria-hidden="true"
		class="kb-hero-background"
		loading="eager"
		fetchpriority="high"
		draggable="false"
		style:object-position="{(appearance.imagePositionX ?? 0.5) * 100}% {(appearance.imagePositionY ??
			0.5) * 100}%"
	/>
	<div class="kb-hero-overlay" style:opacity={(appearance.overlayOpacity ?? 82) / 100}></div>
	{#if weave && (appearance.showPattern ?? true)}
		<div
			class="kb-hero-weave"
			aria-hidden="true"
			style:left="{appearance.patternX ?? 100}%"
			style:top="{appearance.patternY ?? 0}px"
			style:opacity={(appearance.patternOpacity ?? 12) / 100}
			style:transform="translateX(-{appearance.patternX ?? 100}%) scale({(appearance.patternScale ??
				100) / 100})"
		>
			{@render weave()}
		</div>
	{/if}
	<div class="kb-hero-content">
		{#if editing}
			<!-- Gutenberg owns only the children of these stable portal targets. -->
			<div data-kb-hero-field="eyebrow"></div>
			<div data-kb-hero-field="title"></div>
			<div data-kb-hero-field="description"></div>
		{:else}
			{#if eyebrow}<p class="kb-shared-eyebrow">{eyebrow}</p>{/if}
			{#if title}<h1 class="kb-shared-title">{title}</h1>{/if}
			{#if description}<p class="kb-shared-description">{description}</p>{/if}
		{/if}
		{#if stats}<div class="kb-shared-stats">{@render stats()}</div>{/if}
	</div>
</section>

<style>
	.kb-shared-hero {
		position: relative;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		overflow: hidden;
		padding: 56px 16px 48px;
		box-sizing: border-box;
		font-family: var(--font-sans);
		font-size: 16px;
		line-height: 1.65;
		color: white;
		--hero-start: var(--color-lakebed-950);
		--hero-end: var(--color-lakebed-800);
	}
	.kb-shared-hero[data-palette='funding'] {
		--hero-start: var(--color-flicker-900);
		--hero-end: var(--color-flicker-100);
	}
	.kb-shared-hero[data-palette='jobs'] {
		--hero-start: var(--color-pinyon-800);
		--hero-end: var(--color-pinyon-200);
	}
	.kb-shared-hero[data-palette='redpages'] {
		--hero-start: var(--color-salmonberry-900);
		--hero-end: var(--color-salmonberry-100);
	}
	.kb-shared-hero[data-palette='toolbox'] {
		--hero-start: var(--color-glacier-600);
		--hero-end: var(--color-glacier-200);
	}
	.kb-hero-background,
	.kb-hero-overlay {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}
	.kb-hero-background {
		object-fit: cover;
	}
	.kb-hero-overlay {
		opacity: 0.82;
		background: linear-gradient(135deg, var(--hero-start), var(--hero-end));
	}
	.kb-hero-weave {
		position: absolute;
		top: 0;
		height: 100%;
		width: 340px;
		opacity: 0.12;
		pointer-events: none;
	}
	.kb-hero-content {
		position: relative;
		z-index: 1;
		max-width: 680px;
	}
	.kb-shared-hero :global(.kb-shared-eyebrow) {
		margin: 0 0 10px;
		font: 700 11px/1.5 var(--font-sans);
		letter-spacing: 0.12em;
		text-transform: uppercase;
		color: white;
		opacity: 0.9;
	}
	.kb-shared-hero :global(.kb-shared-title) {
		margin: 0 0 12px;
		font: 700 42px/1.15 var(--font-display);
		letter-spacing: normal;
		color: white;
	}
	.kb-shared-hero :global(.kb-shared-description) {
		max-width: 520px;
		margin: 0;
		font: 400 16px/1.625 var(--font-sans);
		color: rgb(255 255 255 / 95%);
	}
	.kb-shared-stats {
		margin-top: 24px;
		display: flex;
		gap: 32px;
	}
	@media (min-width: 640px) {
		.kb-shared-hero {
			padding-inline: 24px;
		}
	}
	@media (min-width: 1024px) {
		.kb-shared-hero {
			padding-inline: 40px;
		}
	}
</style>
