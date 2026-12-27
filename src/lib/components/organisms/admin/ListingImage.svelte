<script lang="ts">
	import { on } from 'svelte/events';
	import { page } from '$app/state';
	import { getPublicAssetBaseUrl } from '$lib/config/public-assets';
	import { kinds, type Kind } from './kinds';
	let {
		item,
		kind,
		fallback,
		large = false
	}: {
		item: {
			imageUrl?: string | null;
			imageUrls?: string[] | null;
			logoUrl?: string | null;
			status?: string | null;
		};
		/** Its icon stands in for a missing picture. */
		kind?: Kind;
		/** For organizations and venues: the first letter stands in for a missing picture. */
		fallback?: string | null;
		large?: boolean;
	} = $props();
	let failed = $state('');
	const src = $derived.by(() => {
		const image = item.logoUrl || item.imageUrl || item.imageUrls?.[0];
		if (!image) return;
		try {
			const url = new URL(image, page.url.origin);
			// Unreviewed submissions must not cause a request to a submitter's server.
			if (
				url.origin === page.url.origin ||
				(getPublicAssetBaseUrl() && url.origin === new URL(getPublicAssetBaseUrl()).origin) ||
				(item.status === 'published' && url.protocol === 'https:')
			)
				return url.href;
		} catch {
			return;
		}
	});
	// An onerror attribute would be written into the page, where the security policy blocks it.
	function watch(image: HTMLImageElement) {
		const shown = src ?? '';
		const fail = () => (failed = shown);
		if (image.complete && !image.naturalWidth) fail();
		return on(image, 'error', fail);
	}
</script>

{#if src && failed !== src}
	<img
		{src}
		alt=""
		referrerpolicy="no-referrer"
		loading="lazy"
		decoding="async"
		class="shrink-0 rounded-md border {item.logoUrl
			? 'bg-white object-contain p-0.5'
			: 'bg-muted object-cover'} {!large
			? 'h-9 w-12'
			: item.logoUrl
				? 'max-h-32 max-w-full'
				: 'aspect-[2/1] w-full'}"
		{@attach watch}
	/>
{:else if kind}
	{@const Icon = kinds[kind].icon}
	<span
		aria-hidden="true"
		class="grid h-9 w-12 shrink-0 place-items-center rounded-md {kinds[kind].tile}"
		><Icon class="size-[1.125rem] text-current" /></span
	>
{:else if fallback}
	<span
		data-initial
		aria-hidden="true"
		class="grid h-9 w-12 shrink-0 place-items-center rounded-md bg-muted text-sm font-medium text-[var(--mid)]"
		>{Array.from(fallback.trim())[0]?.toUpperCase()}</span
	>
{/if}
