<script lang="ts">
	import { getPublicAssetBaseUrl, resolveAbsoluteUrl } from '$lib/config/public-assets';

	type LogoBadgeSize = 'card' | 'hero';
	type LogoTone = 'light' | 'dark';
	type LogoLayout = 'standard' | 'wide';

	let {
		src = null,
		alt = '',
		fallbackText = '?',
		size = 'card',
		containerClass = ''
	}: {
		src?: string | null;
		alt?: string;
		fallbackText?: string;
		size?: LogoBadgeSize;
		containerClass?: string;
	} = $props();

	let logoTone = $state<LogoTone>('light');
	let logoLayout = $state<LogoLayout>('standard');
	let logoImage = $state<HTMLImageElement>();

	const resolvedSrc = $derived(resolveLogoUrl(src));
	const rootClass = $derived(
		`logo-badge logo-badge--${size} logo-badge--${logoTone} ${containerClass}`.trim()
	);
	const imageClass = $derived(
		`logo-badge__image ${logoLayout === 'wide' ? 'logo-badge__image--wide' : 'logo-badge__image--standard'}`
	);

	// The logo can finish loading before this script runs, and the content security policy blocks
	// inline load handlers, so check an already loaded image as well as listening for the event.
	$effect(() => {
		void resolvedSrc;
		logoTone = 'light';
		logoLayout = 'standard';
		const image = logoImage;
		if (!image) return;

		const measure = () => measureLogo(image);
		if (image.complete && image.naturalWidth) measure();
		image.addEventListener('load', measure);
		return () => image.removeEventListener('load', measure);
	});

	function resolveLogoUrl(value: string | null | undefined): string | null {
		const raw = value?.trim();
		if (!raw) return null;

		if (raw.startsWith('/uploads/')) return raw;
		if (raw.startsWith('uploads/')) return `/${raw}`;

		const absolute = resolveAbsoluteUrl(raw) ?? raw;
		try {
			const assetBase = new URL(getPublicAssetBaseUrl());
			const resolved = new URL(absolute, assetBase);
			const basePath = assetBase.pathname.replace(/\/+$/, '');

			if (resolved.origin === assetBase.origin && resolved.pathname.startsWith(`${basePath}/`)) {
				const relativeObjectKey = resolved.pathname.slice(basePath.length + 1);
				return `/uploads/${relativeObjectKey}`;
			}
		} catch {
			// Keep the resolved asset URL when local upload rewriting is not possible.
		}

		return absolute;
	}

	function measureLogo(image: HTMLImageElement) {
		const width = image.naturalWidth || 1;
		const height = image.naturalHeight || 1;
		const aspectRatio = width / height;
		logoLayout = aspectRatio > 1.55 ? 'wide' : 'standard';

		let nextTone: LogoTone = aspectRatio > 1.8 ? 'dark' : 'light';

		try {
			const canvas = document.createElement('canvas');
			const size = 48;
			canvas.width = size;
			canvas.height = size;
			const context = canvas.getContext('2d', { willReadFrequently: true });
			if (!context) {
				logoTone = nextTone;
				return;
			}

			context.clearRect(0, 0, size, size);
			context.drawImage(image, 0, 0, size, size);
			const { data } = context.getImageData(0, 0, size, size);

			let visiblePixels = 0;
			let brightPixels = 0;
			let luminanceSum = 0;

			for (let i = 0; i < data.length; i += 4) {
				const alpha = data[i + 3] / 255;
				if (alpha < 0.08) continue;

				const red = data[i];
				const green = data[i + 1];
				const blue = data[i + 2];
				const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;

				visiblePixels += 1;
				luminanceSum += luminance;
				if (luminance >= 188) brightPixels += 1;
			}

			if (visiblePixels === 0) {
				logoTone = nextTone;
				return;
			}

			const visibleRatio = visiblePixels / (size * size);
			const averageLuminance = luminanceSum / visiblePixels;
			const brightRatio = brightPixels / visiblePixels;

			if (
				(brightRatio > 0.52 && visibleRatio < 0.74) ||
				(averageLuminance > 176 && aspectRatio > 1.35) ||
				(brightRatio > 0.68 && averageLuminance > 160)
			) {
				nextTone = 'dark';
			} else {
				nextTone = 'light';
			}
		} catch {
			// Keep the aspect-ratio fallback when pixel analysis is blocked.
		}

		logoTone = nextTone;
	}
</script>

{#if resolvedSrc}
	<div class={rootClass}>
		<img
			bind:this={logoImage}
			src={resolvedSrc}
			{alt}
			class={imageClass}
			loading="lazy"
			crossorigin="anonymous"
		/>
	</div>
{:else}
	<div class={`${rootClass} logo-badge--fallback`}>
		<span class="logo-badge__fallback">{fallbackText}</span>
	</div>
{/if}

<style>
	.logo-badge {
		display: flex;
		flex: none;
		align-items: center;
		justify-content: center;
		overflow: hidden;
		border-radius: 0.5rem;
	}

	.logo-badge--card {
		width: clamp(2.75rem, 8vw, 3.5rem);
		aspect-ratio: 1;
		border: 1px solid var(--rule);
	}

	.logo-badge--hero {
		width: 112px;
		height: 112px;
		border: 1px solid var(--rule);
	}

	.logo-badge--light {
		background: #fff;
	}

	.logo-badge--dark {
		background: #2a2521;
	}

	.logo-badge--fallback {
		background: var(--forest);
	}

	.logo-badge__image {
		display: block;
		flex: none;
		object-fit: contain;
	}

	.logo-badge__image--standard {
		width: 72%;
		height: 72%;
	}

	.logo-badge__image--wide {
		width: 90%;
		height: 58%;
	}

	.logo-badge__fallback {
		font-size: 1rem;
		font-weight: 700;
		line-height: 1;
		color: white;
	}

	.logo-badge--hero .logo-badge__fallback {
		font-family: var(--font-serif);
		font-size: 2.25rem;
	}

	.logo-badge--card .logo-badge__fallback {
		font-family: var(--font-sans, ui-sans-serif, system-ui, sans-serif);
	}
</style>
