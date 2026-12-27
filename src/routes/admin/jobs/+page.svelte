<script lang="ts">
	import type { PageData } from './$types';
	import AdminReviewQueue, {
		type QueueColumn
	} from '$lib/components/organisms/admin/AdminReviewQueue.svelte';
	import { shortDate } from '$lib/admin/labels.js';

	let { data }: { data: PageData } = $props();

	const columns: QueueColumn<(typeof data.jobs)[number]>[] = [
		{ label: 'Employer', value: (item) => item.employerName },
		{ label: 'Location', value: (item) => item.location ?? item.region },
		{
			label: 'Deadline',
			date: true,
			sort: 'deadline',
			value: (item) => item.applicationDeadline && shortDate(item.applicationDeadline)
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
	title="Jobs"
	description="Review, edit, and publish job listings."
	items={data.jobs}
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
	searchPlaceholder="Search jobs…"
	section="jobs"
	addLabel="Add job"
	emptyTitle="No jobs yet"
	emptyDescription="Add your first job listing to get started."
	itemLabelSingular="job"
	itemLabelPlural="jobs"
></AdminReviewQueue>
