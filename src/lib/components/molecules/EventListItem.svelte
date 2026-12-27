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
				weekday: 'short',
				month: 'short',
				day: 'numeric'
			},
			''
		);
	}

	const types = $derived(event.types?.length ? event.types : event.type ? [event.type] : []);
	const plainDesc = $derived(event.description ? excerptText(event.description) : '');
	const pricing = $derived(getEventPricingSummary(event));
	const placeholder = $derived(
		event.imageUrl ? null : getPlaceholderImageSrcset(index + 3, { sizes: '112px' })
	);
</script>

<a {href} class="kb-listing flex gap-4 p-4 sm:gap-5">
	<img
		src={event.imageUrl || placeholder?.src}
		srcset={placeholder?.srcSet}
		sizes={placeholder?.sizes}
		alt=""
		class="size-[4.5rem] flex-none rounded-[0.25rem] bg-[var(--navy)] object-cover sm:size-28"
		loading="lazy"
	/>
	<div class="min-w-0 flex-1">
		<div class="kb-listing__facts mb-1">
			{#if event.startDate}
				<time datetime={event.startDate} class="font-semibold text-[var(--navy)]"
					>{formatDate(event.startDate)}</time
				>
			{/if}
			{#if event.featured}<span class="font-semibold text-[var(--navy)]">Featured</span>{/if}
			{#if types.length}<span>{types[0]}</span>{/if}
			{#if event.region}<span>{event.region}</span>{/if}
			{#if event.soldOut}
				<span class="kb-listing__tag kb-listing__tag--closed">Sold out</span>
			{:else if pricing.badgeLabel && pricing.badgeTone === 'free'}
				<span class="kb-listing__tag kb-listing__tag--good">{pricing.badgeLabel}</span>
			{/if}
		</div>
		<h3 class="kb-listing__title">{event.title}</h3>
		{#if event.location}
			<p class="kb-listing__meta mt-1">{event.location}</p>
		{/if}
		{#if plainDesc}
			<p class="kb-listing__excerpt kb-listing__excerpt--short mt-2 max-sm:hidden">{plainDesc}</p>
		{/if}
	</div>
</a>
