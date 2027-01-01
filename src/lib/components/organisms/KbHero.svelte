<script lang="ts">
	import type { Snippet } from 'svelte';
	import { heroes } from '$lib/assets/heroes';

	interface Props {
		coil?: keyof typeof heroes;
		title?: string;
		description?: string;
		actionHref?: string;
		actionLabel?: string;
		stats?: Snippet;
	}

	let { coil = 'home', title, description, actionHref, actionLabel, stats }: Props = $props();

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

	<div
		class="relative z-[1] mx-auto flex w-full flex-col gap-4 sm:flex-row sm:items-center sm:justify-between {coil ===
		'home'
			? 'max-w-6xl'
			: 'max-w-[1472px]'}"
	>
		<div class="min-w-0">
			{#if title}
				<h1 class="font-display my-0 text-3xl leading-[1.15] font-bold text-white sm:text-[38px]">
					{title}
				</h1>
			{/if}
			{#if description}
				<p class="mt-3 max-w-[34rem] text-base leading-relaxed text-white">{description}</p>
			{/if}
			{#if stats}
				<div class="mt-4 flex flex-wrap items-center gap-x-6 gap-y-1 text-white">
					{@render stats()}
				</div>
			{/if}
		</div>
		{#if actionHref && actionLabel}
			<a
				href={actionHref}
				class="inline-flex min-h-9 shrink-0 items-center justify-center self-start rounded-[var(--radius)] border border-white/25 bg-[var(--color-alpine-snow-100)] px-3.5 py-1.5 font-sans text-sm font-semibold text-[var(--color-lakebed-950)] no-underline transition-colors hover:bg-white hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:self-center"
			>
				{actionLabel}
			</a>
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
