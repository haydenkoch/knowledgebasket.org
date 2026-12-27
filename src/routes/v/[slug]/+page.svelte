<script lang="ts">
	import SeoHead from '$lib/components/SeoHead.svelte';
	import EventCard from '$lib/components/molecules/EventCard.svelte';
	import JobListItem from '$lib/components/molecules/JobListItem.svelte';
	import RedPagesListItem from '$lib/components/molecules/RedPagesListItem.svelte';
	import FundingCard from '$lib/components/molecules/FundingCard.svelte';
	import CoilDetailHero from '$lib/components/organisms/CoilDetailHero.svelte';
	import CoilDetailActionRail from '$lib/components/organisms/CoilDetailActionRail.svelte';
	import ToolboxListItem from '$lib/components/molecules/ToolboxListItem.svelte';
	import LocationMap from '$lib/components/molecules/LocationMap.svelte';
	import { isAbsoluteHttpUrl, resolveAbsoluteUrl } from '$lib/config/public-assets';
	import { Button } from '$lib/components/ui/button/index.js';
	import { resolveSeoSocialImage } from '$lib/seo/images';
	import { buildOgImagePath } from '$lib/seo/metadata';
	import { formatDisplayValue } from '$lib/utils/display.js';
	import GlobeIcon from '@lucide/svelte/icons/globe';
	import NavigationIcon from '@lucide/svelte/icons/navigation';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';

	let { data } = $props();
	const venue = $derived(data.venue);
	// Only a web address becomes a link: a stored javascript: or data: value would run when clicked.
	const website = $derived(isAbsoluteHttpUrl(venue?.website) ? venue?.website : null);
	const organization = $derived(data.organization);
	const collections = $derived(data.collections);
	const origin = $derived((data.seoOrigin ?? '') as string);
	const canonicalUrl = $derived(`${origin}/v/${venue.slug}`);
	const metaDescription = $derived(
		venue.description ?? `Published Knowledge Basket content connected to ${venue.name}.`
	);
	const venueImageUrl = $derived(
		resolveAbsoluteUrl(venue.imageUrl, {
			origin
		})
	);
	const socialImage = $derived(
		resolveSeoSocialImage({
			imageUrl: venue.imageUrl,
			origin,
			seed: venue.slug ?? venue.name,
			fallbackOgImage: buildOgImagePath({
				title: venue.name,
				eyebrow: 'Knowledge Basket · Venue',
				theme: 'venue',
				meta:
					venue.city && venue.state
						? `${venue.city}, ${venue.state}`
						: (venue.venueType ?? 'Venue hub')
			})
		})
	);
	const breadcrumbItems = $derived([
		{ name: 'Knowledge Basket', pathname: '/' },
		{ name: 'Venues', pathname: '/v' },
		{ name: venue.name, pathname: `/v/${venue.slug}` }
	]);

	const addressLine = $derived(
		[venue.address, venue.city, venue.state, venue.zip].filter(Boolean).join(', ')
	);
	const hasMap = $derived(
		(venue.lat != null && venue.lng != null) || Boolean(data.mapboxToken && addressLine)
	);
	const venueTypeLabel = $derived(
		venue.venueType ? formatDisplayValue(venue.venueType, { key: 'venueType' }) : null
	);
	const mapUrl = $derived(
		addressLine
			? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressLine)}`
			: venue.lat != null && venue.lng != null
				? `https://www.google.com/maps?q=${venue.lat},${venue.lng}`
				: ''
	);
	const bannerImages = $derived(venue.imageUrl ? [venue.imageUrl] : []);
	const linkedOrgContentCount = $derived(
		collections.funding.length +
			collections.jobs.length +
			collections.redpages.length +
			collections.toolbox.length
	);
	const venueJsonLd = $derived.by(() => {
		const schema: Record<string, unknown> = {
			'@context': 'https://schema.org',
			'@type': 'Place',
			name: venue.name,
			description: metaDescription,
			url: canonicalUrl
		};
		if (venueImageUrl) schema.image = venueImageUrl;
		if (website) schema.sameAs = [website];
		if (addressLine) {
			schema.address = {
				'@type': 'PostalAddress',
				streetAddress: venue.address,
				addressLocality: venue.city,
				addressRegion: venue.state,
				postalCode: venue.zip
			};
		}
		if (venue.lat != null && venue.lng != null) {
			schema.geo = {
				'@type': 'GeoCoordinates',
				latitude: venue.lat,
				longitude: venue.lng
			};
		}
		return schema;
	});
</script>

<SeoHead
	{origin}
	pathname={`/v/${venue.slug}`}
	title={`${venue.name} | Venue | Knowledge Basket`}
	description={metaDescription}
	ogImage={socialImage}
	ogImageAlt={`${venue.name} venue social preview`}
	jsonLd={[venueJsonLd]}
	{breadcrumbItems}
