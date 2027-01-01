<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import type { SubmitFunction } from '@sveltejs/kit';
	import AdminPageHeader from '$lib/components/organisms/admin/AdminPageHeader.svelte';
	import AdminRow from '$lib/components/organisms/admin/AdminRow.svelte';
	import Disclosure from '$lib/components/organisms/admin/Disclosure.svelte';
	import StatusBadge from '$lib/components/organisms/admin/StatusBadge.svelte';
	import { sourceKind } from '$lib/components/organisms/admin/kinds';
	import { keepFocus, lostText } from '$lib/components/organisms/admin/editor-support';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Spinner } from '$lib/components/ui/spinner/index.js';
	import * as Table from '$lib/components/ui/table/index.js';
	import { curationReasonLabel, formatDateTime, friendly, pct, timeAgo } from '$lib/admin/labels';
	import { adapterLabel, checkLost, checksPaused, failureText } from '$lib/admin/source-state';

	let { data, form } = $props();
	let running = $state<string>();
	let lost = $state('');

	const send =
		(id: string): SubmitFunction =>
		({ cancel, submitter }) => {
			if (running) return cancel();
			running = id;
			lost = '';
			return async ({ result, update }) => {
				// The page stays as it is when no answer comes back.
				if (result.type === 'error') lost = result.status === 401 ? lostText(result) : checkLost;
				else await update();
				running = undefined;
				void keepFocus(() => submitter);
			};
		};
	const plural = (count: number, one: string, many = one + 's') =>
		`${count} ${count === 1 ? one : many}`;
	const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

	type Row = { sourceId?: string; name: string; cells: (string | number)[] };
</script>

