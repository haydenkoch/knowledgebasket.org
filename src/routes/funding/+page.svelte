<script lang="ts">
	import SeoHead from '$lib/components/SeoHead.svelte';

	import KbHero from '$lib/components/organisms/KbHero.svelte';
	import KbPublicBrowseShell from '$lib/components/organisms/KbPublicBrowseShell.svelte';
	import FundingSidebar from '$lib/components/organisms/FundingSidebar.svelte';
	import FundingCard from '$lib/components/molecules/FundingCard.svelte';

	import { buildOgImagePath } from '$lib/seo/metadata';

	import { page } from '$app/state';
	import { useBrowseFilters } from '$lib/hooks/use-browse-filters.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const origin = $derived(data.seoOrigin ?? data.origin);
	const search = $derived(data.search);
	const filters = useBrowseFilters(() => search);
	const { activeValues, facetOptions, toggleFacet, clearFilters } = filters;
	const availabilityMode = $derived(
		activeValues('status').length
			? 'custom'
			: page.url.searchParams.get('future') === '0'
				? 'all'
				: 'active'
	);

	function buildAvailabilityHref(mode: 'active' | 'all') {
		const url = new URL(page.url);
		url.searchParams.delete('page');
		url.searchParams.delete('status');
		if (mode === 'all') url.searchParams.set('future', '0');
		else url.searchParams.delete('future');
		return url.searchParams.toString();
	}
</script>

<SeoHead
	{origin}
	pathname="/funding"
	title="Funding | Knowledge Basket"
	description="Browse grants, contracts, fellowships, and funding opportunities for Tribes, Native-led nonprofits, and Indigenous individuals."
	robotsMode={data.seoIndexable === false ? 'noindex-follow' : 'index'}
	ogImage={buildOgImagePath({
		title: 'Funding',
		eyebrow: 'Knowledge Basket',
		theme: 'funding',
		meta: 'Grants, contracts, fellowships, and funding opportunities'
	})}
	ogImageAlt="Knowledge Basket funding social preview"
	breadcrumbItems={[
		{ name: 'Knowledge Basket', pathname: '/' },
		{ name: 'Funding', pathname: '/funding' }
	]}
/>

{#snippet sidebarContent(mobileMode: boolean)}
	<FundingSidebar
		bind:searchQuery={filters.query}
		activeFilterCount={filters.activeCount}
		{mobileMode}
		typeBuckets={facetOptions('type')}
		statusBuckets={facetOptions('status')}
		eligibilityBuckets={facetOptions('eligibilityType')}
		activeType={activeValues('type')}
		activeStatus={activeValues('status')}
		activeEligibility={activeValues('eligibilityType')}
		{availabilityMode}
		onToggle={toggleFacet}
		onClear={clearFilters}
		{buildAvailabilityHref}
	/>
{/snippet}

<div>
	<KbHero
		coil="funding"
		title="Funding"
		description="Grants, contracts, and funding opportunities for Tribes, Native-led nonprofits, and Indigenous individuals."
		actionHref="/funding/submit"
		actionLabel="Submit funding"
	/>

	<KbPublicBrowseShell coil="funding" {filters} sidebar={sidebarContent} defaultSort="date">
		<div class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-5">
			{#each search.results as result, i (result.id)}
				{@const item = result.fields}
				<FundingCard {item} />
			{/each}
		</div>
	</KbPublicBrowseShell>
</div>
