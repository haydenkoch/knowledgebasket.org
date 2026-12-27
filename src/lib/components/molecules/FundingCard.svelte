<script lang="ts">
	import type { ListingCard } from '$lib/server/listing-cards';
	import { formatDisplayValue } from '$lib/utils/display.js';
	import { deadlineDaysLeft, isDeadlinePast } from '$lib/utils/deadline';
	import { excerptText, money } from '$lib/utils/format';
	import { resolve } from '$app/paths';

	let { item }: { item: ListingCard<'funding'> } = $props();

	const amountLabel = $derived(
		item.amountDescription?.trim() || money(item.amountMin, item.amountMax)
	);
	const plainDesc = $derived(item.description ? excerptText(String(item.description)) : '');
	const applicationStatusLabel = $derived(
		item.applicationStatus
			? formatDisplayValue(item.applicationStatus, { key: 'applicationStatus' })
			: null
	);
	const fundingTypeLabel = $derived(
		item.fundingType ? formatDisplayValue(item.fundingType, { key: 'fundingType' }) : null
	);
	const deadlineLabel = $derived(
		item.deadline ? formatDisplayValue(item.deadline, { key: 'deadline' }) : null
	);
	const isRolling = $derived(/rolling|ongoing/i.test(item.applicationStatus ?? ''));
	const deadlinePast = $derived(isDeadlinePast(item.deadline));
	const closingSoonLabel = $derived.by(() => {
		if (isRolling || item.applicationStatus === 'closed' || !item.deadline) return null;
		const parsed = new Date(item.deadline);
		const days = deadlineDaysLeft(parsed);
		if (days == null || days > 14) return null;
		if (days === 0) return 'Closes today';
		if (days === 1) return 'Closes tomorrow';
		return `${days} days left`;
	});
</script>

<a
	href={resolve('/funding/[slug]', { slug: item.slug ?? item.id })}
	class="kb-listing flex h-full flex-col overflow-hidden"
>
	{#if item.imageUrl}
		<img
			src={item.imageUrl}
			alt=""
			class="h-28 w-full border-b border-[var(--rule)] bg-white object-contain p-4"
			loading="lazy"
		/>
	{/if}
	<div class="flex min-h-0 flex-1 flex-col p-5">
		<div class="kb-listing__facts mb-2">
			{#if applicationStatusLabel}
				<span class="font-semibold text-[var(--gold)]">{applicationStatusLabel}</span>
			{/if}
			{#if fundingTypeLabel}<span>{fundingTypeLabel}</span>{/if}
			{#if closingSoonLabel}
				<span class="kb-listing__tag kb-listing__tag--soon">{closingSoonLabel}</span>
			{/if}
		</div>
		<h3 class="kb-listing__title">{item.title}</h3>
		{#if item.funderName}
			<p class="kb-listing__meta mt-2">{item.funderName}</p>
		{/if}
		{#if plainDesc}
			<p class="kb-listing__excerpt mt-3">{plainDesc}</p>
		{/if}
		{#if amountLabel || deadlineLabel}
			<div class="mt-auto pt-4">
				{#if amountLabel}
					<p class="line-clamp-2 text-base leading-snug font-semibold text-[var(--gold)]">
						{amountLabel}
					</p>
				{/if}
				{#if deadlineLabel}
					<p class="mt-1 text-sm text-[var(--foreground)]">
						{isRolling && deadlinePast ? 'Last round' : 'Deadline'}: {deadlineLabel}
					</p>
				{/if}
			</div>
		{/if}
	</div>
</a>
