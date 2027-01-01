<script lang="ts">
	import SeoHead from '$lib/components/SeoHead.svelte';

	import KbHero from '$lib/components/organisms/KbHero.svelte';
	import KbPublicBrowseShell from '$lib/components/organisms/KbPublicBrowseShell.svelte';
	import JobsSidebar from '$lib/components/organisms/JobsSidebar.svelte';
	import JobListItem from '$lib/components/molecules/JobListItem.svelte';

	import { buildOgImagePath } from '$lib/seo/metadata';

	import { useBrowseFilters } from '$lib/hooks/use-browse-filters.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const origin = $derived(data.seoOrigin ?? data.origin);
	const search = $derived(data.search);
	const filters = useBrowseFilters(() => search);
	const { activeValues, facetOptions, toggleFacet, clearFilters } = filters;
</script>

<SeoHead
	{origin}
	pathname="/jobs"
	title="Job Board | Knowledge Basket"
	description="Browse job openings, fellowships, and career opportunities with Tribes and Indigenous-serving organizations."
	robotsMode={data.seoIndexable === false ? 'noindex-follow' : 'index'}
	ogImage={buildOgImagePath({
		title: 'Job Board',
		eyebrow: 'Knowledge Basket',
		theme: 'jobs',
		meta: 'Career opportunities with Tribes and Indigenous-serving organizations'
	})}
	ogImageAlt="Knowledge Basket jobs social preview"
	breadcrumbItems={[
		{ name: 'Knowledge Basket', pathname: '/' },
		{ name: 'Jobs', pathname: '/jobs' }
	]}
/>

{#snippet sidebarContent(mobileMode: boolean)}
	<JobsSidebar
		bind:searchQuery={filters.query}
		activeFilterCount={filters.activeCount}
		{mobileMode}
		typeBuckets={facetOptions('type')}
		sectorBuckets={facetOptions('sector')}
		levelBuckets={facetOptions('level')}
		workArrangementBuckets={facetOptions('workArrangement')}
		indigenousPriorityBuckets={facetOptions('indigenousPriority')}
		activeType={activeValues('type')}
		activeSector={activeValues('sector')}
		activeLevel={activeValues('level')}
		activeWorkArrangement={activeValues('workArrangement')}
		activeIndigenousPriority={activeValues('indigenousPriority')}
		onToggle={toggleFacet}
		onClear={clearFilters}
	/>
{/snippet}

<div>
	<KbHero
		coil="jobs"
		title="Jobs"
		description="Career opportunities with Tribes, agencies, and organizations prioritizing Indigenous hiring."
		actionHref="/jobs/submit"
		actionLabel="Post a job"
	/>

	<KbPublicBrowseShell coil="jobs" {filters} sidebar={sidebarContent} defaultSort="recent">
		<div class="flex flex-col gap-3">
			{#each search.results as result, i (result.id)}
				{@const job = result.fields}
				<JobListItem {job} />
			{/each}
		</div>
	</KbPublicBrowseShell>
</div>
