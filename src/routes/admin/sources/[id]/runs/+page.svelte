<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import type { SubmitFunction } from '@sveltejs/kit';
	import AdminPageHeader from '$lib/components/organisms/admin/AdminPageHeader.svelte';
	import AdminRow from '$lib/components/organisms/admin/AdminRow.svelte';
	import CollapsibleDebug from '$lib/components/organisms/admin/CollapsibleDebug.svelte';
	import Disclosure from '$lib/components/organisms/admin/Disclosure.svelte';
	import StatusBadge from '$lib/components/organisms/admin/StatusBadge.svelte';
	import { keepFocus, lostText } from '$lib/components/organisms/admin/editor-support';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Spinner } from '$lib/components/ui/spinner/index.js';
	import { formatDateTime, shortDate } from '$lib/admin/labels';
	import {
		checkLost,
		checksPaused,
		countList,
		countOf,
		foundText,
		importProblem
	} from '$lib/admin/source-state';

	let { data, form } = $props();
	let running = $state<'preview' | 'check'>();
	let lost = $state('');

	const result = $derived(
		form && 'preview' in form
			? form.preview
			: form && 'importResult' in form
				? form.importResult
				: null
	);
	const imported = $derived(form && 'importResult' in form ? form.importResult : null);
	const names = $derived(
		(result?.candidates ?? []).slice(0, 6).map(({ normalizedData }) => {
			const data: Record<string, unknown> = { ...normalizedData };
			const text = (key: string) => (typeof data[key] === 'string' ? data[key].trim() : '');
			return {
				title: text('title') || text('name') || 'Untitled',
				details: [
					text('start_date') && shortDate(text('start_date')),
					text('deadline') && `Deadline ${shortDate(text('deadline'))}`,
					text('location_name') ||
						[text('location_city'), text('location_state')].filter(Boolean).join(', ') ||
						text('location')
				].filter(Boolean)
			};
		})
	);
	const reviewHref = $derived(resolve('/admin/sources/review') + '?sourceId=' + data.source.id);

	const send =
		(what: 'preview' | 'check'): SubmitFunction =>
		({ cancel, submitter }) => {
			if (running) return cancel();
			running = what;
			lost = '';
			return async ({ result, update }) => {
				// The page and its last result stay when no answer comes back.
				if (result.type === 'error') lost = result.status === 401 ? lostText(result) : checkLost;
				else await update();
				running = undefined;
				void keepFocus(() => submitter);
			};
		};
</script>

