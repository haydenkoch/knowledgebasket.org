<script lang="ts">
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Check from '@lucide/svelte/icons/check';
	import X from '@lucide/svelte/icons/x';
	import KbSidebar from '$lib/components/organisms/KbSidebar.svelte';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import * as Command from '$lib/components/ui/command/index.js';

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
		serviceTypeBuckets: FacetBucket[];
		regionBuckets: FacetBucket[];
		activeServiceType: string[];
		activeRegion: string[];
		onToggle: (key: string, value: string) => void;
		onClear: () => void;
	}

	let {
		searchQuery = $bindable(''),
		activeFilterCount,
		mobileMode = false,
		serviceTypeBuckets,
		regionBuckets,
		activeServiceType,
		activeRegion,
		onToggle,
		onClear
	}: Props = $props();

	let serviceTypeOpen = $state(false);
	let regionOpen = $state(false);
</script>

<KbSidebar
	searchPlaceholder="Search Red Pages…"
	bind:searchQuery
	hasActiveFilters={activeFilterCount > 0}
	{activeFilterCount}
	{onClear}
	showEyebrow={!mobileMode}
	showSummary={!mobileMode}
>
	<!-- Service Type: searchable Popover dropdown with chip summary -->
	<div class="kb-section">
		<div class="kb-section__title">Service type</div>

		{#if activeServiceType.length > 0}
			<div class="kb-chip-summary">
				{#each activeServiceType as tag (tag)}
					<span class="kb-chip">
						<span class="kb-chip__label">{tag}</span>
						<button
							type="button"
							class="kb-chip__remove"
							aria-label="Remove {tag}"
							onclick={() => onToggle('serviceType', tag)}
						>
							<X class="size-3" />
						</button>
					</span>
				{/each}
			</div>
		{/if}

		<Popover.Root bind:open={serviceTypeOpen}>
			<Popover.Trigger class="kb-refine-select">
				<span>{activeServiceType.length > 0 ? 'Add more…' : 'Any service'}</span>
				<ChevronDown class="h-4 w-4 shrink-0 opacity-50" />
			</Popover.Trigger>
			<Popover.Content class="kb-filter-popover-content p-0" align="start" sideOffset={4}>
				<Command.Root label="Search services">
					<Command.Input placeholder="Search services…" />
					<Command.List>
						<Command.Empty>No services found.</Command.Empty>
						{#each serviceTypeBuckets as bucket (bucket.value)}
							{@const sel = activeServiceType.includes(bucket.value)}
							<Command.Item
								value={bucket.value}
								onSelect={() => onToggle('serviceType', bucket.value)}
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

	<!-- Region: Popover dropdown -->
	<div class="kb-section">
		<div class="kb-section__title">Region</div>

		{#if activeRegion.length > 0}
			<div class="kb-chip-summary">
				{#each activeRegion as tag (tag)}
					<span class="kb-chip">
						<span class="kb-chip__label">{tag}</span>
						<button
							type="button"
							class="kb-chip__remove"
							aria-label="Remove {tag}"
							onclick={() => onToggle('region', tag)}
						>
							<X class="size-3" />
						</button>
					</span>
				{/each}
			</div>
		{/if}

		<Popover.Root bind:open={regionOpen}>
			<Popover.Trigger class="kb-refine-select">
				<span>{activeRegion.length > 0 ? 'Add more…' : 'Any region'}</span>
				<ChevronDown class="h-4 w-4 shrink-0 opacity-50" />
			</Popover.Trigger>
			<Popover.Content class="kb-filter-popover-content p-0" align="start" sideOffset={4}>
				<Command.Root label="Search regions">
					<Command.Input placeholder="Search regions…" />
					<Command.List>
						<Command.Empty>No regions found.</Command.Empty>
						{#each regionBuckets as bucket (bucket.value)}
							{@const sel = activeRegion.includes(bucket.value)}
							<Command.Item
								value={bucket.value}
								onSelect={() => onToggle('region', bucket.value)}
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
</KbSidebar>

<style>
	.kb-chip-summary {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
		margin-bottom: 8px;
	}
	.kb-chip {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		background: var(--color-lakebed-950, #172647);
		color: #fff;
		font-family: var(--font-sans);
		font-size: 13px;
		font-weight: 500;
		padding: 2.5px 4px 2.5px 8px;
		border-radius: 9999px;
		white-space: nowrap;
		max-width: 100%;
	}
	.kb-chip__label {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.kb-chip__remove {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		background: transparent;
		border: none;
		border-radius: 9999px;
		color: inherit;
		cursor: pointer;
		padding: 0;
		opacity: 0.7;
		transition: opacity 0.12s ease;
	}
	.kb-chip__remove:hover {
		opacity: 1;
		background: rgba(255, 255, 255, 0.15);
	}
</style>
