<script lang="ts">
	import { tick } from 'svelte';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import { toast } from 'svelte-sonner';
	import { applyAction, enhance } from '$app/forms';
	import { afterNavigate, goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { SubmitFunction } from '@sveltejs/kit';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import * as Empty from '$lib/components/ui/empty/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';
	import FilterChoice from '$lib/components/organisms/admin/FilterChoice.svelte';
	import ImportReview from '$lib/components/organisms/admin/ImportReview.svelte';
	import ListToolbar from '$lib/components/organisms/admin/ListToolbar.svelte';
	import OptionField from '$lib/components/organisms/admin/OptionField.svelte';
	import Pager from '$lib/components/organisms/admin/Pager.svelte';
	import ReviewSplit from '$lib/components/organisms/admin/ReviewSplit.svelte';
	import { coilLabel, dedupeLabel, priorityLabel, rejectionLabel } from '$lib/admin/labels';
	import { openDecided, skippedText } from '$lib/admin/review';
	import { keepFocus, lostText, toOptions } from '$lib/components/organisms/admin/editor-support';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let split = $state<ReturnType<typeof ReviewSplit>>();
	let selected = $state('');
	let open = $state(false);
	let filtersOpen = $state(false);
	let busy = $state(false);
	let picked = $state<string[]>();
	let rejecting = $state(false);
	let problem = $state('');

	export const snapshot = {
		capture: () => ({ selected, open }),
		restore: (saved: { selected: string; open: boolean }) => {
			selected = saved.selected;
			const waiting = data.entries.some(({ id }) => id === saved.selected);
			open = saved.open && waiting;
			if (waiting) void keepFocus(() => document.getElementById('review-title'));
		}
	};

	const { red_pages, events, funding, jobs, toolbox } = coilLabel;
	type Filter = {
		name: string;
		label: string;
		value: string;
		/** The choice that needs no filter in the address. */
		standard: string;
		options: Record<string, string>;
	};
	const filters = $derived<Filter[]>([
		{
			name: 'status',
			label: 'Status',
			value: data.currentStatus,
			standard: 'open',
			options: {
				open: 'Waiting for a decision',
				pending_review: 'Not looked at yet',
				needs_info: 'Waiting on info',
				approved: 'Published',
				rejected: 'Rejected',
				archived: 'Archived',
				all: 'Every import'
			}
		},
		{
			name: 'coil',
			label: 'Type',
			value: data.currentCoil,
			standard: 'all',
			options: { all: 'All types', events, funding, jobs, red_pages, toolbox }
		},
		{
			name: 'dedupeResult',
			label: 'Already listed',
			value: data.currentDedupeResult,
			standard: 'all',
			options: {
				all: 'Any',
				new: dedupeLabel.new,
				ambiguous: 'May already be listed',
				update: 'Changes an existing listing',
				duplicate: 'Already listed'
			}
		},
		{
			name: 'priority',
			label: 'Priority',
			value: data.currentPriority,
			standard: 'all',
			options: { all: 'Any priority', ...priorityLabel }
		},
		{
			name: 'sourceId',
			label: 'Source',
			value: data.currentSourceId,
			standard: 'all',
			options: {
				all: 'All sources',
				...Object.fromEntries(data.sourceOptions.map(({ id, name }) => [id, name]))
			}
		}
	]);
	const active = $derived(filters.filter(({ value, standard }) => value !== standard));
	const filtered = $derived(active.length > 0 || !!data.currentSearch);
	const eligible = $derived(data.entries.filter((entry) => entry.selectable));

	/** An import that lacks something can be rejected with the others, but not published. */
	const ready = $derived(
		(picked ?? []).filter((id) => data.entries.some((entry) => entry.id === id && !entry.issue))
	);

	// Another page, search or filter shows other rows, and only rows on screen may be decided.
	afterNavigate(() => {
		picked = picked && eligible.length ? [] : undefined;
	});

	function withFilter(name: string, value?: string) {
		const params = new URLSearchParams(page.url.search);
		params.delete('page');
		if (value) params.set(name, value);
		else params.delete(name);
		return resolve(`/admin/sources/review${params.size ? `?${params}` : ''}`);
	}
	function filterBy(name: string, value: string) {
		selected = '';
		open = false;
		void goto(withFilter(name, value), { keepFocus: true });
	}
	async function decided(message: string) {
		const id = selected || data.entries[0]?.id;
		await split?.settle();
		toast.success(message, {
			action: id
				? { label: 'Open', onClick: () => openDecided(resolve(`/admin/sources/review/${id}`)) }
				: undefined
		});
	}
	function together(word: string): SubmitFunction {
		return ({ cancel }) => {
			if (busy) return cancel();
			busy = true;
			problem = '';
			return async ({ result }) => {
				busy = false;
				if (result.type === 'redirect') return applyAction(result);
				if (result.type === 'error') {
					const error = lostText(result);
					if (rejecting) problem = error;
					else toast.error(error);
					return;
				}
				rejecting = false;
				const titles = new Map(data.entries.map(({ id, title }) => [id, title]));
				const titleOf = (id: string) => titles.get(id);
				await invalidateAll();
				// Keep the ones that were not changed ticked, so it is clear which they are.
				const left =
					result.type === 'failure'
						? picked?.filter((id) => eligible.some((entry) => entry.id === id))
						: [];
				picked = left?.length ? left : undefined;
				await tick();
				// The button that was pressed may be gone, so the keyboard starts again from the list.
				const heading = document.querySelector<HTMLElement>('#admin-main h1');
				if (heading) heading.tabIndex = -1;
				heading?.focus({ preventScroll: true });
				if (result.type === 'success') {
					const count = Number(result.data?.count ?? 0);
					toast.success(`${count} ${count === 1 ? 'import' : 'imports'} ${word}`);
				} else
					toast.error(skippedText(result.data, titleOf, word) ?? 'Some imports were not changed.');
			};
		};
	}
</script>

<ReviewSplit
	bind:this={split}
	bind:selected
	bind:open
	bind:picked
	{busy}
	name="Import review"
	groups={data.entries.length ? [{ key: 'imports', count: data.total, items: data.entries }] : []}
	offset={(data.currentPage - 1) * 25}
	footer={data.total > 25 ? pager : undefined}
>
	{#snippet header()}
		<ListToolbar
			title="Import review"
			count={data.total}
			search={data.currentSearch}
			searchLabel="Search imports"
			keep={Object.fromEntries(active.map(({ name, value }) => [name, value]))}
			filtersLabel="Filters"
			bind:filtersOpen
			chips={active.map(({ name, label, value, options }) => ({
				text: options[value] ?? value,
				href: withFilter(name),
				label: `Remove filter ${label.toLowerCase()}`
			}))}
			clearHref={resolve('/admin/sources/review')}
		>
			{#snippet filters()}{@render choices()}{/snippet}
			{#snippet actions()}
				{#if eligible.length}<Button
						variant="outline"
						size="sm"
						onclick={() => (picked = picked ? undefined : [])}>{picked ? 'Done' : 'Select'}</Button
					>{/if}
			{/snippet}
		</ListToolbar>
		{#if !data.schemaHealth.ok}<p role="alert" class="text-sm text-destructive">
				{data.schemaHealth.message}
			</p>{/if}
		{#if picked}
			<div
				class="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md bg-[var(--color-lakebed-100)] py-0.5 pr-1 pl-3 text-sm max-lg:sticky max-lg:top-[calc(3rem+1px)] max-lg:z-20"
			>
				<span class="mr-auto" role="status"
					>{#if picked.length}{picked.length}
						<span class="max-sm:sr-only">selected</span>{:else}Choose imports{/if}</span
				>
				{#if picked.length < eligible.length}<Button
						variant="ghost"
						size="sm"
						aria-label="Select all {eligible.length} imports that can be chosen"
						onclick={(event) => {
							const bar = event.currentTarget.parentElement;
							picked = eligible.map(({ id }) => id);
							void keepFocus(() => bar?.querySelector('button'));
						}}>Select all</Button
					>{/if}
				{#if picked.length}
					<Button
						variant="outline"
						size="sm"
						disabled={busy}
						onclick={() => {
							problem = '';
							rejecting = true;
						}}>Reject…</Button
					>
					{#if ready.length}<form
							method="POST"
							action="?/bulkApprove"
							use:enhance={together('published')}
						>
							{#each ready as id (id)}<input type="hidden" name="candidateId" value={id} />{/each}
							<Button type="submit" size="sm" disabled={busy}
								>{busy
									? 'Saving…'
									: ready.length < picked.length
										? `Publish ${ready.length}`
										: 'Publish'}</Button
							>
						</form>{/if}
				{/if}
				{#if eligible.length < data.entries.length}<p
						class="w-full pb-1 text-[0.8125rem] text-[var(--mid)]"
					>
						Grayed imports are decided one at a time.
					</p>{/if}
			</div>
		{/if}
	{/snippet}

	{#snippet empty()}
		{#if filtered}<p class="self-start py-10 text-center text-sm text-[var(--mid)]" role="status">
				No imports found.
				<a class="font-medium text-link" href={resolve('/admin/sources/review')}
					>Show all waiting imports</a
				>
			</p>{:else}
			<Empty.Root>
				<CircleCheck
					aria-hidden="true"
					class="mb-3 size-10 text-[var(--color-pinyon-600)]"
					strokeWidth={1.5}
				/>
				<Empty.Header>
					<h2 class="mb-1 text-lg font-semibold">All caught up</h2>
					<Empty.Description
						>What your sources find appears here before it is published.</Empty.Description
					>
				</Empty.Header>
				<Empty.Content
					><Button variant="outline" size="sm" href={resolve('/admin/sources')}>See sources</Button
					></Empty.Content
				>
			</Empty.Root>
		{/if}
	{/snippet}

	{#snippet preview(entry)}<ImportReview
			{entry}
			choosing={!!picked}
			bind:busy
			onsaved={decided}
			ontaken={() => split?.settle()}
		/>{/snippet}
</ReviewSplit>

{#snippet pager()}<Pager total={data.total} current={data.currentPage} pageSize={25} />{/snippet}

{#snippet choices()}
	{@const [status, ...others] = filters}
	<div class="px-2 py-1 text-xs font-medium text-muted-foreground">{status.label}</div>
	{#each Object.entries(status.options) as [value, label] (value)}
		<FilterChoice
			{label}
			pressed={status.value === value}
			onclick={() => {
				filtersOpen = false;
				filterBy(status.name, value);
			}}
		/>
	{/each}
	<div class="mt-2 grid gap-3 border-t px-1 pt-3 pb-1">
		{#each others as { name, label, value, options } (name)}
			<OptionField
				{name}
				{label}
				{value}
				empty=""
				options={toOptions(options)}
				onchange={(next) => filterBy(name, next)}
			/>
		{/each}
	</div>
{/snippet}

<AlertDialog.Root bind:open={rejecting}>
	<AlertDialog.Content {busy}>
		<AlertDialog.Header>
			<AlertDialog.Title
				>Reject {picked?.length}
				{picked?.length === 1 ? 'import' : 'imports'}?</AlertDialog.Title
			>
			<AlertDialog.Description>They will not be published.</AlertDialog.Description>
		</AlertDialog.Header>
		<form method="POST" action="?/bulkReject" use:enhance={together('rejected')} class="space-y-3">
			{#each picked ?? [] as id (id)}<input type="hidden" name="candidateId" value={id} />{/each}
			<OptionField
				name="rejectionReason"
				label="Reason"
				value="other"
				empty=""
				options={toOptions(rejectionLabel)}
			/>
			<div class="space-y-1">
				<label for="bulk-note" class="text-sm font-medium">Note (optional)</label>
				<Textarea id="bulk-note" name="reviewNotes" rows={2} />
			</div>
			{#if problem}<p role="alert" class="text-sm text-destructive">{problem}</p>{/if}
			<AlertDialog.Footer>
				<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
				<AlertDialog.Action type="submit" aria-disabled={busy}
					>{busy ? 'Rejecting…' : 'Reject'}</AlertDialog.Action
				>
			</AlertDialog.Footer>
		</form>
	</AlertDialog.Content>
</AlertDialog.Root>
