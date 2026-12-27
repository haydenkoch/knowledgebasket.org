<script lang="ts">
	import type { PageData } from './$types';
	import AdminReviewQueue, {
		type QueueColumn
	} from '$lib/components/organisms/admin/AdminReviewQueue.svelte';
	import BadgeCheck from '@lucide/svelte/icons/badge-check';

	let { data }: { data: PageData } = $props();

	const columns: QueueColumn<(typeof data.businesses)[number]>[] = [
		{
			label: 'Service',
			value: (item) =>
				item.serviceType && item.serviceType[0].toUpperCase() + item.serviceType.slice(1)
		},
		{ label: 'Tribal affiliation', value: (item) => item.tribalAffiliation },
		{ label: 'Service area', value: (item) => item.region ?? item.serviceArea }
	];

	const statuses = $derived.by(() => [
		{ value: 'all', label: 'All' },
		{ value: 'draft', label: 'Draft' },
		{ value: 'pending', label: 'In review' },
		{ value: 'published', label: 'Published' },
		{ value: 'rejected', label: 'Rejected' },
		...(data.statusCounts?.cancelled ? [{ value: 'cancelled', label: 'Cancelled' }] : [])
	]);

	const sortOptions = [
		{ value: 'updated', label: 'Last updated' },
		{ value: 'name', label: 'Name' }
	];
</script>

<AdminReviewQueue
	title="Red Pages"
	description="Review, edit, and publish Native business directory listings."
	items={data.businesses}
	{columns}
	total={data.total}
	{statuses}
	statusCounts={data.statusCounts}
	currentStatus={data.currentStatus}
	currentSearch={data.currentSearch}
	currentPage={data.currentPage}
	currentSort={data.currentSort}
	currentOrder={data.currentOrder}
	{sortOptions}
	searchPlaceholder="Search businesses…"
	section="red-pages"
	addLabel="Add business"
	emptyTitle="No businesses yet"
	emptyDescription="Add your first business to get started."
	itemLabelSingular="business"
	itemLabelPlural="businesses"
>
	{#snippet mark(item)}
		{#if item.verified}<span class="shrink-0 text-link" title="Verified"
				><BadgeCheck class="size-4" /><span class="sr-only">Verified</span></span
			>{/if}
	{/snippet}
</AdminReviewQueue>
