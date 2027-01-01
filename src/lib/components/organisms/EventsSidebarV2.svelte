<script lang="ts">
	import { resolve } from '$app/paths';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Check from '@lucide/svelte/icons/check';
	import X from '@lucide/svelte/icons/x';
	import type { EventsPageItem } from '$lib/server/listing-cards';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import * as Command from '$lib/components/ui/command/index.js';
	import * as Select from '$lib/components/ui/select/index.js';
	import { Switch } from '$lib/components/ui/switch/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import KbSidebar from '$lib/components/organisms/KbSidebar.svelte';
	import EventsViewSelector from '$lib/components/molecules/EventsViewSelector.svelte';
	import { IsMobile } from '$lib/hooks/is-mobile.svelte';
	import { getEventCostFilterLabel } from '$lib/utils/event-pricing';
	import { siteNow, weekendRange } from '$lib/utils/format';
	import {
		EVENTS_SORT_OPTIONS,
		type EventsSortKey,
		type useEventsFiltersV2
	} from '$lib/hooks/use-events-filters-v2.svelte';

	interface Props {
		filters: ReturnType<typeof useEventsFiltersV2>;
		eventView: 'cards' | 'list' | 'calendar';
		mobileMode?: boolean;
		formatCostLabel: () => string;
		activeFilterCount?: number;
		isExpanded?: boolean;
		mobileSuggestions?: EventsPageItem[];
		onTypeRemove: (label: string) => void;
		onClear: () => void;
	}

	let {
		filters,
		eventView = $bindable('list'),
		mobileMode,
		formatCostLabel,
		activeFilterCount = 0,
		isExpanded = false,
		mobileSuggestions = [],
		onTypeRemove,
		onClear
	}: Props = $props();
	const isMobile = new IsMobile();
	const mobileUi = $derived(mobileMode ?? isMobile.current);

	// ── Slider local state ────────────────────────────────────────────────────
	let localMin = $derived(filters.sliderMinIx);
	let localMax = $derived(filters.sliderMaxIx);

	function onMinInput(e: Event) {
		const v = Math.min(Number((e.target as HTMLInputElement).value), localMax - 1);
		localMin = v;
		filters.handleSliderChange([v, localMax]);
	}
	function onMaxInput(e: Event) {
		const v = Math.max(Number((e.target as HTMLInputElement).value), localMin + 1);
		localMax = v;
		filters.handleSliderChange([localMin, v]);
	}
	function onMinCommit() {
		filters.handleSliderCommit([localMin, localMax]);
	}
	function onMaxCommit() {
		filters.handleSliderCommit([localMin, localMax]);
	}

	// ── Date display ─────────────────────────────────────────────────────────
	function fmtDate(ts: number): string {
		const d = new Date(ts);
		return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`;
	}
	function inputDate(ts: number) {
		const d = new Date(ts);
		return [
			d.getFullYear(),
			String(d.getMonth() + 1).padStart(2, '0'),
			String(d.getDate()).padStart(2, '0')
		].join('-');
	}
	function setDate(input: HTMLInputElement, edge: 'from' | 'to') {
		const from = edge === 'from';
		if (!input.value || !input.validity.valid) {
			input.value = inputDate(from ? filters.rangeStart : filters.rangeEnd);
			return;
		}
		const time = new Date(input.value + (from ? 'T00:00:00' : 'T23:59:59.999')).getTime();
		if (from) filters.rangeStart = time;
		else filters.rangeEnd = time;
	}
	// ── Date presets ─────────────────────────────────────────────────────────
	type PresetId = 'today' | 'weekend' | 'next7' | 'thisMonth' | 'next3mo' | 'all';
	const DATE_PRESETS: { id: PresetId; label: string }[] = [
		{ id: 'today', label: 'Today' },
		{ id: 'weekend', label: 'This weekend' },
		{ id: 'next7', label: 'Next 7 days' },
		{ id: 'thisMonth', label: 'This month' },
		{ id: 'next3mo', label: 'Next 3 months' },
		{ id: 'all', label: 'All' }
	];

	function presetRange(id: PresetId): { start: number; end: number } {
		const now = siteNow();
		const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
		const endOfToday = new Date(
			now.getFullYear(),
			now.getMonth(),
			now.getDate(),
			23,
			59,
			59,
			999
		).getTime();
		switch (id) {
			case 'today':
				return { start: startOfToday, end: endOfToday };
			case 'weekend':
				return weekendRange(now);
			case 'next7':
				return {
					start: startOfToday,
					end: new Date(
						now.getFullYear(),
						now.getMonth(),
						now.getDate() + 7,
						23,
						59,
						59,
						999
					).getTime()
				};
			case 'thisMonth':
				return {
					start: startOfToday,
					end: new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999).getTime()
				};
			case 'next3mo':
				return {
					start: startOfToday,
					end: new Date(now.getFullYear(), now.getMonth() + 3, 0, 23, 59, 59, 999).getTime()
				};
			case 'all':
			default:
				return { start: filters.todayStart, end: filters.defaultRangeEnd };
		}
	}

	const activePreset = $derived.by<PresetId | null>(() => {
		const start = filters.rangeStart;
		const end = filters.rangeEnd;
		for (const p of DATE_PRESETS) {
			const r = presetRange(p.id);
			if (r.start === start && r.end === end) return p.id;
		}
		return null;
	});

	function applyPreset(id: PresetId) {
		const r = presetRange(id);
		filters.rangeStart = r.start;
		filters.rangeEnd = r.end;
	}

	// ── Popover state ─────────────────────────────────────────────────────────
	let costOpen = $state(false);
	let regionOpen = $state(false);
	let audienceOpen = $state(false);
	let typeOpen = $state(false);

	// ── Labels ────────────────────────────────────────────────────────────────
	const costLabel = $derived(
		typeof formatCostLabel === 'function' ? formatCostLabel() : 'Any cost'
	);
	const regionLabel = $derived(
		filters.regionSelect.length === 0
			? 'Any geography'
			: filters.regionSelect.length === 1
				? filters.regionSelect[0]
				: `${filters.regionSelect.length} selected`
	);
	const audienceLabel = $derived(
		filters.audienceSelect.length === 0
			? 'Any audience'
			: filters.audienceSelect.length === 1
				? filters.audienceSelect[0]
				: `${filters.audienceSelect.length} selected`
	);

	// ── Format toggle ─────────────────────────────────────────────────────────
	const FORMAT_OPTIONS: { id: string; label: string }[] = [
		{ id: 'in_person', label: 'In person' },
		{ id: 'online', label: 'Online' },
		{ id: 'hybrid', label: 'Hybrid' }
	];
	function toggleFormat(id: string) {
		if (filters.formatSelect.includes(id))
			filters.formatSelect = filters.formatSelect.filter((x) => x !== id);
		else filters.formatSelect = [...filters.formatSelect, id];
	}

	// ── Helpers ───────────────────────────────────────────────────────────────
	function toggleCost(v: string) {
		if (filters.costFilter.includes(v))
			filters.costFilter = filters.costFilter.filter((x) => x !== v);
		else filters.costFilter = [...filters.costFilter, v];
	}
	function toggleRegion(v: string) {
		if (filters.regionSelect.includes(v))
			filters.regionSelect = filters.regionSelect.filter((x) => x !== v);
		else filters.regionSelect = [...filters.regionSelect, v];
	}
	function toggleAudience(v: string) {
		if (filters.audienceSelect.includes(v))
			filters.audienceSelect = filters.audienceSelect.filter((x) => x !== v);
		else filters.audienceSelect = [...filters.audienceSelect, v];
	}
	function toggleType(tag: string) {
		if (filters.typeSelect.includes(tag))
			filters.typeSelect = filters.typeSelect.filter((x) => x !== tag);
		else filters.typeSelect = [...filters.typeSelect, tag];
	}

	const dateRangeIsCustom = $derived(
		filters.rangeStart !== filters.todayStart || filters.rangeEnd !== filters.defaultRangeEnd
	);

	// ── Active filter chip list (for the bar above sections) ─────────────────
	type ActiveChip = { key: string; label: string; remove: () => void };
	const activeChips = $derived.by<ActiveChip[]>(() => {
		const out: ActiveChip[] = [];
		if (dateRangeIsCustom) {
			const presetLabel = activePreset
				? (DATE_PRESETS.find((p) => p.id === activePreset)?.label ?? 'Custom dates')
				: `${fmtDate(filters.rangeStart)} – ${fmtDate(filters.rangeEnd)}`;
			out.push({
				key: 'date',
				label: presetLabel,
				remove: () => {
					filters.rangeStart = filters.todayStart;
					filters.rangeEnd = filters.defaultRangeEnd;
				}
			});
		}
		for (const f of filters.formatSelect) {
			const opt = FORMAT_OPTIONS.find((o) => o.id === f);
			out.push({
				key: `format:${f}`,
				label: opt?.label ?? f,
				remove: () => toggleFormat(f)
			});
		}
		for (const c of filters.costFilter) {
			out.push({
				key: `cost:${c}`,
				label: getEventCostFilterLabel(c),
				remove: () => toggleCost(c)
			});
		}
		for (const r of filters.regionSelect) {
			out.push({ key: `region:${r}`, label: r, remove: () => toggleRegion(r) });
		}
		for (const a of filters.audienceSelect) {
			out.push({ key: `audience:${a}`, label: a, remove: () => toggleAudience(a) });
		}
		for (const t of filters.typeSelect) {
			out.push({ key: `type:${t}`, label: t, remove: () => onTypeRemove(t) });
		}
		if (filters.featuredOnly) {
			out.push({
				key: 'featured',
				label: 'Featured only',
				remove: () => (filters.featuredOnly = false)
			});
		}
		if (filters.hideSoldOut) {
			out.push({
				key: 'soldout',
				label: 'Hide sold out',
				remove: () => (filters.hideSoldOut = false)
			});
		}
		if (filters.registrationOpen) {
			out.push({
				key: 'regopen',
				label: 'Registration open',
				remove: () => (filters.registrationOpen = false)
			});
		}
		if (filters.closingThisWeek) {
			out.push({
				key: 'closing',
				label: 'Closing this week',
				remove: () => (filters.closingThisWeek = false)
			});
		}
		return out;
	});

	const minPct = $derived(filters.numBuckets > 1 ? (localMin / (filters.numBuckets - 1)) * 100 : 0);
	const maxPct = $derived(
		filters.numBuckets > 1 ? (localMax / (filters.numBuckets - 1)) * 100 : 100
	);

	// ── Sort selector ────────────────────────────────────────────────────────
	const sortLabel = $derived(
		EVENTS_SORT_OPTIONS.find((o) => o.id === filters.sortBy)?.label ?? 'Sort'
	);
</script>

<KbSidebar
	searchPlaceholder="Search events…"
	bind:searchQuery={filters.searchQuery}
	hasActiveFilters={activeFilterCount > 0}
	{activeFilterCount}
	{onClear}
	showEyebrow={!mobileUi}
	showToolbar={!mobileUi}
	showSummary={!mobileUi}
>
	{#snippet searchSuggestions()}
		{#if mobileUi && !isExpanded && mobileSuggestions.length > 0}
			<div class="events-sidebar__suggestions">
				<div class="events-sidebar__suggestions-label">Suggested events</div>
				<ul class="events-sidebar__suggestions-list">
					{#each mobileSuggestions as event (event.slug ?? event.id)}
						<li>
							<a
								href={resolve('/events/[slug]', { slug: event.slug ?? event.id })}
								class="events-sidebar__suggestion-link"
							>
								<span class="events-sidebar__suggestion-title">{event.title}</span>
								{#if event.location}
									<span class="events-sidebar__suggestion-meta">{event.location}</span>
								{/if}
							</a>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	{/snippet}

	{#snippet toolbar()}
		<EventsViewSelector bind:eventView />
	{/snippet}

	<!-- Active filter chips -->
	{#if activeChips.length > 0}
		<div class="kb-section kb-active-chips-section">
			<div class="kb-active-chips-row">
				<div class="kb-active-chips">
					{#each activeChips as chip (chip.key)}
						<span class="kb-form-type-chip">
							{chip.label}
							<button
								type="button"
								class="kb-form-type-chip-remove"
								aria-label="Remove {chip.label}"
								onclick={chip.remove}
							>
								<X class="size-3" />
							</button>
						</span>
					{/each}
				</div>
			</div>
		</div>
	{/if}

	<!-- Date range -->
	<div class="kb-section">
		<div class="kb-section__title">Date range</div>

		<!-- Quick presets -->
		<div class="kb-date-presets" role="group" aria-label="Date range presets">
			{#each DATE_PRESETS as preset (preset.id)}
				<button
					type="button"
					class={['kb-date-preset', { 'kb-date-preset--active': activePreset === preset.id }]}
					aria-pressed={activePreset === preset.id}
					onclick={() => applyPreset(preset.id)}
				>
					<span>{preset.label}</span>
				</button>
			{/each}
		</div>

		<!-- Histogram -->
		<div class="kb-histogram" aria-hidden="true">
			{#each filters.dateBuckets.buckets as bucket, i (bucket.start)}
				{@const pct =
					filters.dateBuckets.maxCount > 0
						? (bucket.count / filters.dateBuckets.maxCount) * 100
						: 0}
				{@const inRange = i >= localMin && i <= localMax}
				<div
					class="kb-histogram__bar {inRange ? 'kb-histogram__bar--active' : ''}"
					style="height: {Math.max(pct, 4)}%"
					title="{bucket.label}: {bucket.count}"
				></div>
			{/each}
		</div>

		<!-- Dual-handle range slider -->
		<div class="kb-range-track">
			<div class="kb-range-fill" style="left: {minPct}%; right: {100 - maxPct}%"></div>
			<input
				type="range"
				class="kb-range-input kb-range-input--min"
				min={0}
				max={filters.numBuckets - 1}
				value={localMin}
				oninput={onMinInput}
				onchange={onMinCommit}
				aria-label="Date range start"
			/>
			<input
				type="range"
				class="kb-range-input kb-range-input--max"
				min={0}
				max={filters.numBuckets - 1}
				value={localMax}
				oninput={onMaxInput}
				onchange={onMaxCommit}
				aria-label="Date range end"
			/>
		</div>

		<!-- FROM / TO -->
		<div class="kb-range-labels">
			<div class="kb-range-labels__col">
				<span class="kb-range-labels__label">From</span>
				<input
					type="date"
					class="kb-range-labels__input"
					value={inputDate(filters.rangeStart)}
					max={inputDate(filters.rangeEnd)}
					onchange={(e) => setDate(e.currentTarget, 'from')}
					aria-label="Date range from"
				/>
			</div>
			<div class="kb-range-labels__col">
				<span class="kb-range-labels__label">To</span>
				<input
					type="date"
					class="kb-range-labels__input"
					value={inputDate(filters.rangeEnd)}
					min={inputDate(filters.rangeStart)}
					onchange={(e) => setDate(e.currentTarget, 'to')}
					aria-label="Date range to"
				/>
			</div>
		</div>
	</div>
	<!-- Format -->
	<div class="kb-section">
		<div class="kb-section__title">Format</div>
		<div class="kb-format-group" role="group" aria-label="Event format">
			{#each FORMAT_OPTIONS as opt (opt.id)}
				{@const sel = filters.formatSelect.includes(opt.id)}
				<Button
					type="button"
					variant={sel ? 'default' : 'outline'}
					size="sm"
					aria-pressed={sel}
					class="kb-format-button"
					onclick={() => toggleFormat(opt.id)}
				>
					{opt.label}
				</Button>
			{/each}
		</div>
	</div>

	<!-- Filter: Cost + Geography + Audience -->
	<div class="kb-section">
		<div class="kb-section__title">More filters</div>
		<div class="kb-section__stack">
			<!-- Cost -->
			<Popover.Root bind:open={costOpen}>
				<Popover.Trigger class="kb-refine-select">
					<span>{costLabel}</span>
					<ChevronDown class="h-4 w-4 shrink-0 opacity-50" />
				</Popover.Trigger>
				<Popover.Content class="kb-filter-popover-content p-0" align="start" sideOffset={4}>
					<Command.Root label="Cost">
						<Command.List>
							<Command.Empty>No options.</Command.Empty>
							{#each filters.costValuesVisible as cost (cost)}
								{@const sel = filters.costFilter.includes(cost)}
								{@const cnt = filters.costCountsInRange[cost] ?? 0}
								<Command.Item
									value={cost}
									onSelect={() => toggleCost(cost)}
									class="kb-filter-item {sel ? 'kb-filter-item--checked' : ''}"
								>
									<Check class="h-4 w-4 text-current {sel ? 'opacity-100' : 'opacity-0'}" />
									<span class="kb-filter-item__label">{getEventCostFilterLabel(cost)}</span>
									{#if cnt > 0}
										<span class="kb-filter-item__badge">{cnt}</span>
									{/if}
								</Command.Item>
							{/each}
						</Command.List>
					</Command.Root>
				</Popover.Content>
			</Popover.Root>

			<!-- Geography -->
			<Popover.Root bind:open={regionOpen}>
				<Popover.Trigger class="kb-refine-select">
					<span>{regionLabel}</span>
					<ChevronDown class="h-4 w-4 shrink-0 opacity-50" />
				</Popover.Trigger>
				<Popover.Content class="kb-filter-popover-content p-0" align="start" sideOffset={4}>
					<Command.Root label="Region">
						<Command.List>
							<Command.Empty>No regions.</Command.Empty>
							{#each filters.regionValuesVisible as region (region)}
								{@const sel = filters.regionSelect.includes(region)}
								{@const cnt = filters.regionCountsInRange[region] ?? 0}
								<Command.Item
									value={region}
									onSelect={() => toggleRegion(region)}
									class="kb-filter-item {sel ? 'kb-filter-item--checked' : ''}"
								>
									<Check class="h-4 w-4 text-current {sel ? 'opacity-100' : 'opacity-0'}" />
									<span class="kb-filter-item__label">{region}</span>
									{#if cnt > 0}
										<span class="kb-filter-item__badge">{cnt}</span>
									{/if}
								</Command.Item>
							{/each}
						</Command.List>
					</Command.Root>
				</Popover.Content>
			</Popover.Root>

			<!-- Audience -->
			{#if filters.audienceValuesVisible.length > 0}
				<Popover.Root bind:open={audienceOpen}>
					<Popover.Trigger class="kb-refine-select">
						<span>{audienceLabel}</span>
						<ChevronDown class="h-4 w-4 shrink-0 opacity-50" />
					</Popover.Trigger>
					<Popover.Content class="kb-filter-popover-content p-0" align="start" sideOffset={4}>
						<Command.Root label="Audience">
							<Command.List>
								<Command.Empty>No audiences.</Command.Empty>
								{#each filters.audienceValuesVisible as audience (audience)}
									{@const sel = filters.audienceSelect.includes(audience)}
									{@const cnt = filters.audienceCountsInRange[audience] ?? 0}
									<Command.Item
										value={audience}
										onSelect={() => toggleAudience(audience)}
										class="kb-filter-item {sel ? 'kb-filter-item--checked' : ''}"
									>
										<Check class="h-4 w-4 text-current {sel ? 'opacity-100' : 'opacity-0'}" />
										<span class="kb-filter-item__label">{audience}</span>
										{#if cnt > 0}
											<span class="kb-filter-item__badge">{cnt}</span>
										{/if}
									</Command.Item>
								{/each}
							</Command.List>
						</Command.Root>
					</Popover.Content>
				</Popover.Root>
			{/if}
		</div>

		<!-- Quick toggles -->
		<div class="kb-toggle-stack">
			<label class="kb-toggle-row">
				<span>Featured only</span>
				<Switch bind:checked={filters.featuredOnly} size="sm" />
			</label>
			<label class="kb-toggle-row">
				<span>Hide sold out</span>
				<Switch bind:checked={filters.hideSoldOut} size="sm" />
			</label>
			<label class="kb-toggle-row">
				<span>Registration open</span>
				<Switch bind:checked={filters.registrationOpen} size="sm" />
			</label>
			<label class="kb-toggle-row">
				<span>Closing this week</span>
				<Switch bind:checked={filters.closingThisWeek} size="sm" />
			</label>
		</div>
	</div>

	<!-- Type: chip selector -->
	<div class="kb-section">
		<div class="kb-section__title">Event type</div>
		<Popover.Root bind:open={typeOpen}>
			<Popover.Trigger class="kb-refine-select" aria-label="Add event types">
				<span>{filters.typeSelect.length ? 'Add another type' : 'Any event type'}</span>
				<ChevronDown class="size-4 shrink-0 opacity-50" aria-hidden="true" />
			</Popover.Trigger>
			<Popover.Content class="kb-filter-popover-content p-0" align="start" sideOffset={4}>
				<Command.Root label="Event type">
					<Command.Input placeholder="Search types…" />
					<Command.List>
						<Command.Empty>No type found.</Command.Empty>
						{#each filters.typeTags as tag (tag)}
							{@const sel = filters.typeSelect.includes(tag)}
							<Command.Item
								value={tag}
								onSelect={() => toggleType(tag)}
								class="kb-filter-item {sel ? 'kb-filter-item--checked' : ''}"
							>
								<Check class="h-4 w-4 text-current {sel ? 'opacity-100' : 'opacity-0'}" />
								<span class="kb-filter-item__label">{tag}</span>
							</Command.Item>
						{/each}
					</Command.List>
				</Command.Root>
			</Popover.Content>
		</Popover.Root>
	</div>

	<!-- Sort -->
	<div class="kb-section">
		<div class="kb-section__title">Sort</div>
		<Select.Root
			type="single"
			value={filters.sortBy}
			onValueChange={(v: string) => (filters.sortBy = v as EventsSortKey)}
		>
			<Select.Trigger class="kb-refine-select w-full">
				{sortLabel}
			</Select.Trigger>
			<Select.Content>
				{#each EVENTS_SORT_OPTIONS as opt (opt.id)}
					<Select.Item value={opt.id} label={opt.label}>{opt.label}</Select.Item>
				{/each}
			</Select.Content>
		</Select.Root>
	</div>
</KbSidebar>

<style>
	.kb-section__stack {
		display: flex;
		flex-direction: column;
		gap: 6px;
		width: 100%;
		min-width: 0;
	}

	/* ── Active filter chips bar ──────────────────────────────────────── */
	.kb-active-chips-section {
		margin-bottom: 16px;
		padding-bottom: 12px;
	}
	.kb-active-chips-row {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	.kb-active-chips {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	/* ── Date preset bar ──────────────────────────────────────────────── */
	.kb-date-presets {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 0;
		margin-bottom: 14px;
		border: 1px solid var(--border);
		border-radius: var(--radius, 6px);
		overflow: hidden;
		background: var(--card);
	}
	.kb-date-preset {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-family: var(--font-sans);
		font-size: 0.875rem;
		min-height: 32px;
		padding: 0 6px;
		border: none;
		border-right: 1px solid var(--border);
		border-bottom: 1px solid var(--border);
		background: transparent;
		color: var(--foreground);
		cursor: pointer;
		white-space: nowrap;
		min-width: 0;
		transition:
			background 0.15s ease,
			color 0.15s ease;
	}
	.kb-date-preset > span {
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.kb-date-preset:nth-child(2n) {
		border-right: none;
	}
	.kb-date-preset:nth-last-child(-n + 2) {
		border-bottom: none;
	}
	.kb-date-preset:hover {
		background: var(--sand);
	}
	.kb-date-preset--active {
		background: var(--color-lakebed-950, #172647);
		color: #fff;
	}
	.kb-date-preset--active:hover {
		background: var(--color-lakebed-950, #172647);
		color: #fff;
	}

	/* ── Format toggle group ──────────────────────────────────────────── */
	.kb-format-group {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	:global(.kb-format-button) {
		min-height: 32px;
		flex: 1 1 0;
		min-width: 0;
	}

	/* ── Toggle row stack ─────────────────────────────────────────────── */
	.kb-toggle-stack {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-top: 10px;
	}
	.kb-toggle-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		min-height: 32px;
		padding: 0 2px;
		font-family: var(--font-sans);
		font-size: 14px;
		color: var(--foreground);
		cursor: pointer;
	}

	/* ── Histogram ────────────────────────────────────────────────────── */
	.kb-histogram {
		display: flex;
		align-items: flex-end;
		gap: 3px;
		height: 48px;
		margin-bottom: 8px;
	}
	.kb-histogram__bar {
		flex: 1;
		min-width: 3px;
		border-radius: 9999px;
		background: var(--color-granite-300, #c7c7c9);
		opacity: 0.7;
		transition:
			background 0.15s ease,
			opacity 0.15s ease;
	}
	.kb-histogram__bar--active {
		background: var(--primary);
		opacity: 1;
	}

	/* ── Dual-handle range slider ────────────────────────────────────── */
	.kb-range-track {
		position: relative;
		height: 4px;
		background: var(--color-granite-200, #d8d8da);
		border-radius: 9999px;
		margin: 8px 0 6px;
	}
	.kb-range-fill {
		position: absolute;
		top: 0;
		bottom: 0;
		background: var(--primary);
		border-radius: 9999px;
		pointer-events: none;
	}
	.kb-range-input {
		position: absolute;
		top: 50%;
		transform: translateY(-50%);
		width: 100%;
		height: 4px;
		background: transparent;
		appearance: none;
		-webkit-appearance: none;
		pointer-events: none;
		outline: none;
		margin: 0;
	}
	.kb-range-input::-webkit-slider-thumb {
		appearance: none;
		-webkit-appearance: none;
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: var(--primary);
		border: 2px solid var(--background);
		box-shadow: 0 1px 4px rgba(0, 0, 0, 0.25);
		pointer-events: all;
		cursor: pointer;
		position: relative;
		z-index: 1;
	}
	.kb-range-input::-moz-range-thumb {
		width: 16px;
		height: 16px;
		border-radius: 50%;
		background: var(--primary);
		border: 2px solid var(--background);
		box-shadow: 0 1px 4px rgba(0, 0, 0, 0.25);
		pointer-events: all;
		cursor: pointer;
	}
	.kb-range-input--max {
		z-index: 2;
	}
	.kb-range-input--min {
		z-index: 3;
	}
	.kb-range-input--min::-webkit-slider-thumb {
		z-index: 3;
	}
	.kb-range-input:focus-visible::-webkit-slider-thumb {
		box-shadow:
			0 0 0 3px var(--ring),
			0 1px 4px rgba(0, 0, 0, 0.25);
	}
	.kb-range-input:focus-visible::-moz-range-thumb {
		box-shadow:
			0 0 0 3px var(--ring),
			0 1px 4px rgba(0, 0, 0, 0.25);
	}

	/* ── Range labels (FROM / TO) ────────────────────────────────────── */
	.kb-range-labels {
		display: flex;
		gap: 8px;
		margin-top: 4px;
	}
	.kb-range-labels__col {
		min-width: 0;
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}
	.kb-range-labels__label {
		font-family: var(--font-sans);
		font-size: 0.875rem;
		color: var(--muted-foreground);
	}
	.kb-range-labels__input {
		min-width: 0;
		min-height: 36px;
		font-family: var(--font-sans);
		font-size: 0.875rem;
		border-radius: var(--radius, 6px);
		border: 1px solid var(--border);
		padding: 4px 6px;
		background: var(--card);
		color: var(--foreground);
		width: 100%;
		box-sizing: border-box;
	}
	.kb-form-type-chip {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		background: var(--color-lakebed-950, #172647);
		color: #fff;
		font-size: 0.875rem;
		padding: 2px 2px 2px 10px;
		border-radius: var(--radius);
		white-space: nowrap;
	}
	.kb-form-type-chip-remove {
		min-width: 24px;
		min-height: 24px;
		justify-content: center;
		display: inline-flex;
		align-items: center;
		background: transparent;
		border: none;
		color: inherit;
		cursor: pointer;
		padding: 0;
		opacity: 0.8;
		line-height: 1;
	}
	.kb-form-type-chip-remove:hover {
		opacity: 1;
	}
	.events-sidebar__suggestions {
		overflow: hidden;
		border: 1px solid color-mix(in srgb, var(--border) 88%, transparent);
		border-radius: 0.5rem;
		background: var(--card);
		box-shadow: 0 8px 20px rgba(15, 23, 42, 0.12);
	}

	.events-sidebar__suggestions-label {
		padding: 0.7rem 0.85rem 0.45rem;
		font-family: var(--font-sans);
		font-size: 0.875rem;
		font-weight: 700;
		color: var(--muted-foreground);
	}

	.events-sidebar__suggestions-list {
		list-style: none;
		margin: 0;
		padding: 0 0 0.35rem;
	}

	.events-sidebar__suggestion-link {
		display: flex;
		flex-direction: column;
		gap: 0.12rem;
		padding: 0.62rem 0.85rem;
		text-decoration: none;
		color: var(--foreground);
	}

	.events-sidebar__suggestion-link:hover {
		background: var(--sand);
		text-decoration: none;
	}

	.events-sidebar__suggestion-title {
		font-family: var(--font-sans);
		font-size: 0.9375rem;
		font-weight: 600;
		line-height: 1.3;
	}

	.events-sidebar__suggestion-meta {
		font-family: var(--font-sans);
		font-size: 0.875rem;
		color: var(--muted-foreground);
		line-height: 1.3;
	}
</style>
