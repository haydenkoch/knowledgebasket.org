<script lang="ts">
	import { resolve } from '$app/paths';
	import SeoHead from '$lib/components/SeoHead.svelte';

	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Check from '@lucide/svelte/icons/check';
	import KbHero from '$lib/components/organisms/KbHero.svelte';

	import KbSidebar from '$lib/components/organisms/KbSidebar.svelte';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import * as Command from '$lib/components/ui/command/index.js';

	import { resolveAbsoluteUrl } from '$lib/config/public-assets';
	import { TOOLBOX_SUBSECTIONS } from '$lib/data/formSchema';
	import { buildOgImagePath } from '$lib/seo/metadata';

	import { formatToolboxLabel, getToolboxHostLabel } from '$lib/toolbox/presentation';
	import { excerptText } from '$lib/utils/format';

	import KbPublicBrowseShell from '$lib/components/organisms/KbPublicBrowseShell.svelte';
	import { useBrowseFilters } from '$lib/hooks/use-browse-filters.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const origin = $derived(data.seoOrigin ?? data.origin);
	const search = $derived(data.search);
	const filters = useBrowseFilters(() => search);
	const { activeValues, facetOptions, toggleFacet, clearFilters } = filters;

	const mediaTypeLabel = $derived(
		activeValues('mediaType').length === 0
			? 'Any type'
			: activeValues('mediaType').length === 1
				? formatToolboxLabel(activeValues('mediaType')[0])
				: `${activeValues('mediaType').length} selected`
	);
	const categoryLabel = $derived(
		activeValues('category').length === 0
			? 'Any category'
			: activeValues('category').length === 1
				? formatToolboxLabel(activeValues('category')[0])
				: `${activeValues('category').length} selected`
	);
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
		<!-- Media type -->
		<div class="kb-section">
			<div class="kb-section__title">Media type</div>
			<Popover.Root>
				<Popover.Trigger class="kb-refine-select">
					<span>{mediaTypeLabel}</span>
					<ChevronDown class="h-4 w-4 shrink-0 opacity-50" />
				</Popover.Trigger>
				<Popover.Content class="kb-filter-popover-content p-0" align="start" sideOffset={4}>
					<Command.Root label="Search types">
						<Command.Input placeholder="Search types…" />
						<Command.List>
							<Command.Empty>No types.</Command.Empty>
							{#each facetOptions('mediaType') as bucket (bucket.value)}
								{@const sel = activeValues('mediaType').includes(bucket.value)}
								<Command.Item
									value={bucket.value}
									keywords={[formatToolboxLabel(bucket.value) ?? bucket.value]}
									onSelect={() => toggleFacet('mediaType', bucket.value)}
									class="kb-filter-item {sel ? 'kb-filter-item--checked' : ''}"
								>
									<Check class="h-4 w-4 {sel ? 'opacity-100' : 'opacity-0'}" />
									<span class="kb-filter-item__label">{formatToolboxLabel(bucket.value)}</span>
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
			<Popover.Root>
				<Popover.Trigger class="kb-refine-select">
					<span>{categoryLabel}</span>
					<ChevronDown class="h-4 w-4 shrink-0 opacity-50" />
				</Popover.Trigger>
				<Popover.Content class="kb-filter-popover-content p-0" align="start" sideOffset={4}>
					<Command.Root label="Search categories">
						<Command.Input placeholder="Search categories…" />
						<Command.List>
							<Command.Empty>No categories.</Command.Empty>
							{#each facetOptions('category') as bucket (bucket.value)}
								{@const sel = activeValues('category').includes(bucket.value)}
								<Command.Item
									value={bucket.value}
									keywords={[formatToolboxLabel(bucket.value) ?? bucket.value]}
									onSelect={() => toggleFacet('category', bucket.value)}
									class="kb-filter-item {sel ? 'kb-filter-item--checked' : ''}"
								>
									<Check class="h-4 w-4 {sel ? 'opacity-100' : 'opacity-0'}" />
									<span class="kb-filter-item__label">{formatToolboxLabel(bucket.value)}</span>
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
		actionHref="/toolbox/submit"
		actionLabel="Submit a resource"
	/>

	<KbPublicBrowseShell coil="toolbox" {filters} sidebar={sidebarContent}>
		{#snippet toolbar()}
			<div class="flex flex-wrap gap-2">
				{#each TOOLBOX_SUBSECTIONS as section (section.id)}
					<button
						type="button"
						class="inline-flex min-h-8 items-center rounded-md border border-border px-3 text-sm text-foreground transition-colors not-aria-pressed:hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--navy)] aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground"
						aria-pressed={(search.request.filters.subsection?.[0] ?? '') === section.id}
						onclick={() => filters.setSection(section.id)}
					>
						{section.label}
					</button>
				{/each}
			</div>
		{/snippet}

		<div class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-5">
			{#each search.results as result (result.id)}
				{@const item = result.fields}
				{@const cardImage = resolveAbsoluteUrl(item.imageUrl, { origin }) ?? item.imageUrl}
				{@const displayMediaType = formatToolboxLabel(item.mediaType) ?? 'Resource'}
				{@const displayCategory = formatToolboxLabel(item.category)}
				{@const source = item.sourceName ?? item.author ?? getToolboxHostLabel(item.externalUrl)}
				<a
					href={resolve('/toolbox/[slug]', { slug: item.slug ?? item.id })}
					class="kb-listing flex flex-col overflow-hidden"
				>
					{#if cardImage}
						<img
							src={cardImage}
							alt=""
							loading="lazy"
							class="aspect-[16/9] w-full border-b border-[var(--rule)] object-cover"
						/>
					{/if}
					<div class="flex flex-1 flex-col p-5">
						<p class="kb-listing__facts mb-2">
							<span class="font-semibold text-[var(--foreground)]">{displayMediaType}</span>
							{#if displayCategory}<span>{displayCategory}</span>{/if}
						</p>
						<h3 class="kb-listing__title">{item.title}</h3>
						{#if item.description || item.body}
							<p class="kb-listing__excerpt mt-2">
								{excerptText(item.description ?? item.body ?? '')}
							</p>
						{/if}
						{#if source}<p class="kb-listing__meta mt-auto pt-4">{source}</p>{/if}
					</div>
				</a>
			{/each}
		</div>
	</KbPublicBrowseShell>
</div>
