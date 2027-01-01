<script lang="ts">
	import { resolve } from '$app/paths';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Check from '@lucide/svelte/icons/check';
	import { goto } from '$app/navigation';
	import KbSidebar from '$lib/components/organisms/KbSidebar.svelte';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import * as Command from '$lib/components/ui/command/index.js';
	import { formatDisplayValue } from '$lib/utils/display';
	import { Tabs, TabsList, TabsTrigger } from '$lib/components/ui/tabs/index.js';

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
		statusBuckets: FacetBucket[];
		eligibilityBuckets: FacetBucket[];
		activeType: string[];
		activeStatus: string[];
		activeEligibility: string[];
		availabilityMode: 'active' | 'all' | 'custom';
		onToggle: (key: string, value: string) => void;
		onClear: () => void;
		buildAvailabilityHref: (mode: 'active' | 'all') => string;
	}

	let {
		searchQuery = $bindable(''),
		activeFilterCount,
		mobileMode = false,
		typeBuckets,
		statusBuckets,
		eligibilityBuckets,
		activeType,
		activeStatus,
		activeEligibility,
		availabilityMode,
		onToggle,
		onClear,
		buildAvailabilityHref
	}: Props = $props();

	let typeOpen = $state(false);

	const typeLabel = $derived(
		activeType.length === 0
			? 'Any type'
			: activeType.length === 1
				? formatDisplayValue(activeType[0], { key: 'funding_type' })
				: `${activeType.length} selected`
	);

	const STATUS_COLORS: Record<string, string> = {
		open: 'var(--green, #22c55e)',
		rolling: 'var(--gold, #eab308)',
		closed: 'var(--muted-foreground, #9ca3af)',
		upcoming: 'var(--primary, #3b82f6)'
	};

	function statusColor(value: string): string {
		return STATUS_COLORS[value.toLowerCase()] ?? 'var(--muted-foreground)';
	}

	function handleAvailabilityChange(value: string) {
		if (value !== 'active' && value !== 'all') return;
		if (value === availabilityMode) return;
		goto(resolve(`/funding?${buildAvailabilityHref(value)}`), {
			keepFocus: true,
			noScroll: true,
			replaceState: true
		});
	}
</script>

<KbSidebar
	searchPlaceholder="Search funding…"
	bind:searchQuery
	hasActiveFilters={activeFilterCount > 0}
	{activeFilterCount}
	{onClear}
	showEyebrow={!mobileMode}
	showSummary={!mobileMode}
>
	{#snippet toolbar()}
		<Tabs value={availabilityMode} onValueChange={handleAvailabilityChange} class="w-full">
			<TabsList class="w-full">
				<TabsTrigger value="active">
					<span class="h-1.5 w-1.5 shrink-0 rounded-full" style="background: var(--green, #22c55e)"
					></span>
					Active now
				</TabsTrigger>
				<TabsTrigger value="all">All</TabsTrigger>
			</TabsList>
		</Tabs>
	{/snippet}

	<!-- Funding Type: Popover dropdown -->
	<div class="kb-section">
		<div class="kb-section__title">Funding type</div>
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

	<!-- Status: inline pills matching the site-wide kb-pill pattern -->
	{#if statusBuckets.length > 0}
		<div class="kb-section">
			<div class="kb-section__title">Status</div>
			<div class="kb-pill-group">
				{#each statusBuckets as bucket (bucket.value)}
					{@const sel = activeStatus.includes(bucket.value)}
					<button
						type="button"
						class="kb-pill"
						aria-pressed={sel}
						onclick={() => onToggle('status', bucket.value)}
					>
						<span class="kb-pill__dot" style="background: {statusColor(bucket.value)}"></span>
						<span class="kb-pill__label">{bucket.label}</span>
						{#if bucket.count > 0}
							<span class="kb-pill__count">{bucket.count}</span>
						{/if}
					</button>
				{/each}
			</div>
		</div>
	{/if}

	{#if eligibilityBuckets.length > 0}
		<div class="kb-section">
			<div class="kb-section__title">Who can apply</div>
			<div class="kb-pill-group" role="group" aria-label="Who can apply">
				{#each eligibilityBuckets as bucket (bucket.value)}
					<button
						type="button"
						class="kb-pill"
						aria-pressed={activeEligibility.includes(bucket.value)}
						onclick={() => onToggle('eligibilityType', bucket.value)}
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
</KbSidebar>

<style>
	.kb-pill__dot {
		width: 7px;
		height: 7px;
		border-radius: 9999px;
		flex-shrink: 0;
	}
</style>
