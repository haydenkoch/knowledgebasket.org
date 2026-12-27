<script lang="ts">
	import { resolveAbsoluteUrl } from '$lib/config/public-assets';
	import type { ListingCard } from '$lib/server/listing-cards';
	import { excerptText } from '$lib/utils/format';

	let { vendor }: { vendor: ListingCard<'redpages'> } = $props();

	const href = $derived(`/red-pages/${vendor.slug ?? vendor.id}`);
	const plainDesc = $derived(vendor.description ? excerptText(String(vendor.description)) : '');
	const logoUrl = $derived(resolveAbsoluteUrl(vendor.logoUrl) ?? vendor.logoUrl ?? null);
	const avatarShellClass =
		'flex size-11 sm:size-14 flex-none items-center justify-center overflow-hidden rounded-full border border-[var(--rule)] ';

	function initials(title: string): string {
		return (
			title
				.split(/\s+/)
				.filter(Boolean)
				.slice(0, 2)
				.map((w) => w[0])
				.join('')
				.toUpperCase() || '?'
		);
	}

	function serviceTags(serviceType?: string): string[] {
		if (!serviceType?.trim()) return [];
		const raw = serviceType
			.split(/[:,)]+/)
			.map((s) => s.replace(/\s*\([^)]*$/, '').trim())
			.filter((s) => s.length > 0 && s.length < 45);
		return [...new Set(raw)];
	}

	const tags = $derived(serviceTags(vendor.serviceType));
</script>

<a {href} class="kb-listing flex items-start gap-4 p-4 sm:p-5">
	{#if logoUrl}
		<div class={`${avatarShellClass} bg-white p-0.5`}>
			<img src={logoUrl} alt="" class="h-full w-full object-contain" loading="lazy" />
		</div>
	{:else}
		<div class={`${avatarShellClass} bg-[var(--red)]`}>
			<span class="font-sans text-base leading-none font-bold text-white sm:text-lg">
				{initials(vendor.title)}
			</span>
		</div>
	{/if}
	<div class="min-w-0 flex-1">
		<h3 class="kb-listing__title">{vendor.title}</h3>
		{#if vendor.tribalAffiliation}
			<p class="kb-listing__meta mt-1">{vendor.tribalAffiliation}</p>
		{/if}
		{#if tags.length || vendor.region}
			<div class="kb-listing__facts mt-1.5">
				{#each tags.slice(0, 3) as tag (tag)}
					<span class="text-[var(--foreground)] first-letter:uppercase">{tag}</span>
				{/each}
				{#if vendor.region}<span>{vendor.region}</span>{/if}
			</div>
		{/if}
		{#if plainDesc}
			<p class="kb-listing__excerpt kb-listing__excerpt--short mt-2">{plainDesc}</p>
		{/if}
	</div>
</a>
