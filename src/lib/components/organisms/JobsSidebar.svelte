<script lang="ts">
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Check from '@lucide/svelte/icons/check';
	import KbSidebar from '$lib/components/organisms/KbSidebar.svelte';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import * as Command from '$lib/components/ui/command/index.js';
	import { formatDisplayValue } from '$lib/utils/display';

	interface FacetBucket {
		value: string;
		label: string;
		count: number;
		active?: boolean;
	}

	interface Props {
		searchQuery: string;
		activeFilterCount: number;
		mobileMode?: boolean;
		typeBuckets: FacetBucket[];
		sectorBuckets: FacetBucket[];
		levelBuckets: FacetBucket[];
		workArrangementBuckets: FacetBucket[];
		indigenousPriorityBuckets: FacetBucket[];
		activeType: string[];
		activeSector: string[];
		activeLevel: string[];
		activeWorkArrangement: string[];
		activeIndigenousPriority: string[];
		onToggle: (key: string, value: string) => void;
		onClear: () => void;
	}

	let {
		searchQuery = $bindable(''),
		activeFilterCount,
		mobileMode = false,
		typeBuckets,
		sectorBuckets,
		levelBuckets,
		workArrangementBuckets,
		indigenousPriorityBuckets,
		activeType,
		activeSector,
		activeLevel,
		activeWorkArrangement,
		activeIndigenousPriority,
		onToggle,
		onClear
	}: Props = $props();

	let typeOpen = $state(false);
	let sectorOpen = $state(false);

	const typeLabel = $derived(
		activeType.length === 0
			? 'Any type'
			: activeType.length === 1
				? formatDisplayValue(activeType[0], { key: 'job_type' })
				: `${activeType.length} selected`
	);
	const sectorLabel = $derived(
		activeSector.length === 0
			? 'Any sector'
			: activeSector.length === 1
				? formatDisplayValue(activeSector[0], { key: 'sector' })
				: `${activeSector.length} selected`
	);
</script>

<KbSidebar
	searchPlaceholder="Search jobs…"
	bind:searchQuery
	hasActiveFilters={activeFilterCount > 0}
	{activeFilterCount}
	{onClear}
	showEyebrow={!mobileMode}
	showSummary={!mobileMode}
>
	<!-- Job Type: Popover dropdown -->
	<div class="kb-section">
		<div class="kb-section__title">Job type</div>
		<Popover.Root bind:open={typeOpen}>
			<Popover.Trigger class="kb-refine-select">
				<span>{typeLabel}</span>
				<ChevronDown class="h-4 w-4 shrink-0 opacity-50" />
			</Popover.Trigger>
			<Popover.Content class="kb-filter-popover-content p-0" align="start" sideOffset={4}>
				<Command.Root label="Search types">
					<Command.Input placeholder="Search types…" />
					<Command.List>
						<Command.Empty>No types.</Command.Empty>
						{#each typeBuckets as bucket (bucket.value)}
							{@const sel = activeType.includes(bucket.value)}
							<Command.Item
								value={bucket.value}
								onSelect={() => onToggle('type', bucket.value)}
								class="kb-filter-item {sel ? 'kb-filter-item--checked' : ''}"
							>
								<Check class="h-4 w-4 {sel ? 'opacity-100' : 'opacity-0'}" />
								<span class="kb-filter-item__label">{bucket.label}</span>
								{#if bucket.count > 0}
									<span class="kb-filter-item__badge">{bucket.count}</span>
								{/if}
							</Command.Item>
						{/each}
					</Command.List>
				</Command.Root>
			</Popover.Content>
		</Popover.Root>
	</div>

	<!-- Sector: Popover dropdown -->
	<div class="kb-section">
		<div class="kb-section__title">Sector</div>
		<Popover.Root bind:open={sectorOpen}>
			<Popover.Trigger class="kb-refine-select">
				<span>{sectorLabel}</span>
				<ChevronDown class="h-4 w-4 shrink-0 opacity-50" />
			</Popover.Trigger>
			<Popover.Content class="kb-filter-popover-content p-0" align="start" sideOffset={4}>
				<Command.Root label="Search sectors">
					<Command.Input placeholder="Search sectors…" />
					<Command.List>
						<Command.Empty>No sectors.</Command.Empty>
						{#each sectorBuckets as bucket (bucket.value)}
							{@const sel = activeSector.includes(bucket.value)}
							<Command.Item
								value={bucket.value}
								onSelect={() => onToggle('sector', bucket.value)}
								class="kb-filter-item {sel ? 'kb-filter-item--checked' : ''}"
							>
								<Check class="h-4 w-4 {sel ? 'opacity-100' : 'opacity-0'}" />
								<span class="kb-filter-item__label">{bucket.label}</span>
								{#if bucket.count > 0}
									<span class="kb-filter-item__badge">{bucket.count}</span>
								{/if}
							</Command.Item>
						{/each}
					</Command.List>
				</Command.Root>
			</Popover.Content>
		</Popover.Root>
	</div>

	<!-- Level: Inline pills -->
	{#if levelBuckets.length > 0}
		<div class="kb-section">
			<div class="kb-section__title">Level</div>
			<div class="kb-pill-group">
				{#each levelBuckets as bucket (bucket.value)}
					{@const sel = activeLevel.includes(bucket.value)}
					<button
						type="button"
						class="kb-pill"
						aria-pressed={sel}
						onclick={() => onToggle('level', bucket.value)}
					>
						<span class="kb-pill__label">{bucket.label}</span>
						{#if bucket.count > 0}
							<span class="kb-pill__count">{bucket.count}</span>
						{/if}
					</button>
				{/each}
			</div>
		</div>
	{/if}

	<!-- Work Arrangement: Inline pills -->
	{#if workArrangementBuckets.length > 0}
		<div class="kb-section">
			<div class="kb-section__title">Work arrangement</div>
			<div class="kb-pill-group">
				{#each workArrangementBuckets as bucket (bucket.value)}
					{@const sel = activeWorkArrangement.includes(bucket.value)}
					<button
						type="button"
						class="kb-pill"
						aria-pressed={sel}
						onclick={() => onToggle('workArrangement', bucket.value)}
					>
						<span class="kb-pill__label">{bucket.label}</span>
						{#if bucket.count > 0}
							<span class="kb-pill__count">{bucket.count}</span>
						{/if}
					</button>
				{/each}
			</div>
		</div>
	{/if}

	{#if indigenousPriorityBuckets.length > 0}
		<div class="kb-section">
			<div class="kb-section__title">Indigenous priority</div>
			<div class="kb-pill-group" role="group" aria-label="Indigenous priority">
				{#each indigenousPriorityBuckets as bucket (bucket.value)}
					<button
						type="button"
						class="kb-pill"
						aria-pressed={activeIndigenousPriority.includes(bucket.value)}
						onclick={() => onToggle('indigenousPriority', bucket.value)}
					>
						<span class="kb-pill__label">Indigenous hires prioritized</span>
						{#if bucket.count > 0}
							<span class="kb-pill__count">{bucket.count}</span>
						{/if}
					</button>
				{/each}
			</div>
		</div>
	{/if}
</KbSidebar>