<div class="space-y-3">
	<AdminPageHeader title="Activity">
		{#snippet meta()}
			<StatusBadge label={data.state.label} tone={data.state.tone} />
			{#if data.waiting}<a href={reviewHref}>{countOf(data.waiting, data.source.coils)} to review</a
				>{/if}
			<a href={data.source.sourceUrl} target="_blank" rel="external noreferrer">Open the website</a>
			{#if data.ingestionUnavailable || !data.source.adapterType}<span id="paused"
					>{data.ingestionUnavailable
						? checksPaused
						: 'First open the source and choose how its page is read.'}</span
				>{/if}
		{/snippet}
		{#snippet actions()}
			<form method="POST" action="?/testSource" use:enhance={send('preview')}>
				<Button
					type="submit"
					variant="outline"
					size="sm"
					title="See what a check would find, without saving anything"
					aria-describedby={data.ingestionUnavailable || !data.source.adapterType
						? 'paused'
						: undefined}
					disabled={!!data.ingestionUnavailable || !!running || !data.source.adapterType}
					>{#if running === 'preview'}<Spinner />Reading…{:else}Test check{/if}</Button
				>
			</form>
			<form method="POST" action="?/runImport" use:enhance={send('check')}>
				<Button
					type="submit"
					size="sm"
					aria-describedby={data.ingestionUnavailable || !data.source.adapterType
						? 'paused'
						: undefined}
					disabled={!!data.ingestionUnavailable || !!running || !data.source.adapterType}
					>{#if running === 'check'}<Spinner />Checking…{:else}Check now{/if}</Button
				>
			</form>
		{/snippet}
	</AdminPageHeader>
	{#if data.problem}<p class="text-sm">{data.problem}. {data.step}</p>{/if}

	{#if lost || (form && 'error' in form)}<p role="alert" class="text-sm text-destructive">
			{lost || importProblem(form && 'error' in form ? form.error : '', data.checks[0])}
		</p>{/if}

	<div role="status">
		{#if result}
			<section class="rounded-lg border border-border p-3 text-sm" aria-labelledby="result">
				<h2 id="result" class="font-semibold">
					{#if imported}{foundText(
							{
								itemsNew: imported.dedupeCounts.new,
								itemsUpdated: imported.dedupeCounts.update,
								candidatesCreated: imported.candidatesCreated,
								autoApprovedCount: imported.autoApprovedCount
							},
							data.source.coils
						)}{:else}Test only. Nothing was saved.{/if}
				</h2>
				<p class="text-[var(--mid)]">
					{countList([
						[result.dedupeCounts.new, 'new'],
						[result.dedupeCounts.update, 'changed'],
						[result.dedupeCounts.duplicate, 'already listed'],
						[result.dedupeCounts.ambiguous, 'may already be listed']
					]) || 'Nothing was found on the page.'}
				</p>
				{#if names.length}
					<ul class="mt-2 space-y-1">
						{#each names as name, i (i)}<li class="truncate">
								{name.title}{#each name.details as detail, n (n)}<span
										class="ml-3 text-[var(--mid)]">{detail}</span
									>{/each}
							</li>{/each}
					</ul>
					{#if result.candidates.length > names.length}<p class="mt-1 text-[var(--mid)]">
							And {result.candidates.length - names.length} more
						</p>{/if}
				{/if}
				<div class="mt-2">
					<Disclosure title="Technical details"
						><CollapsibleDebug label="Result" data={result} /></Disclosure
					>
				</div>
			</section>
		{/if}
	</div>

	<div class="grid grid-cols-[minmax(0,1fr)] items-start gap-x-8 gap-y-6 xl:grid-cols-2">
		<section aria-labelledby="checks">
			<h2 id="checks" class="mb-1 text-sm font-semibold">Checks</h2>
			{#if data.checks.length}
				<ul class="divide-y divide-border border-y border-border">
					{#each data.checks as check (check.id)}
						<li class="flex items-start gap-2 py-1">
							<span class="flex h-9 items-center"><StatusBadge label="" tone={check.tone} /></span>
							<div class="min-w-0 flex-1">
								<Disclosure title={check.text}>
									<div class="space-y-2 pl-5.5">
										<p class="text-[0.8125rem] text-[var(--mid)]">
											{check.byStaff ? 'Started by staff.' : 'Automatic check.'}
											{check.read}
										</p>
										<Disclosure title="Technical details"
											><CollapsibleDebug label="Stored record" data={check.technical} /></Disclosure
										>
									</div>
								</Disclosure>
							</div>
							<time
								datetime={check.at.toISOString()}
								class="flex h-9 shrink-0 items-center text-[0.8125rem] text-[var(--mid)] tabular-nums"
								><span class="sm:hidden">{shortDate(check.at)}</span><span class="hidden sm:inline"
									>{formatDateTime(check.at)}</span
								></time
							>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="py-2 text-sm text-[var(--mid)]">
					Not checked yet. Each check will be listed here with what it found.
				</p>
			{/if}
		</section>

		<section aria-labelledby="finds">
			<h2 id="finds" class="mb-1 text-sm font-semibold">Latest finds</h2>
			{#if data.finds.length}
				<ul class="divide-y divide-border border-y border-border">
					{#each data.finds as find (find.id)}
						<AdminRow
							href={resolve('/admin/sources/review/[id]', { id: find.id })}
							title={find.title}
							image={find}
							kind={find.coil}
						>
							{#snippet aside()}
								<span class="hidden sm:inline">{shortDate(find.at)}</span>
								<span class="sm:w-32"><StatusBadge status={find.status} /></span>
							{/snippet}
						</AdminRow>
					{/each}
				</ul>
			{:else}
				<p class="py-2 text-sm text-[var(--mid)]">
					Nothing to list yet. What this source finds will appear here.
				</p>
			{/if}
		</section>
	</div>
</div>
