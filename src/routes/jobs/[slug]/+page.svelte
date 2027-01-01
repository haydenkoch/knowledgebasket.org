<script lang="ts">
	import { enhance } from '$app/forms';
	import { browser } from '$app/environment';
	import {
		trackContentViewed,
		trackExternalLinkClicked,
		trackJobInterestChanged
	} from '$lib/insights/events';
	import SeoHead from '$lib/components/SeoHead.svelte';
	import LogoBadge from '$lib/components/molecules/LogoBadge.svelte';
	import { resolveAbsoluteUrl } from '$lib/config/public-assets';
	import type { JobItem } from '$lib/data/kb';
	import { resolveSeoSocialImage } from '$lib/seo/images';
	import { buildOgImagePath, toMetaDescription } from '$lib/seo/metadata';
	import { buildJobPostingJsonLd } from '$lib/seo/structured-data';
	import { formatDisplayValue } from '$lib/utils/display.js';
	import { jobPay, stripHtml } from '$lib/utils/format';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import { Button } from '$lib/components/ui/button/index.js';
	import CoilDetailActionRail from '$lib/components/organisms/CoilDetailActionRail.svelte';
	import CoilDetailHero from '$lib/components/organisms/CoilDetailHero.svelte';
	import LocationMap from '$lib/components/molecules/LocationMap.svelte';
	import ListingClosedNotice from '$lib/components/molecules/ListingClosedNotice.svelte';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';

	let { data } = $props();
	let item = $derived(data.item as JobItem | null);
	const origin = $derived((data.seoOrigin ?? data.origin ?? '') as string);
	const hasMap = $derived(item?.lat != null && item?.lng != null);
	const isBookmarked = $derived(Boolean(data.isBookmarked));
	const logoUrl = $derived(
		resolveAbsoluteUrl(item?.imageUrl, {
			origin
		})
	);
	const galleryImages = $derived.by(() =>
		item
			? (item.imageUrls ?? []).flatMap((url) => {
					const resolved = resolveAbsoluteUrl(url, { origin }) ?? url;
					return resolved ? [resolved] : [];
				})
			: []
	);
	let selectedGalleryIndex = $state(0);
	const loginHref = $derived(
		item?.slug
			? `/auth/login?redirect=${encodeURIComponent(`/jobs/${item.slug}`)}`
			: '/auth/login?redirect=%2Fjobs'
	);

	const canonicalUrl = $derived(item?.slug ? `${origin}/jobs/${item.slug}` : `${origin}/jobs`);
	const metaDescription = $derived(
		item
			? item.description
				? toMetaDescription(stripHtml(String(item.description)))
				: `${item.title}${item.employerName ? ` at ${item.employerName}` : ''}${item.location ? `. ${item.location}` : ''}.`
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
					imageUrl: item.imageUrl ?? item.imageUrls?.[0] ?? null,
					origin,
					seed: item.slug ?? item.title,
					fallbackOgImage: buildOgImagePath({
						title: item.title,
						eyebrow: 'Knowledge Basket · Jobs',
						theme: 'jobs',
						meta: item.employerName ?? item.location ?? 'Career opportunities'
					})
				})
			: buildOgImagePath({
					title: 'Job Board',
					eyebrow: 'Knowledge Basket · Jobs',
					theme: 'jobs',
					meta: 'Career opportunities'
				})
	);
	const breadcrumbItems = $derived(
		item
			? [
					{ name: 'Knowledge Basket', pathname: '/' },
					{ name: 'Jobs', pathname: '/jobs' },
					{ name: item.title, pathname: item.slug ? `/jobs/${item.slug}` : '/jobs' }
				]
			: [
					{ name: 'Knowledge Basket', pathname: '/' },
					{ name: 'Jobs', pathname: '/jobs' }
				]
	);

	const compensationLabel = $derived(item ? jobPay(item) : null);

	const workArrangementLabel = $derived(
		item?.workArrangement
			? formatDisplayValue(item.workArrangement, { key: 'workArrangement' })
			: null
	);
	const jobTypeLabel = $derived(
		item?.jobType ? formatDisplayValue(item.jobType, { key: 'jobType' }) : null
	);
	const seniorityLabel = $derived(
		item?.seniority ? formatDisplayValue(item.seniority, { key: 'seniority' }) : null
	);
	const sectorLabel = $derived(
		item?.sector ? formatDisplayValue(item.sector, { key: 'sector' }) : null
	);
	const applicationDeadlineLabel = $derived(
		item?.applicationDeadline
			? formatDisplayValue(item.applicationDeadline, { key: 'applicationDeadline' })
			: null
	);
	const fallbackInitials = $derived.by(
		() =>
			(item?.employerName ?? item?.title ?? '?')
				.split(/\s+/)
				.filter(Boolean)
				.slice(0, 2)
				.map((word) => word[0])
				.join('')
				.toUpperCase() || '?'
	);

	const isClosed = $derived(item?.status === 'closed');
	// Only live listings belong in search engines; closed jobs and previews stay out.
	const isIndexable = $derived(
		Boolean(item) && (item?.status ?? 'published') === 'published' && !item?.unlisted
	);

	const jsonLd = $derived.by(() => {
		if (!item || !isIndexable) return null;
		return buildJobPostingJsonLd({
			job: item,
			url: canonicalUrl,
			description: item.description ? stripHtml(String(item.description)) : metaDescription,
			logo: logoUrl,
			image: coverImageUrl
		});
	});
	let lastTrackedSlug = $state('');

	$effect(() => {
		const slug = item?.slug?.trim();
		if (!browser || !slug || lastTrackedSlug === slug) return;
		lastTrackedSlug = slug;
		trackContentViewed({
			contentType: 'job',
			slug,
			signedIn: Boolean(data.user)
		});
	});
