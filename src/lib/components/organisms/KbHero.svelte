<script lang="ts">
	import type { Snippet } from 'svelte';
	import { heroes } from '$lib/assets/heroes';

	interface Props {
		coil?: keyof typeof heroes;
		eyebrow?: string;
		title?: string;
		description?: string;
		stats?: Snippet;
	}

	let { coil = 'home', eyebrow, title, description, stats }: Props = $props();

	const photo = $derived(heroes[coil]);
</script>

<section
	class="hero relative flex flex-col justify-end overflow-hidden px-4 py-7 sm:px-6 sm:py-9 lg:px-10"
	style:--shade={photo.shade}
	style:--tint={photo.tint}
>
	<img
		src={photo.src}
		srcset={`${photo.small} 640w, ${photo.src} 1280w`}
		sizes="100vw"
		alt=""
		class="absolute inset-0 h-full w-full object-cover"
		style:object-position={`center ${photo.position}%`}
		fetchpriority="high"
	/>

	<div class="relative z-[1] max-w-[680px]">
		{#if eyebrow}
			<p
				class="mb-[10px] font-sans text-[11px] font-bold tracking-[0.12em] text-white uppercase opacity-90"
			>
				{eyebrow}
			</p>
		{/if}
		{#if title}
			<h1
				class="font-display mt-0 mb-1.5 text-3xl leading-[1.15] font-bold text-white sm:text-[38px]"
			>
				{title}
			</h1>
		{/if}
		{#if description}
			<p class="max-w-[520px] text-[15px] leading-relaxed text-white">{description}</p>
		{/if}
		{#if stats}
			<div class="mt-6 flex gap-8">
				{@render stats()}
			</div>
		{/if}
	</div>
</section>

<style>
	.hero {
		background: var(--shade);
	}

	.hero::after {
		content: '';
		position: absolute;
		inset: 0;
		background: linear-gradient(
			to right,
			color-mix(in srgb, var(--shade) 96%, transparent),
			color-mix(in srgb, var(--shade) 82%, transparent) 31rem,
			color-mix(in srgb, var(--tint) 24%, transparent) max(55rem, 90%)
		);
	}

	@media (max-width: 48rem) {
		.hero {
			padding-top: 4.5rem;
		}
		.hero::after {
			background: linear-gradient(
				color-mix(in srgb, var(--tint) 12%, transparent),
				color-mix(in srgb, var(--shade) 76%, transparent) 4.5rem,
				color-mix(in srgb, var(--shade) 96%, transparent)
			);
		}
	}
</style>