{#snippet report(title: string, hint: string, columns: string[], rows: Row[], check = false)}
	<section class="space-y-1">
		<h3 class="text-sm font-semibold">{title}</h3>
		<p class="text-[0.8125rem] text-[var(--mid)]">{hint}</p>
		{#if rows.length}
			<Table.Root class="report-table">
				<Table.Header>
					<Table.Row>
						{#each columns as column (column)}<Table.Head>{column}</Table.Head>{/each}
						{#if check}<Table.Head><span class="sr-only">Check again</span></Table.Head>{/if}
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each rows as row, i (i)}
						<Table.Row>
							<Table.Cell data-label={columns[0]} class="font-medium">
								{#if row.sourceId}<a
										class="hover:text-link"
										href={resolve('/admin/sources/[id]', { id: row.sourceId })}>{row.name}</a
									>{:else}{row.name}{/if}
							</Table.Cell>
							{#each row.cells as cell, c (c)}<Table.Cell
									data-label={columns[c + 1]}
									class="text-[var(--mid)] tabular-nums">{cell}</Table.Cell
								>{/each}
							{#if check && row.sourceId}
								<Table.Cell class="text-right">
									<form method="POST" action="?/retrySource" use:enhance={send(row.sourceId)}>
										<input type="hidden" name="sourceId" value={row.sourceId} />
										<Button
											type="submit"
											variant="outline"
											size="sm"
											aria-label="Check {row.name} again"
											disabled={!!data.ingestionUnavailable || !!running}
											>{running === row.sourceId ? 'Checking…' : 'Check again'}</Button
										>
									</form>
								</Table.Cell>
							{/if}
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		{:else}<p class="py-2 text-sm">Nothing to show yet.</p>{/if}
	</section>
{/snippet}

<div class="space-y-3">
	<AdminPageHeader title="Needs attention" count={data.attention.length}>
		{#snippet meta()}
			{#if data.latestSchedulerRun?.startedAt || !data.ingestionUnavailable}<span
					>{data.latestSchedulerRun?.startedAt
						? `Last automatic check ${timeAgo(data.latestSchedulerRun.startedAt).toLowerCase()}`
						: 'No automatic checks yet'}</span
				>{/if}
			{#if data.ingestionUnavailable}<span id="paused">{checksPaused}</span>{/if}
		{/snippet}
		{#snippet actions()}
			<form method="POST" action="?/runDueNow" use:enhance={send('due')}>
				<Button
					type="submit"
					size="sm"
					aria-describedby={data.ingestionUnavailable ? 'paused' : undefined}
					disabled={!!data.ingestionUnavailable || !!running}
					>{#if running === 'due'}<Spinner />Checking…{:else}Check what is due{/if}</Button
				>
			</form>
		{/snippet}
	</AdminPageHeader>

	<div role="status" class="text-sm empty:hidden">
		{#if form?.runResult}
			{@const run = form.runResult}
			<p class="rounded-md bg-muted px-3 py-2">
				{#if run.lockRefused}
					Another check is already running. Open this page again in a few minutes to see what it
					found.
				{:else if !run.totalSelected}
					Nothing is due right now.
				{:else}
					Checked {run.totalProcessed} of {plural(run.totalSelected, 'source')}. Found {plural(
						run.totalCandidatesCreated,
						'new or changed item'
					)}{run.totalAutoApproved ? `, ${run.totalAutoApproved} published by itself` : ''}.
					{#if run.deferredForBudget}
						{plural(run.deferredForBudget, 'source')} will be checked on the next pass.{/if}
					{#if run.staleRunsClosed}
						{plural(run.staleRunsClosed, 'check')} that had stopped halfway {run.staleRunsClosed ===
						1
							? 'was'
							: 'were'} closed.{/if}
				{/if}
			</p>
		{:else if form?.retryResult?.success}
			<p class="rounded-md bg-muted px-3 py-2">The source was checked.</p>
		{/if}
	</div>
	{#if lost || form?.error}<p role="alert" class="text-sm text-destructive">
			{lost
				? lost
				: form?.retryResult
					? 'The check did not work. Open the source to see why.'
					: data.ingestionUnavailable
						? checksPaused
						: form?.error}
		</p>{/if}

	{#if data.attention.length}
		<ul class="divide-y divide-border border-y border-border">
			{#each data.attention as source (source.id)}
				<AdminRow
					href={resolve('/admin/sources/[id]', { id: source.id })}
					title={source.name}
					kind={sourceKind(source.coils)}
				>
					<p class="text-[0.8125rem] text-[var(--dark)]">
						<span class="mr-1.5 inline-block sm:hidden"
							><StatusBadge label="" tone={source.state.tone} /></span
						>{source.problem}. <span class="text-[var(--mid)]">{source.step}</span>
					</p>
					{#snippet aside()}
						{#if source.lastCheckedAt}<span class="hidden lg:inline"
								>Checked {timeAgo(source.lastCheckedAt).toLowerCase()}</span
							>{/if}
						<span class="hidden sm:inline lg:w-36"
							><StatusBadge label={source.state.label} tone={source.state.tone} /></span
						>
					{/snippet}
				</AdminRow>
			{/each}
		</ul>
	{:else}
		<p class="py-10 text-center text-sm text-[var(--mid)]">
			{data.anySource ? 'Every source that is turned on is working.' : 'There are no sources yet.'}
			<a class="font-medium text-link" href={resolve('/admin/sources')}
				>{data.anySource ? 'Show all sources' : 'Go to Sources'}</a
			>
		</p>
	{/if}

	<div>
		<Disclosure title="Recent checks">
			<div class="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-6 xl:grid-cols-2">
				{@render report(
					'Latest rounds',
					'Each round checks every source that is due.',
					['When', 'Sources', 'New', 'Changed'],
					data.recentSchedulerRuns.map((run) => ({
						name: formatDateTime(run.startedAt),
						cells: [run.totalSources, run.totalNew, run.totalUpdated]
					}))
				)}
				{@render report(
					'Latest failures',
					'Checks that did not finish, newest first.',
					['Source', 'What happened', 'When'],
					data.recentFailures.map(({ log, sourceName }) => ({
						sourceId: log.sourceId,
						name: sourceName,
						cells: [failureText(log.errorCategory), timeAgo(log.attemptedAt)]
					}))
				)}
			</div>
		</Disclosure>
		<Disclosure title="How useful each source is">
			<div class="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-6 xl:grid-cols-2">
				{#if data.tidy.length}
					{@render report(
						'Worth another look',
						'Settings or results that could be better.',
						['Source', 'Why'],
						data.tidy.map((row) => ({
							sourceId: row.sourceId,
							name: row.sourceName,
							cells: [row.reasons.map((reason) => friendly(curationReasonLabel, reason)).join(', ')]
						}))
					)}
				{/if}
				{@render report(
					'Few new items',
					'Pages that rarely have something new.',
					['Source', 'New', 'Items seen', 'New items'],
					data.lowYield.map((row) => ({
						sourceId: row.sourceId,
						name: row.sourceName,
						cells: [pct(row.yieldRatio), row.totalFetched, row.totalNew]
					}))
				)}
				{@render report(
					'Mostly changes',
					'Pages where most finds change something already listed.',
					['Source', 'Changes', 'Changed items', 'Items read'],
					data.updateHeavy.map((row) => ({
						sourceId: row.sourceId,
						name: row.sourceName,
						cells: [pct(row.updateRatio), row.totalUpdated, row.totalNormalized]
					}))
				)}
				{@render report(
					'Accepted by staff',
					'How often finds are accepted after review.',
					['Source', 'Accepted', 'Reviewed', 'Accepted items'],
					data.approvalRates.map((row) => ({
						sourceId: row.sourceId,
						name: row.sourceName,
						cells: [pct(row.approvalRatio), row.totalReviewed, row.totalApproved]
					}))
				)}
				{@render report(
					'Already listed',
					'Pages that mostly repeat items the site already has.',
					['Source', 'Repeats', 'Repeated items', 'Items read'],
					data.duplicateHeavy.map((row) => ({
						sourceId: row.sourceId,
						name: row.sourceName,
						cells: [pct(row.duplicateRatio), row.totalDuplicate, row.totalNormalized]
					})),
					true
				)}
			</div>
		</Disclosure>
		<Disclosure title="Technical details">
			<div class="space-y-6">
				{@render report(
					'Import quality',
					'Failures and missing information in recent checks.',
					[
						'Source',
						'Checks',
						'Failed',
						'No picture',
						'Low confidence',
						'Details not read',
						'AI conflicts',
						'Average time'
					],
					data.runHealthMetrics.map((row) => ({
						sourceId: row.sourceId,
						name: row.sourceName,
						cells: [
							row.totalRuns,
							row.failedRuns,
							pct(row.missingImageRate),
							pct(row.lowConfidenceRate),
							pct(row.enrichmentFailureRate),
							pct(row.aiConflictRate),
							seconds(row.avgDurationMs)
						]
					}))
				)}
				{@render report(
					'Import methods',
					'How each way of reading a page performs.',
					['Method', 'Sources', 'Worked', 'Failed'],
					data.adapterStats.map((row) => ({
						name: friendly(adapterLabel, row.adapterType),
						cells: [row.totalSources, row.successes, row.failures]
					}))
				)}
				{#if data.repeatedErrors.length}
					{@render report(
						'Repeated errors',
						'The same error from the same source, most often first.',
						['Source', 'Type', 'Message', 'Times'],
						data.repeatedErrors.map((row) => ({
							sourceId: row.sourceId,
							name: row.sourceName,
							cells: [row.errorCategory ?? 'unknown', row.errorMessage ?? 'No message', row.count]
						}))
					)}
				{/if}
			</div>
		</Disclosure>
	</div>
</div>
