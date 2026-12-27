<script lang="ts">
	import type { ListingCard } from '$lib/server/listing-cards';
	import { formatDisplayDate } from '$lib/utils/display';
	import { getEventPricingSummary } from '$lib/utils/event-pricing';
	import { excerptText } from '$lib/utils/format';
	import { getPlaceholderImageSrcset } from '$lib/data/placeholders';

	let { event, index = 0 }: { event: ListingCard<'events'>; index?: number } = $props();

	const href = $derived(`/events/${event.slug ?? event.id}`);

	function formatDate(d?: string) {
		return formatDisplayDate(
			d,
			{
				month: 'short',
				day: 'numeric',
				year: 'numeric'
			},
			''
		);
	}

	const plainDesc = $derived(event.description ? excerptText(event.description) : '');
	const types = $derived(event.types?.length ? event.types : event.type ? [event.type] : []);
	const pricing = $derived(getEventPricingSummary(event));
	const isFree = $derived(Boolean(pricing.badgeLabel) && pricing.badgeTone === 'free');
	const placeholder = $derived(event.imageUrl ? null : getPlaceholderImageSrcset(index + 3));
</script>

<a {href} class="kb-listing flex h-full flex-col overflow-hidden">
	<img
		src={event.imageUrl || placeholder?.src}
		srcset={placeholder?.srcSet}
		sizes={placeholder?.sizes}
		alt=""
		class="h-40 w-full bg-[var(--navy)] object-cover"
		loading="lazy"
	/>
	<div class="flex min-h-0 flex-1 flex-col p-5">
		{#if event.startDate || event.soldOut || isFree}
			<div class="mb-2 flex flex-wrap items-center justify-between gap-2">
				{#if event.startDate}
					<time datetime={event.startDate} class="text-sm font-semibold text-[var(--navy)]"
						>{formatDate(event.startDate)}</time
					>
				{/if}
				{#if event.soldOut}
					<span class="kb-listing__tag kb-listing__tag--closed">Sold out</span>
				{:else if isFree}
					<span class="kb-listing__tag kb-listing__tag--good">{pricing.badgeLabel}</span>
				{/if}
			</div>
		{/if}
		<h3 class="kb-listing__title">{event.title}</h3>
		{#if event.location || event.region}
			<p class="kb-listing__meta mt-2">{event.location ?? event.region}</p>
		{/if}
		{#if event.organizationName}
			<p class="kb-listing__meta mt-0.5">{event.organizationName}</p>
		{/if}
		{#if plainDesc}
			<p class="kb-listing__excerpt mt-3">{plainDesc}</p>
		{/if}
		{#if types.length || event.featured}
			<p class="kb-listing__facts mt-auto pt-4">
				{#if event.featured}<span class="font-semibold text-[var(--navy)]">Featured</span>{/if}
				{#each types.slice(0, 2) as type (type)}<span>{type}</span>{/each}
			</p>
		{/if}
	</div>
</a>
