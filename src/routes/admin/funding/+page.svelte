<script lang="ts">
	import type { PageData } from './$types';
	import AdminReviewQueue, {
		type QueueColumn
	} from '$lib/components/organisms/admin/AdminReviewQueue.svelte';
	import { shortDate } from '$lib/admin/labels.js';
	import { formatDisplayValue } from '$lib/utils/display.js';
	import { isFundingClosed } from '$lib/utils/funding-status.js';

	let { data }: { data: PageData } = $props();

	const columns: QueueColumn<(typeof data.funding)[number]>[] = [
		{ label: 'Funder', value: (item) => item.funderName },
		{
			label: 'Applications',
			value: (item) =>
				isFundingClosed(item)
					? 'Closed'
					: item.applicationStatus &&
						formatDisplayValue(item.applicationStatus, { key: 'applicationStatus' })
		},
		{
			label: 'Deadline',
			date: true,
			sort: 'deadline',
			value: (item) => item.deadline && shortDate(item.deadline)
		}
	];

	const statuses = $derived.by(() => [
		{ value: 'all', label: 'All' },
		{ value: 'draft', label: 'Draft' },
		{ value: 'pending', label: 'In review' },
		{ value: 'published', label: 'Published' },
		{ value: 'closed', label: 'Closed' },
		{ value: 'rejected', label: 'Rejected' },
		...(data.statusCounts?.cancelled ? [{ value: 'cancelled', label: 'Cancelled' }] : [])
	]);

	const sortOptions = [
		{ value: 'updated', label: 'Last updated' },
		{ value: 'deadline', label: 'Deadline' },
		{ value: 'title', label: 'Title' }
	];
</script>

<AdminReviewQueue
	title="Funding"
	description="Review, edit, and publish grant and opportunity listings."
	items={data.funding}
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
	searchPlaceholder="Search funding…"
	section="funding"
	addLabel="Add opportunity"
	emptyTitle="No opportunities yet"
	emptyDescription="Add your first funding opportunity to get started."
	itemLabelSingular="opportunity"
	itemLabelPlural="opportunities"
></AdminReviewQueue>
