<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { sourceKind } from '$lib/components/organisms/admin/kinds';
	import AddDialog from '$lib/components/organisms/admin/AddDialog.svelte';
	import AdminRow from '$lib/components/organisms/admin/AdminRow.svelte';
	import CheckField from '$lib/components/organisms/admin/CheckField.svelte';
	import FilterChoice from '$lib/components/organisms/admin/FilterChoice.svelte';
	import ListToolbar from '$lib/components/organisms/admin/ListToolbar.svelte';
	import OptionField from '$lib/components/organisms/admin/OptionField.svelte';
	import Pager from '$lib/components/organisms/admin/Pager.svelte';
	import TextField from '$lib/components/organisms/admin/TextField.svelte';
	import StatusBadge from '$lib/components/organisms/admin/StatusBadge.svelte';
	import { toOptions } from '$lib/components/organisms/admin/editor-support';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Empty from '$lib/components/ui/empty/index.js';
	import {
		coilLabel,
		friendly,
		healthLabel,
		ingestionChoices,
		sourceStatusLabel,
		timeAgo
	} from '$lib/admin/labels';
	import { coils } from '$lib/admin/source-state';

	const coilOptions = coils.map((coil) => ({ value: coil, label: coilLabel[coil] }));

	let { data } = $props();
	let filtersOpen = $state(false);

	function withParam(key: string, value: string) {
		const params = new URLSearchParams(page.url.search);
		params.delete('page');
		if (value) params.set(key, value);
		else params.delete(key);
		return page.url.pathname + (params.size ? '?' + params : '');
	}
	function apply(key: string, value: string) {
		filtersOpen = false;
		goto(resolve(withParam(key, value) as '/admin/sources'));
	}

	const on = (value: string) => value && value !== 'all';
	const chips = $derived(
		[
			{
				key: 'state',
				text: data.states.find(({ key }) => key === data.filters.state)?.label ?? 'Status',
				label: 'Remove status filter'
			},
			{
				key: 'coil',
				text: friendly(coilLabel, data.filters.coil),
				label: 'Remove content filter'
			},
			{
				key: 'reviewRequired',
				text: 'Staff review every item',
				label: 'Remove review filter'
			},
			{ key: 'quarantined', text: 'On hold', label: 'Remove hold filter' },
			{
				key: 'status',
				text: friendly(sourceStatusLabel, data.filters.status),
				label: 'Remove setup filter'
			},
			{
				key: 'healthStatus',
				text: friendly(healthLabel, data.filters.healthStatus),
				label: 'Remove health filter'
			},
			{
				key: 'enabled',
				text: data.filters.enabled === 'true' ? 'Turned on' : 'Turned off',
				label: 'Remove on or off filter'
			}
		]
			.filter(({ key }) => on(String(data.filters[key as 'state'] || '')))
			.map(({ key, ...chip }) => ({ ...chip, href: withParam(key, '') }))
	);
	/** How the source being added is checked. */
	let method = $state('manual_only');
	const keep = $derived(
		Object.fromEntries(
			Object.entries(data.filters)
				.filter(([, value]) => value)
				.map(([key, value]) => [key, String(value)])
		)
	);
</script>

{#snippet add()}
	<AddDialog
		noun="source"
		description="Start with the page or calendar that lists the items."
		action="?/createSource"
		done={method.startsWith('manual')
			? undefined
			: 'Source added. Turn on automatic checks when it is ready.'}
	>
		<TextField name="name" label="Name" required hint="For example, NCAI events calendar" />
		<TextField name="sourceUrl" label="Website" type="url" required />
		<fieldset data-label="This source brings in">
			<legend class="mb-1 text-sm font-medium">Brings in</legend>
			<div class="flex flex-wrap gap-x-4">
				{#each coils as coil (coil)}
					<CheckField name="coils" value={coil}>{coilLabel[coil]}</CheckField>
				{/each}
			</div>
		</fieldset>
		<OptionField
			name="ingestionMethod"
			label="How it is checked"
			value={method}
			required
			options={toOptions(ingestionChoices)}
			hint="You can change this later."
			onchange={(value) => (method = value)}
		/>
	</AddDialog>
{/snippet}

<div class="space-y-3 pt-0">
	<ListToolbar
		title="Sources"
		count={data.total}
		description="Websites and calendars checked for new listings. Problems come first."
		search={data.search}
		searchLabel="Search sources"
		{keep}
		filtersLabel="Filters"
		bind:filtersOpen
		{chips}
		clearHref={resolve('/admin/sources')}
		tools={[
			{ href: resolve('/admin/sources/health'), label: 'Needs attention' },
			{ href: resolve('/admin/sources/review'), label: 'Import review' }
		]}
	>
		{#snippet filters()}
			<div class="px-2 py-1 text-xs font-medium text-muted-foreground">Status</div>
			{#each [{ key: '', label: 'All', count: data.matching }, ...data.states] as state (state.key)}
				<FilterChoice
					label={state.label}
					count={state.count}
					pressed={data.filters.state === state.key}
					onclick={() => apply('state', state.key)}
				/>
			{/each}
			<div class="mt-2 space-y-2 border-t px-2 pt-2 pb-1">
				<OptionField
					name="coil"
					label="Brings in"
					value={data.filters.coil}
					empty="Anything"
					options={coilOptions}
					onchange={(coil) => apply('coil', coil)}
				/>
				<CheckField
					checked={data.filters.reviewRequired}
					onchange={(event) => apply('reviewRequired', event.currentTarget.checked ? 'true' : '')}
					>Staff review every item</CheckField
				>
			</div>
		{/snippet}
		{#snippet actions()}
			{@render add()}
		{/snippet}
	</ListToolbar>

	{#if data.sources.length}
		<ul class="divide-y divide-border border-y border-border">
			{#each data.sources as source (source.id)}
				<AdminRow
					href={resolve('/admin/sources/[id]', { id: source.id })}
					title={source.name}
					kind={sourceKind(source.coils)}
					details={[
						source.coils.map((coil) => coilLabel[coil]).join(', '),
						source.lastCheckedAt && `Checked ${timeAgo(source.lastCheckedAt).toLowerCase()}`
					]}
				>
					{#snippet aside()}
						{#if source.waiting}<span class="tabular-nums">{source.waiting} to review</span>{/if}
						<span class="sm:w-36"
							><StatusBadge label={source.state.label} tone={source.state.tone} /></span
						>
					{/snippet}
				</AdminRow>
			{/each}
		</ul>
		<Pager total={data.total} current={data.page} pageSize={data.pageSize} />
	{:else if chips.length || data.search}
		<p class="py-10 text-center text-sm text-[var(--mid)]" role="status">
			No sources found.
			<a class="font-medium text-link" href={resolve('/admin/sources')}>Show all sources</a>
		</p>
	{:else}
		<Empty.Root>
			<Empty.Header>
				<h2 class="mb-1 text-lg font-semibold">No sources yet</h2>
				<Empty.Description
					>Add a website or calendar. New listings it finds will wait in import review.</Empty.Description
				>
			</Empty.Header>
			<Empty.Content>
				{@render add()}
			</Empty.Content>
		</Empty.Root>
	{/if}
</div>
