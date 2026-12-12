<script lang="ts">
	import type { Snippet } from 'svelte';
	import { getPlaceholderImage } from '$lib/data/placeholders';

	interface Props {
		coil?: 'home' | 'events' | 'funding' | 'redpages' | 'jobs' | 'toolbox';
		eyebrow?: string;
		title?: string;
		description?: string;
		stats?: Snippet;
	}

	let { coil = 'home', eyebrow, title, description, stats }: Props = $props();

	const gradients = {
		home: 'linear-gradient(135deg, var(--color-lakebed-950), var(--color-lakebed-800))',
		events: 'linear-gradient(135deg, var(--color-lakebed-950), var(--color-lakebed-800))',
		funding: 'linear-gradient(135deg, var(--color-flicker-900), var(--color-flicker-800))',
		redpages: 'linear-gradient(135deg, var(--color-salmonberry-900), var(--color-salmonberry-800))',
		jobs: 'linear-gradient(135deg, var(--color-pinyon-800), var(--color-pinyon-700))',
		toolbox: 'linear-gradient(135deg, var(--color-glacier-600), var(--color-lakebed-800))'
	};

	const coilLandscapeIndex = {
		home: 7,
		events: 3,
		funding: 4,
		jobs: 2,
		redpages: 6,
		toolbox: 9
	};
</script>

<section
	class="relative flex flex-col justify-end overflow-hidden bg-cover bg-center px-4 py-6 sm:px-6 sm:py-8 lg:px-10"
	style:background-image={`url("${getPlaceholderImage(coilLandscapeIndex[coil])}")`}
>
	<div
		class="pointer-events-none absolute inset-0 opacity-[0.82]"
		style="background: {gradients[coil]}"
	></div>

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
