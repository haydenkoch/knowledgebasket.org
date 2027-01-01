<script lang="ts" module>
	export interface QueueItem {
		id: string;
		title: string;
		slug?: string | null;
		status?: string | null;
		imageUrl?: string | null;
		imageUrls?: string[] | null;
		logoUrl?: string | null;
		contactEmail?: string | null;
		createdAt?: Date | string | null;
		submitterName?: string | null;
		submitterEmail?: string | null;
	}

	/** One fact staff decide with. The first column and the date also show on a phone. */
	export interface QueueColumn<T> {
		label: string;
		value: (item: T) => string | null | undefined;
		/** Sort key, when the list can be sorted by this column. */
		sort?: string;
		date?: boolean;
	}
</script>

<script lang="ts" generics="T extends QueueItem">
	import { keepFocus, lostText, type ToolLink } from './editor-support';
	import FilterChoice from './FilterChoice.svelte';
	import { tick, type Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { enhance } from '$app/forms';
	import { SvelteSet } from 'svelte/reactivity';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { toast } from 'svelte-sonner';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Plus from '@lucide/svelte/icons/plus';
	import X from '@lucide/svelte/icons/x';
	import type { coilPaths } from '$lib/data/kb';
	import { timeAgo } from '$lib/admin/labels.js';
	import ListToolbar from './ListToolbar.svelte';
	import { kindOf } from './kinds';
	import ListingImage from './ListingImage.svelte';
	import Pager from './Pager.svelte';
	import StatusBadge from './StatusBadge.svelte';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Checkbox } from '$lib/components/ui/checkbox/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';
	import { justDecided, markDecided, skippedText } from '$lib/admin/review';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
	import * as Empty from '$lib/components/ui/empty/index.js';

	type Option = { value: string; label: string };

	interface Props {
		title: string;
		description: string;
		items: T[];
		total: number;
		columns: QueueColumn<T>[];
		currentSearch?: string;
		currentStatus: string;
		currentPage: number;
		currentSort: string;
		currentOrder: string;
		statuses: Option[];
		statusCounts?: Record<string, number>;
		sortOptions: Option[];
		searchPlaceholder: string;
		section: (typeof coilPaths)[keyof typeof coilPaths];
		addLabel: string;
		emptyTitle: string;
		emptyDescription: string;
		pageSize?: number;
		itemLabelSingular: string;
		itemLabelPlural?: string;
		/** Quiet links in the More menu. */
		tools?: ToolLink[];
		/** A small mark after the title. */
		mark?: Snippet<[T]>;
	}

	let {
		title,
		description,
		items,
		total,
		columns,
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
		pageSize = 25,
		itemLabelSingular,
		itemLabelPlural = `${itemLabelSingular}s`,
		tools,
		mark
	}: Props = $props();

	const chosen = $derived.by(() => {
		void items;
		return new SvelteSet<string>();
	});
	const selected = $derived(items.filter(({ id }) => chosen.has(id)));
	const allSelected = $derived(items.length > 0 && selected.length === items.length);
	// A rejected or cancelled listing goes live only from its own page or menu, one at a time.
	const canPublish = ({ status }: T) => status === 'pending' || status === 'draft';
	const publishable = $derived(selected.filter(canPublish));
	const rejectable = $derived(selected.filter((item) => item.status === 'pending'));
	const waiting = $derived(items.some((item) => item.status === 'pending'));
	const allStatuses = $derived(Object.values(statusCounts).reduce((sum, n) => sum + n, 0));
	const titleSort = $derived(
		sortOptions.find(({ value }) => value === 'title' || value === 'name')?.value
	);
	const brief = $derived([...columns.filter((c) => c.date), ...columns.filter((c) => !c.date)]);
	const layout = $derived(
		[
			'2.25rem 3.75rem minmax(0,1.9fr)',
			...columns.map((c, i) => (c.date ? '7rem' : `minmax(0,${i ? 0.8 : 1.1}fr)`)),
			'6.5rem',
			waiting ? '7rem' : '2.5rem'
		].join(' ')
	);

	const activeStatus = $derived(statuses.find((item) => item.value === currentStatus));
	let filtersOpen = $state(false);
	let saving = $state(false);
	let publishing = $state<T[]>([]);
	let rejecting = $state<T[]>([]);
	let deleting = $state<T[]>([]);
	let rejectOpen = $state(false);
	let deleteOpen = $state(false);
	let problem = $state('');
	let publishForm: HTMLFormElement;
	let root: HTMLElement;

	function named(list: T[]) {
		return list.length === 1
			? `“${list[0].title}”`
			: `${list.length} ${list.length === 1 ? itemLabelSingular : itemLabelPlural}`;
	}
	async function publish(list: T[]) {
		if (saving || justDecided()) return;
		publishing = list;
		await tick();
		publishForm.requestSubmit();
	}
	function askReject(list: T[]) {
		rejecting = list;
		problem = '';
		rejectOpen = true;
	}
	function askDelete(list: T[]) {
		deleting = list;
		problem = '';
		deleteOpen = true;
	}

	// The button that was pressed leaves with its row, so the keyboard goes to the row in its place.
	const keepPlace = (at: number) =>
		keepFocus(() => {
			const rows = root.querySelectorAll<HTMLElement>('tbody tr td a[title]');
			return (
				rows[Math.min(at, rows.length - 1)] ?? root.querySelector<HTMLElement>('[role=status] a')
			);
		});
	function save(done: string, list: () => T[]): SubmitFunction {
		return ({ cancel }) => {
			if (saving) return cancel();
			const names = named(list());
			const asked = list().length;
			const at = items.findIndex(({ id }) => id === list()[0]?.id);
			saving = true;
			problem = '';
			return async ({ result, update }) => {
				try {
					if (result.type === 'error') {
						// A question stays open with its reason, for another try.
						if (rejectOpen || deleteOpen) problem = lostText(result);
						else toast.error(lostText(result));
						return;
					}
					rejectOpen = deleteOpen = false;
					if (result.type === 'failure') {
						toast.error(
							skippedText(
								result.data,
								(id) => list().find((item) => item.id === id)?.title,
								done
							) ?? 'Could not finish. Check the selected listings.'
						);
						await invalidateAll();
						// Leave the ones that can still be published ticked.
						const left = (result.data?.skippedIds as string[]) ?? [];
						for (const item of items)
							if (left.includes(item.id) && canPublish(item)) chosen.add(item.id);
						return;
					}
					if (result.type === 'success') {
						const count = Number(result.data?.count ?? asked);
						const already = done === 'deleted' ? 'had already been deleted' : 'had already changed';
						if (result.data?.success === false || !count)
							toast.error(`${names} ${already}, so nothing was done.`);
						else if (count < asked)
							toast.warning(
								`${count} of ${asked} ${done}. ${asked - count === 1 ? 'The other one' : 'The others'} ${already}.`
							);
						else toast.success(`${names} ${done}`);
					}
					await update();
				} finally {
					saving = false;
					markDecided();
					void keepPlace(at);
				}
			};
		};
	}
	function without(...keys: string[]) {
		const params = new URLSearchParams(page.url.search);
		for (const key of [...keys, 'page']) params.delete(key);
		return page.url.pathname + (params.size ? '?' + params : '');
	}
	function setStatus(status: string) {
		filtersOpen = false;
		const params = new URLSearchParams(page.url.search);
		params.set('status', status);
		params.delete('page');
		goto(resolve(`/admin/${section}?${params}`));
	}
	// Choosing the current sort again flips its direction.
	function setSort(sort: string) {
		const first = sort === 'title' || sort === 'name' ? 'asc' : 'desc';
		const order = sort === currentSort ? (currentOrder === 'desc' ? 'asc' : 'desc') : first;
		const params = new URLSearchParams(page.url.search);
		params.set('sort', sort);
		params.set('order', order);
		params.delete('page');
		goto(resolve(`/admin/${section}?${params}`), { keepFocus: true });
	}
	function orderLabel(sort: string) {
		if (sort === 'title' || sort === 'name') return currentOrder === 'desc' ? 'Z to A' : 'A to Z';
		return currentOrder === 'desc' ? 'Latest first' : 'Earliest first';
	}
	const reviewHref = $derived.by(() => {
		const params = new URLSearchParams(page.url.search);
		params.set('status', 'pending');
		// The count is for the whole section, so the link must not keep a search.
		params.delete('search');
		params.delete('page');
		return resolve(`/admin/${section}?${params}`);
	});
	const chips = $derived([
		...(currentStatus !== 'all'
			? [
					{
						text: activeStatus?.label ?? currentStatus,
						href: without('status'),
						label: 'Remove status filter'
					}
				]
			: []),
		...(currentSort !== 'updated' || currentOrder !== 'desc'
			? [
					{
						text: `${sortOptions.find((x) => x.value === currentSort)?.label}, ${orderLabel(currentSort).replace(/^[LE]/, (first) => first.toLowerCase())}`,
						href: without('sort', 'order'),
						label: 'Reset sorting'
					}
				]
			: [])
	]);
	function setAllSelected(checked: boolean) {
		for (const { id } of items)
			if (checked) chosen.add(id);
			else chosen.delete(id);
	}
	function toggle(id: string, checked: boolean) {
		if (checked) chosen.add(id);
		else chosen.delete(id);
	}
