<script lang="ts">
	import AdminRow from '$lib/components/organisms/admin/AdminRow.svelte';
	import Disclosure from '$lib/components/organisms/admin/Disclosure.svelte';
	import ListToolbar from '$lib/components/organisms/admin/ListToolbar.svelte';
	import * as Empty from '$lib/components/ui/empty/index.js';
	import { toast } from 'svelte-sonner';
	import type { PageProps } from './$types';
	import { enhance } from '$app/forms';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Dialog from '$lib/components/ui/dialog/index.js';
	import Plus from '@lucide/svelte/icons/plus';
	import { Input } from '$lib/components/ui/input/index.js';
	import TextField from '$lib/components/organisms/admin/TextField.svelte';
	import { Label } from '$lib/components/ui/label/index.js';
	import AdminReviewQueue, {
		type QueueColumn
	} from '$lib/components/organisms/admin/AdminReviewQueue.svelte';
	import { shortDate, timeAgo } from '$lib/admin/labels.js';
	import { keepFocus, lostText } from '$lib/components/organisms/admin/editor-support';

	let creating = $state(false);
	let createError = $state('');
	let adding = $state(false);
	let { data }: PageProps = $props();

	const columns: QueueColumn<(typeof data.events)[number]>[] = [
		{ label: 'Organization', value: (item) => item.organizationName || item.hostOrg },
		{ label: 'Location', value: (item) => item.venueName || item.location },
		{
			label: 'Starts',
			date: true,
			sort: 'start',
			value: (item) => (item.startDate ? shortDate(item.startDate) : 'No date')
		}
	];

	const statuses = $derived.by(() => [
		{ value: 'all', label: 'All' },
		...(data.statusCounts?.draft ? [{ value: 'draft', label: 'Draft' }] : []),
		{ value: 'pending', label: 'In review' },
		{ value: 'published', label: 'Published' },
		{ value: 'rejected', label: 'Rejected' },
		...(data.statusCounts?.cancelled ? [{ value: 'cancelled', label: 'Cancelled' }] : [])
	]);

	const sortOptions = [
		{ value: 'updated', label: 'Last updated' },
		{ value: 'start', label: 'Start date' },
		{ value: 'title', label: 'Title' }
	];

	const exportBase = $derived(
		`/admin/events/export?status=${data.currentStatus}&search=${encodeURIComponent(data.currentSearch ?? '')}&sort=${data.currentSort}&order=${data.currentOrder}`
	);
	const tools = $derived([
		{ href: '/admin/events?tab=lists', label: 'Curated lists' },
		{ href: '/admin/events/duplicates', label: 'Possible duplicates' },
		...(data.legacyImportEnabled
			? [{ href: '/admin/events/import', label: 'Calendar import' }]
			: []),
		{ href: `${exportBase}&format=csv`, label: 'Export CSV', download: true as const },
		{ href: `${exportBase}&format=ical`, label: 'Export iCal', download: true as const }
	]);
</script>

<div class="pt-0">
	{#if data.currentTab === 'queue'}
		<AdminReviewQueue
			title="Events"
			description="Review, edit, and publish event listings."
			items={data.events}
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
			searchPlaceholder="Search events…"
			section="events"
			addLabel="Add event"
			emptyTitle="No events yet"
			emptyDescription="Add your first event to get started."
			itemLabelSingular="event"
			itemLabelPlural="events"
			{tools}
		/>
	{:else}
		<div class="space-y-3">
			<ListToolbar title="Curated lists" count={data.lists.length}>
				{#snippet actions()}
					<Dialog.Root bind:open={creating} onOpenChange={() => (createError = '')}>
						<Dialog.Trigger
							>{#snippet child({ props })}<Button {...props} size="sm"><Plus />Add list</Button
								>{/snippet}</Dialog.Trigger
						>
						<Dialog.Content>
							<Dialog.Header>
								<Dialog.Title>Add list</Dialog.Title>
								<Dialog.Description
									>Group events into a calendar people can follow.</Dialog.Description
								>
							</Dialog.Header>
							<form
								method="POST"
								action="?/createList"
								use:enhance={({ cancel }) => {
									if (adding) return cancel();
									adding = true;
									return async ({ result, update }) => {
										adding = false;
										if (result.type === 'redirect' && result.location.startsWith('/admin/')) {
											creating = false;
											toast.success('List added');
										} else
											createError = String(
												result.type === 'error'
													? lostText(result)
													: ('data' in result && result.data?.error) ||
															'Could not add the list. Try again.'
											);
										if (result.type !== 'error') await update({ reset: false });
										if (result.type === 'redirect') void keepFocus();
									};
								}}
								class="space-y-4"
							>
								<TextField name="title" label="Name" required />
								<Disclosure title="Technical details">
									<div class="space-y-1.5">
										<Label for="slug">Calendar feed address</Label>
										<Input id="slug" name="slug" placeholder="Made from the name" />
									</div>
								</Disclosure>
								{#if createError}<p role="alert" class="text-sm text-destructive">
										{createError}
									</p>{/if}
								<Dialog.Footer>
									<Button type="button" variant="outline" onclick={() => (creating = false)}
										>Cancel</Button
									>
									<Button type="submit" aria-disabled={adding}
										>{adding ? 'Adding…' : 'Add list'}</Button
									>
								</Dialog.Footer>
							</form>
						</Dialog.Content>
					</Dialog.Root>
				{/snippet}
			</ListToolbar>
			{#if data.lists.length}
				<ul class="divide-y divide-border border-y border-border">
					{#each data.lists as list (list.id)}
						<AdminRow
							href="/admin/events/lists/{list.id}"
							title={list.title}
							image={{ imageUrl: list.coverUrl, status: 'published' }}
							kind="events"
							details={[
								`${list.itemCount} ${list.itemCount === 1 ? 'event' : 'events'}`,
								list.visibleCount < list.itemCount &&
									`${list.visibleCount || 'None'} still to come`,
								list.updatedAt && `Updated ${timeAgo(list.updatedAt)}`
							]}
						/>
					{/each}
				</ul>
			{:else}
				<Empty.Root>
					<Empty.Header>
						<h2 class="mb-1 text-lg font-semibold">No lists yet</h2>
						<Empty.Description>Group events into a calendar people can follow.</Empty.Description>
					</Empty.Header>
					<Empty.Content>
						<Button size="sm" onclick={() => (creating = true)}><Plus />Add list</Button>
					</Empty.Content>
				</Empty.Root>
			{/if}
		</div>
	{/if}
</div>
