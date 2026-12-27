<script lang="ts">
	import type { PageData } from './$types';
	import AdminReviewQueue, {
		type QueueColumn
	} from '$lib/components/organisms/admin/AdminReviewQueue.svelte';
	import { formatToolboxLabel } from '$lib/toolbox/presentation';

	let { data }: { data: PageData } = $props();

	const columns: QueueColumn<(typeof data.resources)[number]>[] = [
		{ label: 'Type', value: (item) => formatToolboxLabel(item.resourceType ?? item.mediaType) },
		{ label: 'Category', value: (item) => item.category },
		{ label: 'Source', value: (item) => item.sourceName ?? item.author }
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
		{ value: 'title', label: 'Title' }
	];
</script>

<AdminReviewQueue
	title="Toolbox"
	description="Review, edit, and publish public resources, guides, and links."
	items={data.resources}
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
	searchPlaceholder="Search resources…"
	section="toolbox"
	addLabel="Add resource"
	emptyTitle="No toolbox resources yet"
	emptyDescription="Add your first resource to get started."
	itemLabelSingular="resource"
	itemLabelPlural="resources"
></AdminReviewQueue>
