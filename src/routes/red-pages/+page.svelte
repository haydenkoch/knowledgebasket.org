<script lang="ts">
	import SeoHead from '$lib/components/SeoHead.svelte';

	import KbHero from '$lib/components/organisms/KbHero.svelte';
	import KbPublicBrowseShell from '$lib/components/organisms/KbPublicBrowseShell.svelte';
	import RedPagesSidebar from '$lib/components/organisms/RedPagesSidebar.svelte';
	import RedPagesListItem from '$lib/components/molecules/RedPagesListItem.svelte';

	import type { RedPagesItem } from '$lib/data/kb';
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
	pathname="/red-pages"
	title="Red Pages | Knowledge Basket"
	description="Browse Native-owned businesses, artists, and service providers in the Red Pages directory."
	robotsMode={data.seoIndexable === false ? 'noindex-follow' : 'index'}
	ogImage={buildOgImagePath({
		title: 'Red Pages',
		eyebrow: 'Knowledge Basket',
		theme: 'redpages',
		meta: 'Native-owned businesses, artists, and service providers'
	})}
	ogImageAlt="Knowledge Basket Red Pages social preview"
	breadcrumbItems={[
		{ name: 'Knowledge Basket', pathname: '/' },
		{ name: 'Red Pages', pathname: '/red-pages' }
	]}
/>

{#snippet sidebarContent(mobileMode: boolean)}
	<RedPagesSidebar
		bind:searchQuery={filters.query}
		activeFilterCount={filters.activeCount}
		{mobileMode}
		serviceTypeBuckets={facetOptions('serviceType')}
		regionBuckets={facetOptions('region')}
		activeServiceType={activeValues('serviceType')}
		activeRegion={activeValues('region')}
		onToggle={toggleFacet}
		onClear={clearFilters}
	/>
{/snippet}

<div>
	<KbHero
		coil="redpages"
		title="Red Pages"
		description="Native-owned vendors, artists, and service providers you can hire, collaborate with, and support."
	/>

	<KbPublicBrowseShell coil="redpages" {filters} sidebar={sidebarContent}>
		<div class="flex flex-col gap-3">
			{#each search.results as result, i (result.id)}
				{@const vendor = result.fields as RedPagesItem}
				<RedPagesListItem {vendor} index={i} />
			{/each}
		</div>
	</KbPublicBrowseShell>
</div>
