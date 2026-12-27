<script lang="ts">
	import type { Snippet } from 'svelte';
	import {
		getPlaceholderImageSrcset,
		DEFAULT_SIZES_HERO,
		LANDSCAPE_PLACEHOLDERS
	} from '$lib/data/placeholders';

	/**
	 * Shared hero for public detail pages. Render it outside the page's max-width wrapper.
	 *
	 * A listing's own image is shown whole beside the title, because uploads are often posters,
	 * covers or logos that a full-width crop would ruin. With no image, or when the image is a
	 * logo, a landscape photograph fills the hero instead.
	 */

	function hashKey(key: string): number {
		let h = 0;
		for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
		return Math.abs(h);
	}

	let {
		title,
		subtitle = undefined,
		bannerImages = [],
		selectedBannerIndex = 0,
		onSelectBanner = undefined,
		galleryLabel = 'Gallery',
		imageKind = 'photo',
		placeholderKey = undefined,
		badges,
		extras,
		logo
	}: {
		title: string;
		subtitle?: string;
		bannerImages?: string[];
		selectedBannerIndex?: number;
		onSelectBanner?: (index: number) => void;
		galleryLabel?: string;
		/** `logo` puts the image on a white plate over the landscape. */
		imageKind?: 'photo' | 'logo';
		/** Stable string used to pick the landscape. Defaults to `title`. */
		placeholderKey?: string;
		badges?: Snippet;
		extras?: Snippet;
		logo?: Snippet;
	} = $props();

	const activeBanner = $derived(bannerImages[selectedBannerIndex] ?? bannerImages[0] ?? '');
	const placeholderIndex = $derived(
		hashKey(placeholderKey ?? title ?? '') % Math.max(LANDSCAPE_PLACEHOLDERS.length, 1)
	);
	const landscape = $derived(
		activeBanner && imageKind === 'photo'
			? null
			: getPlaceholderImageSrcset(placeholderIndex, { sizes: DEFAULT_SIZES_HERO })
	);
</script>

