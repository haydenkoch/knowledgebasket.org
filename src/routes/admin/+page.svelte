<script lang="ts">
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import Eye from '@lucide/svelte/icons/eye';
	import { toast } from 'svelte-sonner';
	import { applyAction, enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { SubmitFunction } from '@sveltejs/kit';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import * as Empty from '$lib/components/ui/empty/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';
	import FilterChoice from '$lib/components/organisms/admin/FilterChoice.svelte';
	import ImportReview from '$lib/components/organisms/admin/ImportReview.svelte';
	import ListToolbar from '$lib/components/organisms/admin/ListToolbar.svelte';
	import Pager from '$lib/components/organisms/admin/Pager.svelte';
	import ReviewPreview from '$lib/components/organisms/admin/ReviewPreview.svelte';
	import { fieldIn, keepFocus, lostText } from '$lib/components/organisms/admin/editor-support';
	import ReviewSplit from '$lib/components/organisms/admin/ReviewSplit.svelte';
	import { justDecided, markDecided, shortTitle, type ReviewEntry } from '$lib/admin/review';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let split = $state<ReturnType<typeof ReviewSplit>>();
	let selected = $state('');
	let open = $state(false);
	let filtersOpen = $state(false);
	let busy = $state(false);
	let problem = $state('');
	let rejecting = $state(false);

	const waiting = () => data.sections.flatMap(({ items }) => items.map(({ id }) => id));
	// Coming back from the editor returns to the item that was open, or the one after it if that
	// one is done.
	export const snapshot = {
		capture: () => ({ order: waiting().slice(Math.max(0, waiting().indexOf(selected))), open }),
		restore: (saved: { order: string[]; open: boolean }) => {
			const left = waiting();
			selected = saved.order.find((id) => left.includes(id)) ?? left.at(-1) ?? '';
			open = saved.open && !!selected;
			if (selected) void keepFocus(() => document.getElementById('review-title'));
		}
	};

	const everything = $derived(data.counts.reduce((sum, { count }) => sum + count, 0));
	const filters = $derived([
		{ tab: 'all', title: 'Everything', count: everything },
		...data.counts
	]);
	const filter = $derived(
		data.tab === 'all'
			? undefined
			: (data.counts.find(({ tab }) => tab === data.tab)?.title ?? 'Submissions')
	);
	const showSources = $derived(!!data.sourceIssues && ['all', 'sources'].includes(data.tab));

	function choose(tab: string) {
		filtersOpen = false;
		selected = '';
		open = false;
		return goto(resolve(tab === 'all' ? '/admin' : `/admin?tab=${tab}`));
	}
	async function decided(message: string, href?: ReviewEntry['href']) {
		problem = '';
		await split?.settle();
		toast.success(message, {
			action: href ? { label: 'Open', onClick: () => goto(resolve(href)) } : undefined
		});
	}
	function review(entry: ReviewEntry): SubmitFunction {
		return ({ formData, cancel, submitter }) => {
			if (busy || justDecided()) return cancel();
			busy = true;
			problem = '';
			const word = formData.get('decision') === 'reject' ? 'rejected' : 'published';
			return async ({ result }) => {
				// Stays busy until the next item is in place, so a second click cannot land on this one.
				if (result.type !== 'success') busy = false;
				// The question stays open until the answer is saved, so a typed reason is never lost.
				if (
					['success', 'redirect'].includes(result.type) ||
					('status' in result && result.status === 409)
				)
					rejecting = false;
				if (result.type === 'success')
					await decided(`“${shortTitle(entry.title)}” ${word}`, entry.href).finally(() => {
						busy = false;
						markDecided();
					});
				else if (result.type === 'failure') {
					const error = String(result.data?.error ?? 'That decision was not saved. Try again.');
					if (result.status !== 409) {
						problem = error;
						return void keepFocus(() => submitter);
					}
					// Someone else decided it first, so move on to what is left.
					await split?.settle();
					toast.error(error);
				} else if (result.type === 'error') {
					// The default handling would replace the inbox with an error page.
					problem = lostText(result);
					void keepFocus(() => submitter);
				} else await applyAction(result);
			};
		};
	}
	$effect(() => {
		void selected;
		problem = '';
	});
</script>

<svelte:head>
	<title>Inbox | KB Admin</title>
</svelte:head>

{#snippet notice(href: '/admin/privacy' | '/admin/sources/health', text: string, dot: string)}
	<a
		href={resolve(href)}
		class="flex min-h-10 items-center gap-2 rounded-md px-2 text-sm font-medium hover:bg-[var(--color-granite-50)]"
		><span aria-hidden="true" class="mr-1.5 size-2 rounded-full {dot}"></span>{text}<ChevronRight
			class="ml-auto size-4 text-[var(--mid)]"
		/></a
	>
{/snippet}

{#snippet notices()}
	<div class="border-b border-border py-1">
		{#if data.privacyCount}{@render notice(
				'/admin/privacy',
				`${data.privacyCount} privacy ${data.privacyCount === 1 ? 'request' : 'requests'}`,
				'bg-[var(--color-ember-600)]'
			)}{/if}
		{#if showSources}{@render notice(
				'/admin/sources/health',
				`${data.sourceIssues} ${data.sourceIssues === 1 ? 'source needs' : 'sources need'} attention`,
				'bg-[var(--color-flicker-600)]'
			)}{/if}
	</div>
{/snippet}

<ReviewSplit
	bind:this={split}
	bind:selected
	bind:open
	{busy}
	name="Inbox"
	groups={data.sections.map((section) => ({
		...section,
		title: data.sections.length > 1 ? section.title : undefined,
		href: resolve(section.href)
	}))}
	offset={data.pageSize ? (data.page - 1) * data.pageSize : 0}
	before={data.privacyCount || showSources ? notices : undefined}
	footer={data.pageSize && data.total > data.pageSize ? pager : undefined}
>
	{#snippet header()}
		<ListToolbar
			title="Inbox"
			count={data.total}
			filtersLabel="Filters"
			bind:filtersOpen
			chips={filter
				? [{ text: filter, href: resolve('/admin'), label: 'Remove filter ' + filter }]
				: []}
		>
			{#snippet filters()}{@render kinds()}{/snippet}
		</ListToolbar>
		{#if data.privacyCount === null}
			<p role="alert" class="text-sm text-destructive">
				Privacy requests could not be counted. <a
					class="font-medium text-link"
					href={resolve('/admin/privacy')}>Open privacy requests</a
				>
			</p>
		{/if}
	{/snippet}

	{#snippet empty()}
		<Empty.Root>
			<CircleCheck
				aria-hidden="true"
				class="mb-3 size-10 text-[var(--color-pinyon-600)]"
				strokeWidth={1.5}
			/>
			<Empty.Header>
				<h2 class="mb-1 text-lg font-semibold">
					{filter ? `No ${filter.toLowerCase()} waiting` : 'All caught up'}
				</h2>
				<Empty.Description
					>New submissions and imports appear here when they need a decision.</Empty.Description
				>
			</Empty.Header>
			{#if filter}<Empty.Content
					><Button variant="outline" size="sm" href={resolve('/admin')}>Show everything</Button
					></Empty.Content
				>{/if}
		</Empty.Root>
	{/snippet}

	{#snippet preview(entry)}
		{#if entry.kind === 'source_candidates'}
			<ImportReview {entry} bind:busy onsaved={(message) => decided(message, entry.href)} />
		{:else}
			<ReviewPreview {entry}>
				{#snippet note()}
					{#if entry.issue}<p class="mt-3 text-sm font-medium text-[var(--color-ember-800)]">
							{entry.issue}
						</p>{/if}
				{/snippet}
			</ReviewPreview>
			{#if problem && !rejecting}<p role="alert" class="py-2 text-sm text-destructive">
					{problem}
				</p>{/if}
			<form
				method="POST"
				action="?/review"
				use:enhance={review(entry)}
				aria-label={entry.title}
				class="sticky bottom-0 z-10 flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-white py-3"
			>
				<input type="hidden" name="kind" value={entry.kind} />
				<input type="hidden" name="id" value={entry.id} />
				<Button
					type="button"
					variant="ghost"
					class="-ml-2"
					disabled={busy}
					onclick={() => {
						problem = '';
						rejecting = true;
					}}>Reject…</Button
				>
				<span class="ml-auto"></span>
				{#if entry.previewHref}<Button
						variant="ghost"
						href={resolve(entry.previewHref)}
						target="_blank"
						rel="noreferrer"
						aria-label="Preview listing"
						title="Preview listing"
						class="max-lg:size-9 max-lg:p-0 lg:max-xl:hidden"
						><Eye /><span class="hidden xl:inline">Preview</span></Button
					>{/if}
				<Button
					href={resolve(entry.href) + (entry.fix ? `#${fieldIn(entry.fix) ?? ''}` : '')}
					variant={entry.issue ? 'default' : 'outline'}
					>{entry.issue ? 'Fix listing' : 'Edit first'}</Button
				>
				{#if !entry.issue}<Button
						type="submit"
						name="decision"
						value="approve"
						class="min-w-24"
						disabled={busy}>{busy ? 'Saving…' : 'Publish'}</Button
					>{/if}
			</form>
			<AlertDialog.Root bind:open={rejecting}>
				<AlertDialog.Content {busy}>
					<AlertDialog.Header>
						<AlertDialog.Title class="wrap-anywhere">Reject “{entry.title}”?</AlertDialog.Title>
						<AlertDialog.Description>
							It stays off the site. A contributor who submitted it is emailed that it was declined.
						</AlertDialog.Description>
					</AlertDialog.Header>
					<form method="POST" action="?/review" use:enhance={review(entry)} class="space-y-3">
						<input type="hidden" name="kind" value={entry.kind} />
						<input type="hidden" name="id" value={entry.id} />
						<input type="hidden" name="decision" value="reject" />
						<label for="reject-reason" class="text-sm font-medium">Reason (optional)</label>
						<Textarea id="reject-reason" name="note" rows={2} aria-describedby="reject-hint" />
						<p id="reject-hint" class="text-xs text-[var(--mid)]">
							Kept with the listing for staff
						</p>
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
		{/if}
	{/snippet}
</ReviewSplit>

{#snippet pager()}
	<Pager total={data.total} current={data.page} pageSize={data.pageSize ?? 25} />
{/snippet}

{#snippet kinds()}
	<div>
		{#each filters as { tab, title, count } (tab)}
			<FilterChoice label={title} {count} pressed={data.tab === tab} onclick={() => choose(tab)} />
		{/each}
	</div>
{/snippet}