/>

<CoilDetailHero
	title={venue.name}
	subtitle={organization ? `Managed by ${organization.name}` : undefined}
	{bannerImages}
	placeholderKey={venue.slug}
>
	{#snippet badges()}
		<span class="kb-coil-tag">Venue</span>
		{#if venueTypeLabel}
			<span class="kb-coil-tag">{venueTypeLabel}</span>
		{/if}
	{/snippet}
</CoilDetailHero>

<div class="kb-detail-wrap">
	<CoilDetailActionRail accent="var(--teal)">
		{#snippet meta()}
			{#if addressLine}
				<span>{addressLine}</span>
			{/if}
		{/snippet}
		{#snippet actions()}
			{#if mapUrl}
				<Button
					href={mapUrl}
					target="_blank"
					rel="noopener"
					variant="outline"
					size="icon-sm"
					aria-label="Directions"
				>
					<NavigationIcon class="size-4" />
				</Button>
			{/if}
		{/snippet}
		{#snippet primary()}
			{#if website}
				<Button href={website} target="_blank" rel="noopener" size="sm">
					<GlobeIcon class="size-[14px]" /> Visit site
				</Button>
			{/if}
		{/snippet}
	</CoilDetailActionRail>

	<div class="kb-detail-grid">
		<div class="min-w-0">
			{#if venue.description}
				<section class="kb-detail-section">
					<h2 class="kb-detail-heading">About this venue</h2>
					<p class="prose whitespace-pre-line">
						{venue.description}
					</p>
				</section>
			{/if}

			<section class="kb-detail-section">
				<h2 class="kb-detail-heading">Upcoming events here</h2>
				{#if collections.events.length > 0}
					<ul class="grid list-none gap-4 p-0 md:grid-cols-2">
						{#each collections.events as event, index (event.id)}
							<li><EventCard {event} {index} /></li>
						{/each}
					</ul>
				{:else}
					<p class="text-muted-foreground">No upcoming events are listed at this venue.</p>
				{/if}
			</section>

			{#if organization && linkedOrgContentCount > 0}
				<section class="kb-detail-section">
					<h2 class="kb-detail-heading">More from {organization.name}</h2>

					{#if collections.funding.length > 0}
						<h3 class="kb-detail-subheading">Funding</h3>
						<div class="grid gap-4 md:grid-cols-2">
							{#each collections.funding as item (item.id)}
								<FundingCard {item} />
							{/each}
						</div>
					{/if}

					{#if collections.jobs.length > 0}
						<h3 class="kb-detail-subheading">Jobs</h3>
						<div class="flex flex-col gap-3">
							{#each collections.jobs as job (job.id)}
								<JobListItem {job} />
							{/each}
						</div>
					{/if}

					{#if collections.redpages.length > 0}
						<h3 class="kb-detail-subheading">Red Pages</h3>
						<div class="flex flex-col gap-3">
							{#each collections.redpages as vendor (vendor.id)}
								<RedPagesListItem {vendor} />
							{/each}
						</div>
					{/if}

					{#if collections.toolbox.length > 0}
						<h3 class="kb-detail-subheading">Toolbox</h3>
						<div class="grid gap-3">
							{#each collections.toolbox as resource (resource.id)}
								<ToolboxListItem {resource} />
							{/each}
						</div>
					{/if}
				</section>
			{/if}
		</div>

		<aside class="kb-detail-aside">
			<div class="kb-detail-panel">
				<h2>Details</h2>
				<dl>
					{#if venueTypeLabel}
						<div>
							<dt>Type</dt>
							<dd>{venueTypeLabel}</dd>
						</div>
					{/if}
					{#if addressLine && !hasMap}
						<div>
							<dt>Address</dt>
							<dd>
								{addressLine}
								<a href={mapUrl} target="_blank" rel="noopener" class="kb-text-link block"
									>Get directions</a
								>
							</dd>
						</div>
					{/if}
				</dl>
			</div>

			{#if hasMap}
				<LocationMap
					lat={venue.lat}
					lng={venue.lng}
					label={venue.name}
					address={addressLine || undefined}
					searchText={addressLine || venue.name}
					token={data.mapboxToken}
					accent="var(--teal)"
					height={260}
				/>
			{/if}

			{#if organization}
				<div class="kb-detail-panel">
					<h2>Managed by</h2>
					<p>
						<a href={`/o/${organization.slug}`} class="kb-text-link font-semibold"
							>{organization.name}</a
						>
					</p>
					{#if organization.description}
						<p class="mt-1.5 line-clamp-3 text-sm leading-6 text-muted-foreground">
							{organization.description}
						</p>
					{/if}
				</div>
			{/if}

			<Button variant="ghost" href="/v" class="self-start">
				<ArrowLeft class="size-4" /> Back to venues
			</Button>
		</aside>
	</div>
</div>
