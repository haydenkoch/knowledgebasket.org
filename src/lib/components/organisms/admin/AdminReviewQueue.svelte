<script lang="ts" generics="T extends { id: string }">
	import { resolve } from '$app/paths';
	import { goto, invalidateAll } from '$app/navigation';
	import type { coilPaths } from '$lib/data/kb';
	import { page } from '$app/state';
	import { SvelteMap } from 'svelte/reactivity';
	import { enhance } from '$app/forms';
	import type { Snippet } from 'svelte';
	import * as Tabs from '$lib/components/ui/tabs/index.js';
	import * as Table from '$lib/components/ui/table/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Checkbox } from '$lib/components/ui/checkbox/index.js';

	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import * as Empty from '$lib/components/ui/empty/index.js';
	import * as NativeSelect from '$lib/components/ui/native-select/index.js';
	import AdminPageHeader from '$lib/components/organisms/admin/AdminPageHeader.svelte';

	import { toast } from 'svelte-sonner';
	import Plus from '@lucide/svelte/icons/plus';

	type QueueStatusOption = {
		value: string;
		label: string;
	};

	type QueueSortOption = {
		value: string;
		label: string;
	};

	interface Props {
		eyebrow?: string;
		title: string;
		description: string;
		items: T[];
		total: number;
		currentSearch?: string;
		currentStatus: string;
		currentPage: number;
		currentSort: string;
		currentOrder: string;
		statuses: QueueStatusOption[];
		statusCounts?: Record<string, number>;
		sortOptions: QueueSortOption[];
		searchPlaceholder: string;
		section: (typeof coilPaths)[keyof typeof coilPaths];
		addLabel: string;
		emptyTitle: string;
		emptyDescription: string;

		tableAriaLabel: string;

		tableMinWidthClass?: string;
		pageSize?: number;
		itemLabelSingular: string;
		itemLabelPlural?: string;
		selectionLabel: (item: T) => string;
		approvedToast: string;
		rejectedToast: string;
		deletedToast: string;
		rejectPlaceholder?: string;
		deleteDescription?: string;
		metaText?: string;
		actions?: Snippet;
		headCells?: Snippet;
		rowCells?: Snippet<[T]>;
	}

	let {
		eyebrow = 'Content',
		title,
		description,
		items,
		total,
		currentSearch = '',
		currentStatus,
		currentPage,
		currentSort,
		currentOrder,
		statuses,
		statusCounts = {},
		sortOptions,
		searchPlaceholder,
		section,
		addLabel,
		emptyTitle,
		emptyDescription,

		tableAriaLabel,

		tableMinWidthClass = 'min-w-[920px]',
		pageSize = 25,
		itemLabelSingular,
		itemLabelPlural = `${itemLabelSingular}s`,
		selectionLabel,
		approvedToast,
		rejectedToast,
		deletedToast,
		rejectPlaceholder = 'Add a short reason (optional)',
		deleteDescription,
		metaText,
		actions: extraActions,
		headCells,
		rowCells
	}: Props = $props();

	const selection = $derived(new SvelteMap<string, boolean>(items.map(({ id }) => [id, false])));
	const selectedIds = $derived(items.filter(({ id }) => selection.get(id)).map(({ id }) => id));
	const allStatuses = $derived(Object.values(statusCounts).reduce((sum, n) => sum + n, 0));

	function applyFilter(key: 'status' | 'sort' | 'order', value: string) {
		const params = new URLSearchParams(page.url.search);
		params.set(key, value);
		params.delete('page');
		goto(resolve(`/admin/${section}?${params}`));
	}

	function setAllSelected(checked: boolean) {
		for (const { id } of items) selection.set(id, checked);
	}

	function pluralizedLabel(count: number) {
		return count === 1 ? itemLabelSingular : itemLabelPlural;
	}

	const totalPages = $derived(Math.max(1, Math.ceil(total / pageSize)));
	const allSelected = $derived(items.length > 0 && selectedIds.length === items.length);
	const metaSummary = $derived(
		metaText ?? `${total} ${pluralizedLabel(total)} match current filter`
	);
	const startItem = $derived(total === 0 ? 0 : (currentPage - 1) * pageSize + 1);
	const endItem = $derived(Math.min(total, currentPage * pageSize));
	const deleteMessage = $derived(
		deleteDescription ??
			`This cannot be undone. The selected ${pluralizedLabel(selectedIds.length)} will be permanently deleted.`
	);

	function buildPageHref(nextPage: number) {
		const url = new URL(page.url);
		url.searchParams.set('page', String(nextPage));
		return `${url.pathname}${url.search}`;
	}
