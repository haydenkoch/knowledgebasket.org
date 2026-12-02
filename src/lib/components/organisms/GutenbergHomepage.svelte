<script lang="ts">
	import type { Snippet } from 'svelte';
	import type {
		HomepageCounts,
		HomepageStatKind,
		WordPressHomepage
	} from '$lib/data/wordpress-homepage';
	import { getPublicAssetBaseUrl } from '$lib/config/public-assets';
	import CollectionView from './collection/CollectionView.svelte';
	import KbHero from './KbHero.svelte';
	import HomepageStats from './hero/HomepageStats.svelte';
	import HomepageSearch from './HomepageSearch.svelte';
	import EventCard from '$lib/components/molecules/EventCard.svelte';
	import EventListItem from '$lib/components/molecules/EventListItem.svelte';
	import FundingCard from '$lib/components/molecules/FundingCard.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import * as Alert from '$lib/components/ui/alert';
	import ArrowRight from '@lucide/svelte/icons/arrow-right';

	let {
		homepage,
		counts,
		preview = false,
		weave
	}: {
		homepage: WordPressHomepage;
		counts: HomepageCounts;
		preview?: boolean;
		weave?: Snippet;
	} = $props();
</script>

{#snippet stats(kinds: HomepageStatKind[])}
	<HomepageStats {counts} {kinds} />
{/snippet}

{#if preview}
	<div class="px-4 py-4 sm:px-6 lg:px-10">
		<Alert.Root>
			<Alert.Title>Homepage preview</Alert.Title>
			<Alert.Description
				>Only signed-in editors can see this saved draft or autosave. Listing sections still show
				public records. Publish in WordPress to update the homepage.</Alert.Description
			>
		</Alert.Root>
	</div>
{/if}

{#each homepage.blocks as block (block.id)}
	{#if block.type === 'hero'}
		{#snippet heroStats()}{@render stats(block.attributes.statKinds)}{/snippet}
		<KbHero
			coil={block.attributes.palette}
			eyebrow={block.attributes.eyebrow}
			title={block.attributes.title}
			description={block.attributes.description}
			bgImage={block.attributes.imageUrl || undefined}
			{weave}
			appearance={block.attributes}
			stats={block.attributes.showStats && block.attributes.statKinds.length
				? heroStats
				: undefined}
		/>
		{#if block.attributes.searchMode === 'attached' && !homepage.blocks.some((item) => item.type === 'search')}
			<HomepageSearch />
		{/if}
	{:else if block.type === 'collection'}
		{#if block.items.length}<CollectionView
				attributes={block.attributes}
				items={block.items}
				assetBaseUrl={getPublicAssetBaseUrl()}
			/>{:else if preview}<div class="px-4 py-6">
				<Alert.Root
					><Alert.Title>{block.attributes.heading}</Alert.Title><Alert.Description
						>No public listings match this collection. Adjust its content settings in WordPress.</Alert.Description
					></Alert.Root
				>
			</div>{/if}
	{:else if block.type === 'search'}
		<HomepageSearch settings={block.attributes} />
	{:else if block.type === 'content'}
		<section class="border-b border-border px-4 py-8 sm:px-6 lg:px-10">
			<div class="prose prose-sm max-w-none">{@html block.html}</div>
		</section>
	{:else if block.type === 'organization'}
		{#if block.organization}
			<section
				class="border-b border-border bg-muted/30 px-4 py-8 sm:px-6 lg:px-10"
				aria-labelledby={block.id}
			>
				<h2 id={block.id} class="font-display mb-3 text-2xl font-bold">
					{block.attributes.heading || 'Organization spotlight'}
				</h2>
				{#if block.attributes.description}<p class="mb-5 text-muted-foreground">
						{block.attributes.description}
					</p>{/if}
				<Card.Root>
					<Card.Header>
						{#if block.organization.logoUrl}<img
								src={block.organization.logoUrl}
								alt=""
								loading="lazy"
								class="mb-3 size-16 object-contain"
							/>{/if}
						<Card.Title><h3>{block.organization.name}</h3></Card.Title>
					</Card.Header>
					<Card.Content><p>{block.organization.description}</p></Card.Content>
					<Card.Footer
						><Button variant="outline" href={'/o/' + encodeURIComponent(block.organization.slug)}
							>Explore organization <ArrowRight data-icon="inline-end" /></Button
						></Card.Footer
					>
				</Card.Root>
			</section>
		{:else if preview}
			<div class="px-4 py-6 sm:px-6 lg:px-10">
				<Alert.Root
					><Alert.Title>{block.attributes.heading || 'Organization spotlight'}</Alert.Title
					><Alert.Description
						>Select a public organization in WordPress. This section is hidden on the published page
						until one is available.</Alert.Description
					></Alert.Root
				>
			</div>
		{/if}
	{:else if block.items?.length || preview}
		<section class="border-b border-border px-4 py-8 sm:px-6 lg:px-10" aria-labelledby={block.id}>
			<div class="mb-5 flex flex-wrap items-center justify-between gap-3">
				<div>
					<h2 id={block.id} class="font-display text-2xl font-bold">
						{block.attributes.heading || (block.type === 'events' ? 'Upcoming events' : 'Funding')}
					</h2>
					{#if block.attributes.description}<p class="mt-2 text-muted-foreground">
							{block.attributes.description}
						</p>{/if}
				</div>
				<Button variant="link" href={'/' + block.type}
					>Browse all {block.type} <ArrowRight data-icon="inline-end" /></Button
				>
			</div>
			{#if !block.items?.length}
				<Alert.Root
					><Alert.Description
						>No public listings match these settings. Adjust the filters or mark listings as
						featured. Empty collections are hidden on the published homepage.</Alert.Description
					></Alert.Root
				>
			{:else if block.type === 'events'}
				<div
					class={block.attributes.layout === 'list'
						? 'flex flex-col gap-3'
						: 'grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4'}
				>
					{#each block.items as event, index (event.id)}
						{#if block.attributes.layout === 'list'}<EventListItem
								{event}
								{index}
							/>{:else}<EventCard {event} {index} />{/if}
					{/each}
				</div>
			{:else}
				<div
					class={block.attributes.layout === 'list'
						? 'flex flex-col gap-3'
						: 'grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4'}
				>
					{#each block.items as item, index (item.id)}<FundingCard {item} {index} />{/each}
				</div>
			{/if}
		</section>
	{/if}
{/each}
