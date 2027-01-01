<script lang="ts">
	import { browser } from '$app/environment';
	import { trackContentViewed, trackExternalLinkClicked } from '$lib/insights/events';
	import SeoHead from '$lib/components/SeoHead.svelte';
	import { isAbsoluteHttpUrl, resolveAbsoluteUrl } from '$lib/config/public-assets';
	import type { RedPagesItem } from '$lib/data/kb';
	import { resolveSeoSocialImage } from '$lib/seo/images';
	import { buildOgImagePath, toMetaDescription } from '$lib/seo/metadata';
	import { mainFirst, stripHtml } from '$lib/utils/format';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Tooltip from '$lib/components/ui/tooltip/index.js';
	import CoilDetailActionRail from '$lib/components/organisms/CoilDetailActionRail.svelte';
	import CoilDetailHero from '$lib/components/organisms/CoilDetailHero.svelte';
	import LogoBadge from '$lib/components/molecules/LogoBadge.svelte';
	import LocationMap from '$lib/components/molecules/LocationMap.svelte';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import GlobeIcon from '@lucide/svelte/icons/globe';
	import PhoneIcon from '@lucide/svelte/icons/phone';
	import MailIcon from '@lucide/svelte/icons/mail';

	let { data } = $props();
	let item = $derived(data.item as RedPagesItem | null);
	// Only a web address becomes a link: a stored javascript: or data: value would run when clicked.
	const website = $derived(isAbsoluteHttpUrl(item?.website) ? item?.website : null);
	const origin = $derived((data.seoOrigin ?? data.origin ?? '') as string);
	const hasMap = $derived(item?.lat != null && item?.lng != null);
	const isBookmarked = $derived(Boolean(data.isBookmarked));
	const loginHref = $derived(
		item?.slug
			? `/auth/login?redirect=${encodeURIComponent(`/red-pages/${item.slug}`)}`
			: '/auth/login?redirect=%2Fred-pages'
	);

	function initials(title: string): string {
		return (
			title
				.split(/\s+/)
				.filter(Boolean)
				.slice(0, 2)
				.map((w) => w[0])
				.join('')
				.toUpperCase() || '?'
		);
	}

	const canonicalUrl = $derived(
		item?.slug ? `${origin}/red-pages/${item.slug}` : `${origin}/red-pages`
	);
	const metaDescription = $derived(
		item
			? item.description
				? toMetaDescription(stripHtml(String(item.description)))
				: `${item.title}${item.tribalAffiliation ? `, ${item.tribalAffiliation}` : ''}${item.serviceType ? `. ${item.serviceType}` : ''}.`
			: ''
	);
	const coverImageUrl = $derived(
		resolveAbsoluteUrl(item?.imageUrl, {
			origin
		})
	);
	const socialImage = $derived(
		item
			? resolveSeoSocialImage({
					imageUrl: item.imageUrl ?? item.imageUrls?.[0] ?? item.logoUrl ?? null,
					origin,
					seed: item.slug ?? item.title,
					fallbackOgImage: buildOgImagePath({
						title: item.title,
						eyebrow: 'Knowledge Basket · Red Pages',
						theme: 'redpages',
						meta:
							item.tribalAffiliation ?? item.serviceType ?? 'Native-owned businesses and services'
					})
				})
			: buildOgImagePath({
					title: 'Red Pages',
					eyebrow: 'Knowledge Basket · Red Pages',
					theme: 'redpages',
					meta: 'Native-owned businesses and services'
				})
	);
	const breadcrumbItems = $derived(
		item
			? [
					{ name: 'Knowledge Basket', pathname: '/' },
					{ name: 'Red Pages', pathname: '/red-pages' },
					{ name: item.title, pathname: item.slug ? `/red-pages/${item.slug}` : '/red-pages' }
				]
			: [
					{ name: 'Knowledge Basket', pathname: '/' },
					{ name: 'Red Pages', pathname: '/red-pages' }
				]
	);

	const addressLine = $derived(
		item ? [item.address, item.city, item.state, item.zip].filter(Boolean).join(', ') : ''
	);
	const mapsUrl = $derived(
		addressLine
			? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressLine)}`
			: item?.lat != null && item?.lng != null
				? `https://www.google.com/maps?q=${item.lat},${item.lng}`
				: ''
	);

	const serviceTypesDisplay = $derived(mainFirst(item?.serviceType, item?.serviceTypes));

	const galleryImages = $derived(
		item
			? item.imageUrl
				? [item.imageUrl, ...(item.imageUrls ?? [])]
				: (item.imageUrls ?? [])
			: []
	);
	let selectedGalleryIndex = $state(0);

	const jsonLd = $derived.by(() => {
		if (!item) return null;
		const ld: Record<string, unknown> = {
			'@context': 'https://schema.org',
			'@type': 'LocalBusiness',
			name: item.title,
			description: metaDescription,
			url: website ?? canonicalUrl
		};
		if (coverImageUrl) ld.image = coverImageUrl;
		if (item.phone) ld.telephone = item.phone;
		if (item.email) ld.email = item.email;
		if (addressLine) {
			ld.address = {
				'@type': 'PostalAddress',
				streetAddress: item.address,
				addressLocality: item.city,
				addressRegion: item.state,
				postalCode: item.zip
			};
		}
		return ld;
	});
	let lastTrackedSlug = $state('');

	$effect(() => {
		const slug = item?.slug?.trim();
		if (!browser || !slug || lastTrackedSlug === slug) return;
		lastTrackedSlug = slug;
		trackContentViewed({
			contentType: 'redpage',
			slug,
			signedIn: Boolean(data.user)
		});
	});