</script>

<div class="space-y-6">
	<AdminPageHeader {eyebrow} {title} {description}>
		{#snippet actions()}
			<Button href={resolve(`/admin/${section}/new`)}>
				<Plus class="mr-2 h-4 w-4" />
				{addLabel}
			</Button>
			{#if extraActions}
				{@render extraActions()}
			{/if}
		{/snippet}
		{#snippet meta()}
			<span>{metaSummary}</span>
		{/snippet}
	</AdminPageHeader>

	{#if total === 0 && !currentSearch && currentStatus === 'all' && !allStatuses}
		<Empty.Root>
			<Empty.Header>
				<Empty.Title>{emptyTitle}</Empty.Title>
				<Empty.Description>{emptyDescription}</Empty.Description>
			</Empty.Header>
			<Empty.Content>
				<Button href={resolve(`/admin/${section}/new`)}>
					<Plus class="mr-2 h-4 w-4" />
					{addLabel}
				</Button>
			</Empty.Content>
		</Empty.Root>
	{:else}
		<div
			class="space-y-4 rounded-xl border border-[color:var(--rule)] bg-white/90 p-4 shadow-[var(--sh)] sm:p-5"
		>
			<Tabs.Root value={currentStatus} onValueChange={(status) => applyFilter('status', status)}>
				<Tabs.List class="h-auto max-w-full flex-wrap justify-start">
					{#each statuses as status (status.value)}
						<Tabs.Trigger value={status.value}>
							{status.label}
							<span class="ml-1 text-[10px] opacity-70">
								({status.value === 'all' ? allStatuses : (statusCounts?.[status.value] ?? 0)})
							</span>
						</Tabs.Trigger>
					{/each}
				</Tabs.List>
			</Tabs.Root>

			<div class="flex flex-wrap items-center gap-3">
				<form method="GET" class="flex w-full min-w-0 gap-2 sm:w-auto">
					<input type="hidden" name="status" value={currentStatus} />
					<input type="hidden" name="sort" value={currentSort} />
					<input type="hidden" name="order" value={currentOrder} />
					<input type="hidden" name="page" value="1" />
					<Input
						type="text"
						name="search"
						value={currentSearch ?? ''}
						placeholder={searchPlaceholder}
						class="min-w-0 flex-1 sm:min-w-48"
					/>
					<Button type="submit" variant="secondary">Search</Button>
				</form>
				<div class="flex flex-wrap items-center gap-2 text-sm text-[var(--mid)]">
					<span>Sort</span>
					<NativeSelect.Root
						value={currentSort}
						onchange={(event) => applyFilter('sort', (event.target as HTMLSelectElement).value)}
					>
						{#each sortOptions as option (option.value)}
							<NativeSelect.Option value={option.value}>{option.label}</NativeSelect.Option>
						{/each}
					</NativeSelect.Root>
					<NativeSelect.Root
						value={currentOrder}
						onchange={(event) => applyFilter('order', (event.target as HTMLSelectElement).value)}
					>
						<NativeSelect.Option value="desc">Newest first</NativeSelect.Option>
						<NativeSelect.Option value="asc">Oldest first</NativeSelect.Option>
					</NativeSelect.Root>
				</div>
			</div>

			{#if selectedIds.length > 0}
				<div
					class="flex flex-wrap items-center gap-3 rounded-xl border border-[color:var(--rule)] bg-[var(--color-alpine-snow-100)]/60 px-4 py-3 text-sm"
				>
					<span class="font-medium text-[var(--dark)]">{selectedIds.length} selected</span>
					<button
						type="button"
						class="text-xs text-[var(--mid)] hover:underline"
						onclick={() => setAllSelected(false)}
					>
						Clear
					</button>
					<div class="ml-auto flex flex-wrap items-center gap-2">
						<form
							method="POST"
							action="?/bulkApprove"
							use:enhance={() =>
								async ({ result, update }) => {
									if (result.type === 'success') toast.success(approvedToast);
									else if (result.type === 'failure') {
										toast.error(String(result.data?.error ?? 'Review failed.'));
										await invalidateAll();
									}
									update();
								}}
							class="contents"
						>
							{#each selectedIds as id (id)}
								<input type="hidden" name="ids" value={id} />
							{/each}
							<Button type="submit" size="sm">Approve ({selectedIds.length})</Button>
						</form>
						<AlertDialog.Root>
							<AlertDialog.Trigger
								>{#snippet child({ props })}<Button
										{...props}
										type="button"
										size="sm"
										variant="outline">Reject</Button
									>{/snippet}</AlertDialog.Trigger
							>
							<AlertDialog.Content>
								<AlertDialog.Header>
									<AlertDialog.Title>
										Reject {selectedIds.length}
										{pluralizedLabel(selectedIds.length)}?
									</AlertDialog.Title>
									<AlertDialog.Description>
										Add a rejection reason if the moderator should keep context for this decision.
									</AlertDialog.Description>
								</AlertDialog.Header>
								<form
									method="POST"
									action="?/bulkReject"
									use:enhance={() =>
										({ result, update }) => {
											if (result.type === 'success') toast.success(rejectedToast);
											update();
										}}
									class="space-y-3"
								>
									{#each selectedIds as id (id)}
										<input type="hidden" name="ids" value={id} />
									{/each}
									<textarea
										name="reason"
										rows="3"
										class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
										placeholder={rejectPlaceholder}
									></textarea>
									<AlertDialog.Footer>
										<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
										<AlertDialog.Action type="submit">Reject</AlertDialog.Action>
									</AlertDialog.Footer>
								</form>
							</AlertDialog.Content>
						</AlertDialog.Root>
						<AlertDialog.Root>
							<AlertDialog.Trigger
								>{#snippet child({ props })}<Button
										{...props}
										size="sm"
										variant="destructive"
										type="button">Delete</Button
									>{/snippet}</AlertDialog.Trigger
							>
							<AlertDialog.Content>
								<AlertDialog.Header>
									<AlertDialog.Title>
										Delete {selectedIds.length}
										{pluralizedLabel(selectedIds.length)}?
									</AlertDialog.Title>
									<AlertDialog.Description>{deleteMessage}</AlertDialog.Description>
								</AlertDialog.Header>
								<AlertDialog.Footer>
									<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
									<form
										method="POST"
										action="?/bulkDelete"
										use:enhance={() =>
											({ result, update }) => {
												if (result.type === 'success') toast.success(deletedToast);
												update();
											}}
										class="contents"
									>
										{#each selectedIds as id (id)}
											<input type="hidden" name="ids" value={id} />
										{/each}
										<AlertDialog.Action
											type="submit"
											class="text-destructive-foreground bg-destructive hover:bg-destructive/90"
										>
											Delete
										</AlertDialog.Action>
									</form>
								</AlertDialog.Footer>
							</AlertDialog.Content>
						</AlertDialog.Root>
					</div>
				</div>
			{/if}

			{#if items.length === 0}
				<p class="py-6 text-center text-sm text-muted-foreground" role="status">
					No {itemLabelPlural} found
				</p>
			{:else}
				<div class="overflow-x-auto rounded-lg border border-[color:var(--rule)]">
					<Table.Root class={tableMinWidthClass} aria-label={tableAriaLabel}>
						<Table.Header>
							<Table.Row>
								<Table.Head class="w-10">
									<Checkbox
										checked={allSelected}
										onCheckedChange={(checked) => setAllSelected(Boolean(checked))}
										aria-label={`Select all ${itemLabelPlural}`}
									/>
								</Table.Head>
								{#if headCells}
									{@render headCells()}
								{/if}
							</Table.Row>
						</Table.Header>
						<Table.Body>
							{#each items as item (item.id)}
								<Table.Row>
									<Table.Cell>
										<Checkbox
											checked={selection.get(item.id)}
											onCheckedChange={(checked) => selection.set(item.id, Boolean(checked))}
											aria-label={selectionLabel(item)}
										/>
									</Table.Cell>
									{#if rowCells}
										{@render rowCells(item)}
									{/if}
								</Table.Row>
							{/each}
						</Table.Body>
					</Table.Root>
				</div>
			{/if}
			{#if totalPages > 1}
				<div
					class="flex flex-col gap-3 text-sm text-[var(--mid)] sm:flex-row sm:items-center sm:justify-between"
				>
					<span>Showing {startItem}-{endItem} of {total} {pluralizedLabel(total)}</span>

					<div class="flex items-center gap-2">
						<Button
							variant="outline"
							size="sm"
							href={currentPage > 1 ? buildPageHref(currentPage - 1) : undefined}
							disabled={currentPage <= 1}
						>
							Previous
						</Button>
						<span>Page {currentPage} of {totalPages}</span>
						<Button
							variant="outline"
							size="sm"
							href={currentPage < totalPages ? buildPageHref(currentPage + 1) : undefined}
							disabled={currentPage >= totalPages}
						>
							Next
						</Button>
					</div>
				</div>
			{/if}
		</div>
	{/if}
</div>