<header class="coil-hero" class:has-landscape={!!landscape}>
	{#if landscape}
		<img
			src={landscape.src}
			srcset={landscape.srcSet}
			sizes={landscape.sizes}
			alt=""
			class="coil-hero-landscape"
			fetchpriority="high"
			decoding="async"
		/>
		<div class="coil-hero-scrim" aria-hidden="true"></div>
	{/if}

	<div class="coil-hero-content">
		{#if logo}
			<div class="coil-hero-logo">{@render logo()}</div>
		{/if}
		<div class="coil-hero-copy">
			{#if badges}
				<div class="coil-hero-tags">{@render badges()}</div>
			{/if}
			<h1 class="coil-hero-title">{title}</h1>
			{#if subtitle}
				<p class="coil-hero-subtitle">{subtitle}</p>
			{/if}
			{#if extras}
				<div class="coil-hero-extras">{@render extras()}</div>
			{/if}
		</div>

		{#if activeBanner}
			<div class="coil-hero-media">
				<img
					src={activeBanner}
					alt=""
					class="coil-hero-image"
					class:coil-hero-image--logo={imageKind === 'logo'}
					decoding="async"
				/>
				{#if bannerImages.length > 1 && onSelectBanner}
					<div class="coil-hero-thumbs" role="group" aria-label={galleryLabel}>
						{#each bannerImages as url, i (url + i)}
							<button
								type="button"
								class="coil-hero-thumb"
								aria-label="View image {i + 1}"
								aria-pressed={i === selectedBannerIndex}
								onclick={() => onSelectBanner?.(i)}
							>
								<img src={url} alt="" loading="lazy" />
							</button>
						{/each}
					</div>
				{/if}
			</div>
		{/if}
	</div>
</header>

<style>
	.coil-hero {
		position: relative;
		display: flex;
		align-items: flex-end;
		width: 100%;
		overflow: hidden;
		background: var(--navy);
		color: white;
	}
	.coil-hero.has-landscape {
		min-height: 15rem;
	}
	.coil-hero-landscape,
	.coil-hero-scrim {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.coil-hero-landscape {
		object-fit: cover;
	}
	.coil-hero-scrim {
		background: linear-gradient(
			to top,
			color-mix(in srgb, var(--navy) 92%, transparent) 0%,
			color-mix(in srgb, var(--navy) 70%, transparent) 50%,
			color-mix(in srgb, var(--navy) 15%, transparent) 100%
		);
	}

	.coil-hero-content {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 1.25rem;
		width: 100%;
		max-width: 1200px;
		margin: 0 auto;
		padding: 1.5rem 1.25rem;
	}
	.coil-hero-copy {
		flex: 1 1 auto;
		min-width: 0;
		max-width: 46rem;
	}

	@media (max-width: 767px) {
		.coil-hero-logo {
			zoom: 0.65;
		}
	}

	.coil-hero-tags {
		display: flex;
		flex-wrap: wrap;
		gap: 0.375rem;
		margin-bottom: 0.75rem;
	}
	/* Pages pass spans with these classes in the badges snippet. */
	.coil-hero-tags :global(.kb-coil-tag) {
		display: inline-flex;
		align-items: center;
		padding: 0.1875rem 0.5rem;
		border-radius: 0.25rem;
		background: color-mix(in srgb, white 20%, var(--navy));
		color: white;
		font-size: 0.875rem;
		font-weight: 600;
		line-height: 1.4;
	}
	.coil-hero-tags :global(.kb-coil-tag--accent),
	.coil-hero-tags :global(.kb-coil-tag--urgent) {
		background: var(--color-flicker-100);
		color: var(--color-flicker-900);
	}
	.coil-hero-tags :global(.kb-coil-tag--free) {
		background: var(--color-pinyon-100);
		color: var(--color-pinyon-800);
	}

	.coil-hero-title {
		margin: 0;
		color: white;
		font-family: var(--font-serif);
		font-size: clamp(1.625rem, 1.2rem + 1.8vw, 2.5rem);
		font-weight: 700;
		line-height: 1.18;
		overflow-wrap: anywhere;
		text-wrap: balance;
	}
	.coil-hero-subtitle {
		margin: 0.5rem 0 0;
		font-size: 1.0625rem;
		line-height: 1.5;
	}
	.coil-hero-extras {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 1.25rem;
		margin-top: 0.375rem;
		font-size: 1rem;
	}

	/* The image keeps its own proportions; the box only caps its size. */
	.coil-hero-media {
		display: flex;
		flex: none;
		flex-direction: column;
		gap: 0.5rem;
		max-width: 100%;
	}
	.coil-hero-image {
		display: block;
		width: auto;
		max-width: 100%;
		height: auto;
		max-height: 17rem;
		border-radius: 0.5rem;
		object-fit: contain;
	}
	.coil-hero-image--logo {
		box-sizing: border-box;
		max-width: min(100%, 16rem);
		max-height: 8rem;
		padding: 1rem;
		background: white;
	}
	.coil-hero-thumbs {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}
	.coil-hero-thumb {
		width: 3.5rem;
		height: 3.5rem;
		padding: 0;
		overflow: hidden;
		border: 2px solid transparent;
		border-radius: 0.375rem;
		background: white;
		cursor: pointer;
	}
	.coil-hero-thumb[aria-pressed='true'] {
		border-color: var(--color-flicker-400);
	}
	.coil-hero-thumb:focus-visible {
		outline: 3px solid white;
		outline-offset: 2px;
	}
	.coil-hero-thumb img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	@media (min-width: 768px) {
		.coil-hero.has-landscape {
			min-height: 20rem;
		}
		.coil-hero-content {
			flex-direction: row;
			align-items: center;
			gap: 2rem;
			padding: 2.5rem 1.5rem;
		}
		.coil-hero.has-landscape .coil-hero-content {
			align-items: flex-end;
		}
		.coil-hero-media {
			max-width: 42%;
			margin-left: auto;
		}
		.coil-hero-image:not(.coil-hero-image--logo) {
			max-height: 20rem;
		}
	}
</style>