</script>

<svelte:window
	onkeydown={(event) => {
		if (
			event.key === 'Escape' &&
			selected.length &&
			!event.defaultPrevented &&
			!document.querySelector('[role=menu],[role=dialog],[role=alertdialog]')
		)
			setAllSelected(false);
	}}
/>

{#snippet ids(list: QueueItem[])}
	{#each list as { id } (id)}<input type="hidden" name="ids" value={id} />{/each}
{/snippet}

{#snippet toReview()}
	<a href={reviewHref} class="inline-flex h-9 items-center rounded-md px-2 hover:bg-accent sm:h-8"
		><StatusBadge status="pending" label="{statusCounts.pending} in review" /></a
	>
{/snippet}

{#snippet sortHead(label: string, sort?: string)}
	{#if sort}
		<button
			type="button"
			class="inline-flex max-w-full items-center gap-1 rounded hover:text-[var(--dark)]"
			title="Sort by {label.toLowerCase()}"
			onclick={() => setSort(sort)}
			><span class="truncate">{label}</span
			>{#if currentSort === sort}{#if currentOrder === 'desc'}<ArrowDown
						class="size-3"
					/>{:else}<ArrowUp class="size-3" />{/if}{/if}</button
		>
	{:else}{label}{/if}
{/snippet}

<form
	bind:this={publishForm}
	method="POST"
	action="?/bulkApprove"
	hidden
	use:enhance={save('published', () => publishing)}
>
	{@render ids(publishing)}
	{#each publishing.filter((item) => item.status === 'pending') as { id } (id)}<input
			type="hidden"
			name="pending"
			value={id}
		/>{/each}
</form>

<div class="flow-root space-y-3" bind:this={root}>
	<!-- The selection bar covers the toolbar, so the list never moves. Only the bar stays in
	     view: it has no height of its own, and the hidden toolbar scrolls away under it. -->
	{#if selected.length}
		<div
			role="toolbar"
			aria-label="Selected {itemLabelPlural}"
			class="sticky top-12 z-20 mt-3 -mb-3! flow-root h-0"
			inert={saving}
			aria-busy={saving}
		>
			<div
				class="flex min-h-9 w-full items-center gap-1 rounded-md bg-[var(--color-lakebed-100)] pr-1 text-sm sm:min-h-8 sm:gap-1.5 sm:pl-2"
			>
				<Button
					variant="ghost"
					size="icon-sm"
					aria-label="Clear selection"
					title="Clear selection"
					onclick={() => {
						setAllSelected(false);
						void keepFocus(() => root.querySelector<HTMLElement>('thead [role="checkbox"]'));
					}}><X /></Button
				>
				<span class="mr-auto font-medium whitespace-nowrap tabular-nums"
					>{selected.length}
					<span class={publishable.length && rejectable.length ? 'max-sm:sr-only' : ''}
						>selected</span
					></span
				>
				{#if publishable.length}<Button size="sm" onclick={() => publish(publishable)}
						>{saving
							? 'Saving…'
							: publishable.length < selected.length
								? `Publish ${publishable.length}`
								: 'Publish'}</Button
					>{/if}
				{#if rejectable.length}<Button
						size="sm"
						variant="outline"
						onclick={() => askReject(rejectable)}
						>{rejectable.length < selected.length
							? `Reject ${rejectable.length}…`
							: 'Reject…'}</Button
					>{/if}
				<Button size="sm" variant="ghost" onclick={() => askDelete(selected)}>Delete…</Button>
			</div>
		</div>
	{/if}
	<p class="sr-only" role="status">{selected.length ? `${selected.length} selected` : ''}</p>
	<div class={['space-y-3', selected.length && 'invisible']}>
		<ListToolbar
			{title}
			count={total}
			{description}
			search={currentSearch}
			searchLabel={searchPlaceholder}
			keep={{ status: currentStatus, sort: currentSort, order: currentOrder }}
			bind:filtersOpen
			{chips}
			clearHref={resolve(`/admin/${section}`)}
			{tools}
			shortcut={statusCounts.pending && currentStatus !== 'pending' ? toReview : undefined}
		>
			{#snippet filters()}
				<div class="px-2 py-1 text-xs font-medium text-muted-foreground">Status</div>
				{#each statuses as status (status.value)}
					<FilterChoice
						label={status.label}
						count={status.value === 'all' ? allStatuses : (statusCounts[status.value] ?? 0)}
						pressed={currentStatus === status.value}
						onclick={() => setStatus(status.value)}
					/>
				{/each}
				<div class="mt-2 border-t px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
					Sort by
				</div>
				{#each sortOptions as option (option.value)}
					{@const active = currentSort === option.value}
					<button
						type="button"
						aria-pressed={active}
						class="flex w-full items-center justify-between rounded px-2 py-1.5 text-sm hover:bg-muted aria-pressed:font-semibold"
						onclick={() => setSort(option.value)}
					>
						{option.label}
						{#if active}<span class="flex items-center gap-1 text-xs font-normal text-[var(--mid)]"
								>{orderLabel(option.value)}{#if currentOrder === 'desc'}<ArrowDown
										class="size-3.5"
									/>{:else}<ArrowUp class="size-3.5" />{/if}</span
							>{/if}
					</button>
				{/each}
			{/snippet}
			{#snippet actions()}
				<Button size="sm" href={resolve(`/admin/${section}/new`)}><Plus />{addLabel}</Button>
			{/snippet}
		</ListToolbar>
	</div>

	{#if total === 0 && !currentSearch && currentStatus === 'all' && !allStatuses}
		<Empty.Root>
			<Empty.Header>
				<h2 class="mb-1 text-lg font-semibold">{emptyTitle}</h2>
				<Empty.Description>{emptyDescription}</Empty.Description>
			</Empty.Header>
			<Empty.Content>
				<Button href={resolve(`/admin/${section}/new`)}><Plus />{addLabel}</Button>
			</Empty.Content>
		</Empty.Root>
	{:else if items.length === 0}
		<p class="py-10 text-center text-sm text-[var(--mid)]" role="status">
			{currentStatus === 'pending' && !currentSearch
				? 'Nothing is waiting for review.'
				: `No ${itemLabelPlural} found.`}
			<a href={resolve(`/admin/${section}`)} class="font-medium text-link"
				>Show all {itemLabelPlural}</a
			>
		</p>
	{:else}
		<div class="@container border-b transition-opacity {saving ? 'opacity-50' : ''}" inert={saving}>
			<!-- Rows are grids, which drops the built-in table roles, so each is named here. -->
			<!-- svelte-ignore a11y_no_redundant_roles -->
			<table role="table" class="block text-sm" aria-label={title} style="--columns:{layout}">
				<thead role="rowgroup" class="block">
					<tr
						role="row"
						class="grid h-8 grid-cols-[2.25rem_1fr] items-center border-b text-left text-[0.8125rem] text-[var(--mid)] @3xl:grid-cols-(--columns)"
					>
						<th role="columnheader" class="pl-2"
							><Checkbox
								class="relative after:absolute after:-inset-2"
								checked={allSelected}
								indeterminate={!allSelected && selected.length > 0}
								onCheckedChange={(checked) => setAllSelected(Boolean(checked))}
								aria-label="Select all {itemLabelPlural} on this page"
							/></th
						>
						<th
							role="columnheader"
							class="font-normal @3xl:col-span-2"
							aria-sort={currentSort === titleSort
								? currentOrder === 'desc'
									? 'descending'
									: 'ascending'
								: undefined}
							>{@render sortHead(section === 'red-pages' ? 'Name' : 'Title', titleSort)}</th
						>
						{#each columns as column (column.label)}
							<th
								role="columnheader"
								class="hidden truncate pr-4 font-normal @3xl:block"
								aria-sort={column.sort && currentSort === column.sort
									? currentOrder === 'desc'
										? 'descending'
										: 'ascending'
									: undefined}>{@render sortHead(column.label, column.sort)}</th
							>
						{/each}
						<th role="columnheader" class="hidden font-normal @3xl:block">Status</th>
						<th role="columnheader" class="hidden @3xl:block"
							><span class="sr-only">Actions</span></th
						>
					</tr>
				</thead>
				<tbody role="rowgroup" class="block divide-y">
					{#each items as item (item.id)}
						{@const pending = item.status === 'pending'}
						{@const from = pending && (item.submitterName || item.submitterEmail)}
						<tr
							role="row"
							data-state={chosen.has(item.id) ? 'selected' : undefined}
							class="group/row relative grid h-15 grid-cols-[2.25rem_3.75rem_auto_minmax(0,1fr)_2.5rem] grid-rows-2 items-center hover:bg-[var(--color-granite-50)] data-[state=selected]:bg-[var(--color-lakebed-100)] @3xl:h-11 @3xl:grid-cols-(--columns) @3xl:grid-rows-1"
						>
							<td role="cell" class="z-1 row-span-2 pl-2 @3xl:row-span-1"
								><Checkbox
									class="relative bg-white after:absolute after:-inset-2.5"
									checked={chosen.has(item.id)}
									onCheckedChange={(checked) => toggle(item.id, Boolean(checked))}
									aria-label="Select {item.title}"
								/></td
							>
							<td role="cell" class="row-span-2 @3xl:row-span-1"
								><ListingImage {item} kind={kindOf(section)} /></td
							>
							<td
								role="cell"
								class="col-span-2 flex min-w-0 items-center gap-2 self-end @3xl:col-span-1 @3xl:self-center @3xl:pr-4"
							>
								<a
									class="truncate font-medium text-[var(--dark)] outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
									href={resolve(`/admin/${section}/${item.id}`)}
									title={from
										? `${item.title}\nFrom ${from}, ${timeAgo(item.createdAt)}`
										: item.title}>{item.title}</a
								>
								{@render mark?.(item)}
							</td>
							{#each columns as column (column.label)}
								{@const value = column.value(item)}
								<td
									role="cell"
									class="hidden truncate pr-4 text-[0.8125rem] leading-5 text-[var(--mid)] tabular-nums @3xl:block"
									title={value}>{value}</td
								>
							{/each}
							<td role="cell" data-status="" class="flex self-start @3xl:self-center"
								><StatusBadge status={item.status} /></td
							>
							<td role="cell" class="min-w-0 self-start pl-3 @3xl:hidden">
								<p class="flex gap-3 text-[0.8125rem] text-[var(--mid)]">
									{#each brief.slice(0, 1) as column (column.label)}{@const value =
											column.value(item)}{#if value}<span
												class={column.date ? 'shrink-0' : 'truncate'}>{value}</span
											>{/if}{/each}
								</p>
							</td>
							<td
								role="cell"
								class="z-1 col-start-5 row-span-2 row-start-1 flex items-center justify-end @3xl:col-auto @3xl:row-span-1"
							>
								{#if pending}
									<Button
										class="hidden px-2 text-link @3xl:inline-flex"
										variant="ghost"
										size="sm"
										aria-label="Publish {item.title}"
										onclick={() => publish([item])}>Publish</Button
									>
								{/if}
								<DropdownMenu.Root>
									<DropdownMenu.Trigger
										aria-label="More actions for {item.title}"
										class="grid size-8 shrink-0 place-items-center rounded-md text-[var(--mid)] group-focus-within/row:opacity-100 group-hover/row:opacity-100 hover:bg-accent data-[state=open]:opacity-100 @3xl:opacity-0 pointer-coarse:opacity-100"
										><Ellipsis class="size-4" /></DropdownMenu.Trigger
									>
									<DropdownMenu.Content align="end" class="w-44">
										{#if pending}
											<DropdownMenu.Item onSelect={() => publish([item])}>Publish</DropdownMenu.Item
											>
											<DropdownMenu.Item onSelect={() => askReject([item])}
												>Reject…</DropdownMenu.Item
											>
										{/if}
										{#if item.slug && item.status === 'published'}
											<DropdownMenu.Item
												>{#snippet child({ props })}<a
														{...props}
														href={resolve(`/${section}/${item.slug}` as '/')}
														target="_blank"
														rel="noopener">View on site</a
													>{/snippet}</DropdownMenu.Item
											>
										{/if}
										{#if item.contactEmail}
											<DropdownMenu.Item
												>{#snippet child({ props })}<a {...props} href="mailto:{item.contactEmail}"
														>Email contact</a
													>{/snippet}</DropdownMenu.Item
											>
										{/if}
										<DropdownMenu.Item onSelect={() => askDelete([item])}>Delete…</DropdownMenu.Item
										>
									</DropdownMenu.Content>
								</DropdownMenu.Root>
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
	<Pager {total} current={currentPage} {pageSize} />
</div>

<AlertDialog.Root bind:open={rejectOpen}>
	<AlertDialog.Content busy={saving}>
		<form
			method="POST"
			action="?/bulkReject"
			use:enhance={save('rejected', () => rejecting)}
			class="space-y-4"
		>
			<AlertDialog.Header>
				<AlertDialog.Title>Reject {named(rejecting)}?</AlertDialog.Title>
				<AlertDialog.Description
					>{rejecting.length === 1
						? 'It stays off the site. A contributor who submitted it is emailed that it was declined.'
						: 'They stay off the site. Contributors who submitted them are emailed that they were declined.'}</AlertDialog.Description
				>
			</AlertDialog.Header>
			{@render ids(rejecting)}
			<div class="space-y-1">
				<Label for="reject-reason">Reason (optional)</Label>
				<Textarea id="reject-reason" name="reason" rows={2} aria-describedby="reject-hint" />
				<p id="reject-hint" class="text-xs text-[var(--mid)]">Kept with the listing for staff</p>
			</div>
			{#if problem}<p role="alert" class="text-sm text-destructive">{problem}</p>{/if}
			<AlertDialog.Footer>
				<AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
				<Button type="submit" aria-disabled={saving}>Reject</Button>
			</AlertDialog.Footer>
		</form>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root bind:open={deleteOpen}>
	<AlertDialog.Content busy={saving}>
		<form method="POST" action="?/bulkDelete" use:enhance={save('deleted', () => deleting)}>
			<AlertDialog.Header>
				<AlertDialog.Title>Delete {named(deleting)}?</AlertDialog.Title>
				<AlertDialog.Description
					>{[
						`This removes ${deleting.length === 1 ? 'it' : 'them'} for good and cannot be undone.`,
						deleting.some((item) => item.status === 'published') &&
							`To take ${deleting.length === 1 ? 'it' : 'a listing'} off the site but keep it, open it and choose Unpublish instead.`
					]
						.filter(Boolean)
						.join(' ')}</AlertDialog.Description
				>
			</AlertDialog.Header>
			{@render ids(deleting)}
			{#if problem}<p role="alert" class="mt-4 text-sm text-destructive">{problem}</p>{/if}
			<AlertDialog.Footer class="mt-4">
				<AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
				<Button type="submit" variant="destructive" aria-disabled={saving}>Delete</Button>
			</AlertDialog.Footer>
		</form>
	</AlertDialog.Content>
</AlertDialog.Root>
