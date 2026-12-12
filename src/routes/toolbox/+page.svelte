<script lang="ts">
	import { resolve } from '$app/paths';
	import SeoHead from '$lib/components/SeoHead.svelte';

	import {
		FileText,
		BookOpen,
		ClipboardList,
		Pin,
		Paperclip,
		Package,
		ChevronDown,
		Check
	} from '@lucide/svelte';
	import KbHero from '$lib/components/organisms/KbHero.svelte';

	import KbSidebar from '$lib/components/organisms/KbSidebar.svelte';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import * as Command from '$lib/components/ui/command/index.js';

	import { resolveAbsoluteUrl } from '$lib/config/public-assets';
	import type { ToolboxItem } from '$lib/data/kb';
	import { TOOLBOX_SUBSECTIONS } from '$lib/data/formSchema';
	import { buildOgImagePath } from '$lib/seo/metadata';

	import { formatToolboxLabel, getToolboxHostLabel } from '$lib/toolbox/presentation';
	import { stripHtml } from '$lib/utils/format';

	import KbPublicBrowseShell from '$lib/components/organisms/KbPublicBrowseShell.svelte';
	import { useBrowseFilters } from '$lib/hooks/use-browse-filters.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const origin = $derived(data.seoOrigin ?? data.origin);
	const search = $derived(data.search);
	const filters = useBrowseFilters(() => search);
	const { activeValues, facetOptions, toggleFacet, clearFilters } = filters;
	let mediaTypeOpen = $state(false);
	let categoryOpen = $state(false);

	const mediaTypeLabel = $derived(
		activeValues('mediaType').length === 0
			? 'Any type'
			: activeValues('mediaType').length === 1
				? activeValues('mediaType')[0]
				: `${activeValues('mediaType').length} selected`
	);
	const categoryLabel = $derived(
		activeValues('category').length === 0
			? 'Any category'
			: activeValues('category').length === 1
				? activeValues('category')[0]
				: `${activeValues('category').length} selected`
	);

	const mediaTypeIcons: Record<string, typeof FileText> = {
		Toolkit: Package,
		Report: FileText,
		'Policy Document': ClipboardList,
		Guide: BookOpen,
		'Case Study': Pin,
		Other: Paperclip
	};

	function iconFor(item: ToolboxItem) {
		return mediaTypeIcons[item.mediaType ?? ''] ?? Paperclip;
	}
</script>

<SeoHead
	{origin}
	pathname="/toolbox"
	title="Toolbox | Knowledge Basket"
	description="Browse toolkits, policy documents, reports, and practical resources for Indigenous economic futures."
	robotsMode={data.seoIndexable === false ? 'noindex-follow' : 'index'}
	ogImage={buildOgImagePath({
		title: 'Toolbox',
		eyebrow: 'Knowledge Basket',
		theme: 'toolbox',
		meta: 'Toolkits, policy documents, reports, and practical resources'
	})}
	ogImageAlt="Knowledge Basket toolbox social preview"
	breadcrumbItems={[
		{ name: 'Knowledge Basket', pathname: '/' },
		{ name: 'Toolbox', pathname: '/toolbox' }
	]}
/>