</script>

<SeoHead
	{origin}
	pathname={item?.slug ? `/jobs/${item.slug}` : '/jobs'}
	title={item
		? `${item.title}${item.employerName ? ` | ${item.employerName}` : ''} | Jobs | Knowledge Basket`
		: 'Job not found | Knowledge Basket'}
	description={item ? metaDescription : 'This job listing is no longer available.'}
	robotsMode={isIndexable ? 'index' : item ? 'noindex-follow' : 'noindex-nofollow'}
	ogImage={socialImage}
	ogImageAlt={`${item?.title ?? 'Jobs'} social preview`}
	jsonLd={jsonLd ? [jsonLd] : []}
	{breadcrumbItems}
/>

{#if !item}
	<div class="mx-auto max-w-3xl px-4 py-12 sm:px-6">
		<p class="text-[var(--muted-foreground)]">This listing is no longer available.</p>
		<Button variant="outline" href="/jobs" class="mt-4"
			><ArrowLeft class="size-4" /> Back to jobs</Button
		>
	</div>
{:else}
	<CoilDetailHero
		title={item.title}
		subtitle={item.employerName ?? undefined}
		bannerImages={galleryImages}
		selectedBannerIndex={selectedGalleryIndex}
		onSelectBanner={(i) => (selectedGalleryIndex = i)}
		galleryLabel="Job gallery"
		placeholderKey={item.slug}
	>
		{#snippet badges()}
			{#if item.indigenousPriority}
				<span class="kb-coil-tag kb-coil-tag--accent">Indigenous priority</span>
			{/if}
			{#if jobTypeLabel}
				<span class="kb-coil-tag">{jobTypeLabel}</span>
			{/if}
			{#if workArrangementLabel}
				<span class="kb-coil-tag">{workArrangementLabel}</span>
			{/if}
		{/snippet}
		{#snippet logo()}
			<LogoBadge
				src={logoUrl}
				alt={item.employerName ? `${item.employerName} logo` : `${item.title} logo`}
				fallbackText={fallbackInitials}
				size="hero"
			/>
		{/snippet}
		{#snippet extras()}
			{#if item.location}
				<span>{item.location}</span>
			{/if}
		{/snippet}
	</CoilDetailHero>

	<div class="kb-detail-wrap">
		{#if isClosed}
			<ListingClosedNotice
				noun="job"
				closedAt={item.closedAt}
				browseHref="/jobs"
				browseLabel="Browse open jobs"
			/>
		{/if}
		<CoilDetailActionRail
			isAuthed={!!data.user}
			{isBookmarked}
			{loginHref}
			contentType="job"
			contentSlug={item.slug}
			saveLabel="job"
			accent="var(--forest)"
		>
			{#snippet meta()}
				{#if applicationDeadlineLabel && !isClosed}
					<strong>Apply by {applicationDeadlineLabel}</strong>
				{:else if item.openUntilFilled && !isClosed}
					<strong>Open until filled</strong>
				{/if}
			{/snippet}
			{#snippet actions()}
				{#if isClosed}
					<!-- No interest alerts for a closed job. -->
				{:else if data.user}
					<form
						method="POST"
						action="?/toggleInterest"
						use:enhance={() => {
							const nextInterested = !item.userInterested;
							return async ({ result, update }) => {
								if (result.type === 'success') {
									trackJobInterestChanged({
										slug: item.slug,
										interested:
											typeof result.data?.interested === 'boolean'
												? result.data.interested
												: nextInterested,
										signedIn: true
									});
								}
								await update();
							};
						}}
					>
						<Button type="submit" size="sm" variant={item.userInterested ? 'outline' : 'secondary'}>
							{item.userInterested ? 'Interested' : "I'm interested"}
							{#if item.interestCount}
								({item.interestCount})
							{/if}
						</Button>
					</form>
				{:else}
					<Button href={loginHref} size="sm" variant="outline">Sign in to mark interest</Button>
				{/if}
			{/snippet}
			{#snippet primary()}
				{#if item.applyUrl && !isClosed}
					<Button
						href={item.applyUrl}
						target="_blank"
						rel="noopener"
						size="sm"
						onclick={() =>
							trackExternalLinkClicked({
								contentType: 'job',
								slug: item.slug,
								action: 'apply',
								href: item.applyUrl,
								signedIn: Boolean(data.user)
							})}
					>
						Apply now <ExternalLinkIcon class="size-[14px]" />
					</Button>
				{/if}
			{/snippet}
		</CoilDetailActionRail>

		<div class="kb-detail-grid">
			<!-- Main content -->
			<div class="min-w-0">
				{#if item.description}
					<section class="kb-detail-section">
						<h2 class="kb-detail-heading">Position overview</h2>
						<div class="prose">
							{@html item.description}
						</div>
					</section>
				{/if}

				{#if item.qualifications}
					<section class="kb-detail-section">
						<h2 class="kb-detail-heading">Qualifications</h2>
						<div class="prose">
							{@html item.qualifications}
						</div>
					</section>
				{/if}

				{#if item.applicationInstructions}
					<section class="kb-detail-section">
						<h2 class="kb-detail-heading">How to apply</h2>
						<div class="prose">
							{@html item.applicationInstructions}
						</div>
					</section>
				{/if}

				{#if item.benefits}
					<section class="kb-detail-section">
						<h2 class="kb-detail-heading">Benefits</h2>
						<div class="prose">
							{@html item.benefits}
						</div>
					</section>
				{/if}
			</div>

			<!-- Sidebar -->
			<aside class="kb-detail-aside">
				<div class="kb-detail-panel">
					<h2>Details</h2>
					<dl>
						{#if item.interestCount}
							<div>
								<dt>Interest</dt>
								<dd>
									{item.interestCount}
									{item.interestCount === 1 ? 'person is' : 'people are'}
									interested
								</dd>
							</div>
						{/if}
						{#if compensationLabel}
							<div>
								<dt>Compensation</dt>
								<dd>{compensationLabel}</dd>
							</div>
						{/if}
						{#if item.employerName}
							<div>
								<dt>Employer</dt>
								<dd>{item.employerName}</dd>
							</div>
						{/if}
						{#if item.location && !hasMap}
							<div>
								<dt>Location</dt>
								<dd>{item.location}</dd>
							</div>
						{/if}
						{#if jobTypeLabel}
							<div>
								<dt>Job type</dt>
								<dd>{jobTypeLabel}</dd>
							</div>
						{/if}
						{#if workArrangementLabel}
							<div>
								<dt>Work arrangement</dt>
								<dd>{workArrangementLabel}</dd>
							</div>
						{/if}
						{#if seniorityLabel}
							<div>
								<dt>Level</dt>
								<dd>{seniorityLabel}</dd>
							</div>
						{/if}
						{#if sectorLabel}
							<div>
								<dt>Sector</dt>
								<dd>{sectorLabel}</dd>
							</div>
						{/if}
						{#if applicationDeadlineLabel}
							<div>
								<dt>Apply by</dt>
								<dd>{applicationDeadlineLabel}</dd>
							</div>
						{:else if item.openUntilFilled && !isClosed}
							<div>
								<dt>Apply by</dt>
								<dd>Open until filled</dd>
							</div>
						{/if}
						{#if item.tribalPreference}
							<div>
								<dt>Tribal preference</dt>
								<dd>{item.tribalPreference}</dd>
							</div>
						{/if}
					</dl>
				</div>

				{#if hasMap}
					<LocationMap
						lat={item.lat}
						lng={item.lng}
						label={item.employerName ?? 'Job location'}
						address={item.location ?? undefined}
						searchText={item.location ?? item.employerName ?? undefined}
						token={data.mapboxToken}
						accent="var(--forest)"
						height={240}
					/>
				{/if}

				<Button variant="ghost" href="/jobs" class="self-start"
					><ArrowLeft class="size-4" /> Back to jobs</Button
				>
			</aside>
		</div>
	</div>
{/if}