</script>

<SeoHead
	{origin}
	pathname={item?.slug ? `/red-pages/${item.slug}` : '/red-pages'}
	title={item
		? `${item.title} | Red Pages | Knowledge Basket`
		: 'Listing not found | Knowledge Basket'}
	description={item ? metaDescription : 'This listing is no longer available.'}
	robotsMode={!item ? 'noindex-nofollow' : item.unlisted ? 'noindex-follow' : 'index'}
	ogImage={socialImage}
	ogImageAlt={`${item?.title ?? 'Red Pages'} social preview`}
	jsonLd={jsonLd ? [jsonLd] : []}
	{breadcrumbItems}
/>

{#if !item}
	<div class="mx-auto max-w-3xl px-4 py-12 sm:px-6">
		<p class="text-[var(--muted-foreground)]">This listing is no longer available.</p>
		<Button variant="outline" href="/red-pages" class="mt-4"
			><ArrowLeft class="size-4" /> Back to Red Pages</Button
		>
	</div>
{:else}
	<CoilDetailHero
		title={item.title}
		subtitle={item.tribalAffiliation ?? undefined}
		bannerImages={galleryImages}
		selectedBannerIndex={selectedGalleryIndex}
		onSelectBanner={(i) => (selectedGalleryIndex = i)}
		galleryLabel="Listing gallery"
		placeholderKey={item.slug}
	>
		{#snippet badges()}
			{#if item.verified}
				<span class="kb-coil-tag kb-coil-tag--accent">Verified</span>
			{/if}
			{#each serviceTypesDisplay as st (st)}
				<span class="kb-coil-tag">{st}</span>
			{/each}
		{/snippet}
		{#snippet logo()}
			<LogoBadge
				src={item.logoUrl}
				alt="{item.title} logo"
				fallbackText={initials(item.title)}
				size="hero"
			/>
		{/snippet}
	</CoilDetailHero>

	<div class="kb-detail-wrap">
		<CoilDetailActionRail
			isAuthed={!!data.user}
			{isBookmarked}
			{loginHref}
			contentType="redpage"
			contentSlug={item.slug}
			saveLabel="listing"
			accent="var(--red)"
		>
			{#snippet actions()}
				{#if item.phone}
					<Tooltip.Root>
						<Tooltip.Trigger>
							{#snippet child({ props })}
								<Button
									{...props}
									href="tel:{item.phone}"
									variant="outline"
									size="icon-sm"
									aria-label="Call {item.phone}"
									onclick={() =>
										trackExternalLinkClicked({
											contentType: 'redpage',
											slug: item.slug,
											action: 'call',
											href: `tel:${item.phone}`,
											signedIn: Boolean(data.user)
										})}
								>
									<PhoneIcon class="size-4" />
								</Button>
							{/snippet}
						</Tooltip.Trigger>
						<Tooltip.Content>Call</Tooltip.Content>
					</Tooltip.Root>
				{/if}
				{#if item.email}
					<Tooltip.Root>
						<Tooltip.Trigger>
							{#snippet child({ props })}
								<Button
									{...props}
									href="mailto:{item.email}"
									variant="outline"
									size="icon-sm"
									aria-label="Email {item.email}"
									onclick={() =>
										trackExternalLinkClicked({
											contentType: 'redpage',
											slug: item.slug,
											action: 'email',
											href: `mailto:${item.email}`,
											signedIn: Boolean(data.user)
										})}
								>
									<MailIcon class="size-4" />
								</Button>
							{/snippet}
						</Tooltip.Trigger>
						<Tooltip.Content>Email</Tooltip.Content>
					</Tooltip.Root>
				{/if}
			{/snippet}
			{#snippet primary()}
				{#if website}
					<Button
						href={website}
						target="_blank"
						rel="noopener"
						size="sm"
						onclick={() =>
							trackExternalLinkClicked({
								contentType: 'redpage',
								slug: item.slug,
								action: 'visit_site',
								href: website,
								signedIn: Boolean(data.user)
							})}
					>
						<GlobeIcon class="size-[14px]" /> Visit site
					</Button>
				{/if}
			{/snippet}
		</CoilDetailActionRail>

		<div class="kb-detail-grid">
			<!-- Main content -->
			<div class="min-w-0">
				{#if item.description}
					<section class="kb-detail-section">
						<h2 class="kb-detail-heading">About</h2>
						<div class="prose">
							{@html item.description}
						</div>
					</section>
				{/if}
			</div>

			<!-- Sidebar -->
			<aside class="kb-detail-aside">
				<div class="kb-detail-panel">
					<h2>Details</h2>
					<dl>
						{#if item.tribalAffiliation}
							<div>
								<dt>Tribal affiliation</dt>
								<dd>{item.tribalAffiliation}</dd>
							</div>
						{/if}
						{#if serviceTypesDisplay.length}
							<div>
								<dt>Service type</dt>
								<dd>{serviceTypesDisplay.join(', ')}</dd>
							</div>
						{/if}
						{#if item.region}
							<div>
								<dt>Service area</dt>
								<dd>{item.region}</dd>
							</div>
						{/if}
						{#if item.phone}
							<div>
								<dt>Phone</dt>
								<dd><a href="tel:{item.phone}" class="kb-text-link">{item.phone}</a></dd>
							</div>
						{/if}
						{#if item.email}
							<div>
								<dt>Email</dt>
								<dd><a href="mailto:{item.email}" class="kb-text-link">{item.email}</a></dd>
							</div>
						{/if}
						{#if addressLine && !hasMap}
							<div>
								<dt>Address</dt>
								<dd>
									{addressLine}
									<a href={mapsUrl} target="_blank" rel="noopener" class="kb-text-link block"
										>Get directions</a
									>
								</dd>
							</div>
						{/if}
						{#if item.certifications?.length}
							<div>
								<dt>Certifications</dt>
								<dd>{item.certifications.join(', ')}</dd>
							</div>
						{/if}
						{#if item.ownerName}
							<div>
								<dt>Owner</dt>
								<dd>{item.ownerName}</dd>
							</div>
						{/if}
					</dl>
				</div>

				{#if hasMap}
					<LocationMap
						lat={item.lat}
						lng={item.lng}
						label={item.title}
						address={addressLine || undefined}
						searchText={addressLine || item.title}
						token={data.mapboxToken}
						accent="var(--red)"
						height={300}
					/>
				{/if}

				{#if item.socialLinks && Object.keys(item.socialLinks).length > 0}
					<div class="kb-detail-panel">
						<h2>Social media</h2>
						<div class="flex flex-wrap gap-x-4 gap-y-1">
							{#each Object.entries(item.socialLinks) as [platform, url]}
								<a href={url} target="_blank" rel="noopener" class="kb-text-link capitalize"
									>{platform}</a
								>
							{/each}
						</div>
					</div>
				{/if}

				<Button variant="ghost" href="/red-pages" class="self-start"
					><ArrowLeft class="size-4" /> Back to Red Pages</Button
				>
			</aside>
		</div>
	</div>
{/if}