{#snippet sidebarContent(mobileMode: boolean)}
	<KbSidebar
		searchPlaceholder="Search toolbox…"
		bind:searchQuery={filters.query}
		hasActiveFilters={filters.activeCount > 0}
		activeFilterCount={filters.activeCount}
		onClear={clearFilters}
		showEyebrow={!mobileMode}
		showSummary={!mobileMode}
	>
		<!-- Media Type -->
		<div class="kb-section">
			<div class="kb-section__title">Media Type</div>
			<Popover.Root bind:open={mediaTypeOpen}>
				<Popover.Trigger class="kb-refine-select">
					<span>{mediaTypeLabel}</span>
					<ChevronDown class="h-4 w-4 shrink-0 opacity-50" />
				</Popover.Trigger>
				<Popover.Content class="kb-filter-popover-content p-0" align="start" sideOffset={4}>
					<Command.Root>
						<Command.Input placeholder="Search types…" />
						<Command.List>
							<Command.Empty>No types.</Command.Empty>
							{#each facetOptions('mediaType') as bucket (bucket.value)}
								{@const sel = activeValues('mediaType').includes(bucket.value)}
								<Command.Item
									value={bucket.value}
									onSelect={() => toggleFacet('mediaType', bucket.value)}
									class="kb-filter-item {sel ? 'kb-filter-item--checked' : ''}"
								>
									<Check class="h-4 w-4 {sel ? 'opacity-100' : 'opacity-0'}" />
									<span class="kb-filter-item__label">{bucket.value}</span>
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

		<!-- Category -->
		<div class="kb-section">
			<div class="kb-section__title">Category</div>
			<Popover.Root bind:open={categoryOpen}>
				<Popover.Trigger class="kb-refine-select">
					<span>{categoryLabel}</span>
					<ChevronDown class="h-4 w-4 shrink-0 opacity-50" />
				</Popover.Trigger>
				<Popover.Content class="kb-filter-popover-content p-0" align="start" sideOffset={4}>
					<Command.Root>
						<Command.Input placeholder="Search categories…" />
						<Command.List>
							<Command.Empty>No categories.</Command.Empty>
							{#each facetOptions('category') as bucket (bucket.value)}
								{@const sel = activeValues('category').includes(bucket.value)}
								<Command.Item
									value={bucket.value}
									onSelect={() => toggleFacet('category', bucket.value)}
									class="kb-filter-item {sel ? 'kb-filter-item--checked' : ''}"
								>
									<Check class="h-4 w-4 {sel ? 'opacity-100' : 'opacity-0'}" />
									<span class="kb-filter-item__label">{bucket.value}</span>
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
{/snippet}

<div>
	<KbHero
		coil="toolbox"
		title="Toolbox"
		description="Toolkits, policy documents, and a digital library for building Indigenous economic futures."
	/>

	<KbPublicBrowseShell coil="toolbox" {filters} sidebar={sidebarContent}>
		{#snippet toolbar()}
			<div class="flex flex-wrap gap-2">
				{#each TOOLBOX_SUBSECTIONS as section (section.id)}
					<button
						type="button"
						class="rounded-full border border-border px-3 py-1.5 text-sm text-muted-foreground transition-colors aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
						aria-pressed={(search.request.filters.subsection?.[0] ?? '') === section.id}
						onclick={() => filters.setSection(section.id)}
					>
						{section.label}
					</button>
				{/each}
			</div>
		{/snippet}

		<div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
			{#each search.results as result (result.id)}
				{@const item = result.fields as ToolboxItem}
				{@const Icon = iconFor(item)}
				{@const cardImage = resolveAbsoluteUrl(item.imageUrl, { origin }) ?? item.imageUrl}
				{@const displayMediaType = formatToolboxLabel(item.mediaType) ?? 'Resource'}
				{@const displayCategory = formatToolboxLabel(item.category)}
				{@const provider = getToolboxHostLabel(item.externalUrl)}
				<a
					href={resolve('/toolbox/[slug]', { slug: item.slug ?? item.id })}
					class="group overflow-hidden rounded-lg border border-[var(--rule)] bg-white text-inherit no-underline shadow-[var(--sh)] transition-[box-shadow,border-color,transform] duration-150 hover:-translate-y-[2px] hover:border-[var(--primary)]/30 hover:shadow-[var(--shh)]"
				>
					<div class="relative overflow-hidden border-b border-[var(--rule)] bg-[var(--muted)]">
						{#if cardImage}
							<div class="aspect-[16/9] overflow-hidden">
								<img
									src={cardImage}
									alt=""
									loading="lazy"
									class="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
								/>
							</div>
							<div
								class="pointer-events-none absolute inset-0 bg-gradient-to-t from-[rgba(8,24,44,0.72)] via-transparent to-transparent"
							></div>
							<div class="absolute right-3 bottom-3 left-3 flex items-end justify-between gap-3">
								<div>
									<p
										class="font-sans text-[11px] font-semibold tracking-[0.1em] text-white/78 uppercase"
									>
										{displayMediaType}
									</p>
									{#if displayCategory}
										<p class="mt-1 text-sm text-white/92">{displayCategory}</p>
									{/if}
								</div>
								<div
									class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/18 text-white backdrop-blur-sm"
								>
									<Icon class="h-5 w-5" />
								</div>
							</div>
						{:else}
							<div class="flex items-center gap-3 p-5">
								<div
									class="flex h-11 w-11 items-center justify-center rounded-full bg-white text-[var(--primary)] shadow-sm"
								>
									<Icon class="h-5 w-5" />
								</div>
								<div>
									<p
										class="font-sans text-xs font-semibold tracking-[0.08em] text-[var(--muted-foreground)] uppercase"
									>
										{displayMediaType}
									</p>
									{#if displayCategory}
										<p class="text-sm text-[var(--muted-foreground)]">{displayCategory}</p>
									{/if}
								</div>
							</div>
						{/if}
					</div>
					<div class="p-5">
						<h3 class="font-serif text-lg font-semibold text-[var(--dark)]">{item.title}</h3>
						{#if item.description || item.body}
							<p class="mt-2 line-clamp-3 text-sm leading-6 text-[var(--mid)]">
								{stripHtml(item.description ?? item.body ?? '')}
							</p>
						{/if}
						<div class="mt-4 flex flex-wrap gap-2 text-xs text-[var(--muted-foreground)]">
							{#if item.sourceName}<span>{item.sourceName}</span>{/if}
							{#if provider && provider !== item.sourceName}<span>{provider}</span>{/if}
							{#if item.author}<span>{item.author}</span>{/if}
						</div>
					</div>
				</a>
			{/each}
		</div>
	</KbPublicBrowseShell>
</div>

<style>
	/* ── Filter sections ────────────────────────────────────────────── */
	.kb-section {
		margin-bottom: 20px;
		padding-bottom: 16px;
		border-bottom: 1px solid color-mix(in srgb, var(--rule, #e5e5e5) 60%, transparent);
	}
	.kb-section:last-child {
		border-bottom: none;
		margin-bottom: 0;
		padding-bottom: 0;
	}
	.kb-section__title {
		font-family: var(--font-sans);
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--muted-foreground);
		margin-bottom: 12px;
	}

	/* ── Combobox trigger ───────────────────────────────────────────── */
	:global(.kb-refine-select) {
		display: flex !important;
		align-items: center !important;
		justify-content: space-between !important;
		gap: 0.5rem;
		width: 100% !important;
		min-width: 0;
		min-height: 2.25rem;
		height: 2.25rem;
		padding-left: 0.75rem;
		padding-right: 0.75rem;
		color: var(--foreground) !important;
		background: var(--card) !important;
		border: 1px solid var(--border) !important;
		border-radius: var(--radius);
		font-family: var(--font-sans);
		font-size: 13px;
		cursor: pointer;
		box-sizing: border-box;
	}
	:global(.kb-refine-select > :first-child) {
		flex: 1 1 auto;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		text-align: left;
	}
	:global(.kb-refine-select > svg:last-child) {
		flex-shrink: 0;
		margin-left: auto;
		max-width: 24px;
	}

	/* ── Popover dropdown ───────────────────────────────────────────── */
	:global(.kb-filter-popover-content) {
		width: var(--bits-popover-anchor-width) !important;
		min-width: var(--bits-popover-anchor-width) !important;
		max-width: var(--bits-popover-anchor-width) !important;
		box-sizing: border-box;
	}
	:global(.kb-filter-popover-content [data-slot='command-list']) {
		scrollbar-width: none;
	}
	:global(.kb-filter-popover-content [data-slot='command-list']::-webkit-scrollbar) {
		display: none;
	}

	/* ── Filter item (inside popover) ───────────────────────────────── */
	:global(.kb-filter-item) {
		display: flex;
		align-items: center;
		gap: 8px;
		width: 100%;
	}
	:global(.kb-filter-item__label) {
		flex: 1 1 auto;
		min-width: 0;
		overflow: visible;
		white-space: normal;
		word-break: break-word;
	}
	:global(.kb-filter-item__badge) {
		flex-shrink: 0;
		margin-left: auto;
		display: inline-flex;
		align-items: center;
		border-radius: 9999px;
		padding: 1px 6px;
		font-size: 10px;
		font-weight: 600;
		background: var(--color-lakebed-950) !important;
		color: #ffffff !important;
		border: none !important;
	}
	:global(.kb-filter-popover-content .kb-filter-item[aria-selected='true']) {
		background: var(--color-lakebed-950);
		color: #ffffff;
	}
	:global(.kb-filter-popover-content .kb-filter-item[aria-selected='true'] .kb-filter-item__badge) {
		background: #ffffff !important;
		color: var(--color-lakebed-950) !important;
	}
</style>
