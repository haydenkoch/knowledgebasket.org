<script lang="ts">
	import { browser } from '$app/environment';
	import { trackContentViewed, trackExternalLinkClicked } from '$lib/insights/events';
	import SeoHead from '$lib/components/SeoHead.svelte';
	import { resolveAbsoluteUrl } from '$lib/config/public-assets';
	import type { FundingItem } from '$lib/data/kb';
	import { resolveSeoSocialImage } from '$lib/seo/images';
	import { buildOgImagePath, toMetaDescription } from '$lib/seo/metadata';
	import { formatDisplayValue } from '$lib/utils/display.js';
	import { mainFirst, money, stripHtml } from '$lib/utils/format';
	import { isFundingClosed, normalizeFundingApplicationStatus } from '$lib/utils/funding-status';
	import { deadlineDaysLeft } from '$lib/utils/deadline';
	import { Button } from '$lib/components/ui/button/index.js';
	import CoilDetailActionRail from '$lib/components/organisms/CoilDetailActionRail.svelte';
	import CoilDetailHero from '$lib/components/organisms/CoilDetailHero.svelte';
	import ListingClosedNotice from '$lib/components/molecules/ListingClosedNotice.svelte';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';

	let { data } = $props();
	let item = $derived(data.item as FundingItem | null);
	const galleryImages = $derived(
		item
			? item.imageUrl
				? [item.imageUrl, ...(item.imageUrls ?? [])]
				: (item.imageUrls ?? [])
			: []
	);
	let selectedGalleryIndex = $state(0);
	const origin = $derived((data.seoOrigin ?? data.origin ?? '') as string);
	const isBookmarked = $derived(Boolean(data.isBookmarked));
	const loginHref = $derived(
		item?.slug
			? `/auth/login?redirect=${encodeURIComponent(`/funding/${item.slug}`)}`
			: '/auth/login?redirect=%2Ffunding'
	);

	const canonicalUrl = $derived(
		item?.slug ? `${origin}/funding/${item.slug}` : `${origin}/funding`
	);
	const metaDescription = $derived(
		item
			? item.description
				? toMetaDescription(stripHtml(String(item.description)))
				: `${item.title}${item.funderName ? ` from ${item.funderName}` : ''}${item.amountDescription ? `. ${item.amountDescription}` : ''}.`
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
						eyebrow: 'Knowledge Basket · Funding',
						theme: 'funding',
						meta: item.funderName ?? item.amountDescription ?? 'Funding opportunities'
					})
				})
			: buildOgImagePath({
					title: 'Funding',
					eyebrow: 'Knowledge Basket · Funding',
					theme: 'funding',
					meta: 'Funding opportunities'
				})
	);
	const breadcrumbItems = $derived(
		item
			? [
					{ name: 'Knowledge Basket', pathname: '/' },
					{ name: 'Funding', pathname: '/funding' },
					{ name: item.title, pathname: item.slug ? `/funding/${item.slug}` : '/funding' }
				]
			: [
					{ name: 'Knowledge Basket', pathname: '/' },
					{ name: 'Funding', pathname: '/funding' }
				]
	);

	const fundingTypesDisplay = $derived([
		...new Set(
			mainFirst(item?.fundingType, item?.fundingTypes).map((value) =>
				formatDisplayValue(value, { key: 'fundingType' })
			)
		)
	]);
	const eligibilityDisplay = $derived([
		...new Set(
			mainFirst(item?.eligibilityType, item?.eligibilityTypes).map((value) =>
				formatDisplayValue(value, { key: 'eligibilityType' })
			)
		)
	]);
	const applicationStatusLabel = $derived(
		item?.applicationStatus
			? formatDisplayValue(item.applicationStatus, { key: 'applicationStatus' })
			: null
	);
	const openDateLabel = $derived(
		item?.openDate ? formatDisplayValue(item.openDate, { key: 'openDate' }) : null
	);
	const deadlineLabel = $derived(
		item?.deadline ? formatDisplayValue(item.deadline, { key: 'deadline' }) : null
	);

	const cycleLabel = $derived(() => {
		if (!item?.isRecurring) return null;
		return item.recurringSchedule ? `Recurring, ${item.recurringSchedule}` : 'Recurring';
	});

	// Deadline countdown — parse the raw deadline (not the formatted label). A date-only
	// deadline stays open through that day in Pacific time, as the listing filters do.
	const deadlineCountdown = $derived.by(() => {
		if (!item?.deadline || normalizeFundingApplicationStatus(item.applicationStatus) === 'rolling')
			return null;
		const parsed = new Date(item.deadline);
		if (Number.isNaN(parsed.getTime())) return null;
		const days = deadlineDaysLeft(parsed);
		if (days === null) return null;
		if (days === 0) return { label: 'Closes today', urgent: true };
		if (days === 1) return { label: '1 day left', urgent: true };
		if (days <= 14) return { label: `${days} days left`, urgent: true };
		if (days <= 60) return { label: `${days} days left`, urgent: false };
		return null;
	});
	const amountLabel = $derived(
		item ? item.amountDescription?.trim() || money(item.amountMin, item.amountMax) : null
	);
	const isClosed = $derived(item && isFundingClosed(item));
	// Only live listings belong in search engines; closed listings and previews stay out.
	const isIndexable = $derived(
		!isClosed && Boolean(item) && (item?.status ?? 'published') === 'published' && !item?.unlisted
	);

	const jsonLd = $derived.by(() => {
		if (!item || !isIndexable) return null;
		const ld: Record<string, unknown> = {
			'@context': 'https://schema.org',
			'@type': 'Grant',
			name: item.title,
			description: metaDescription,
			url: canonicalUrl
		};
		if (item.funderName) ld.funder = { '@type': 'Organization', name: item.funderName };
		if (item.amountMin != null || item.amountMax != null) {
			ld.amount = {
				'@type': 'MonetaryAmount',
				minValue: item.amountMin ?? undefined,
				maxValue: item.amountMax ?? undefined,
				currency: 'USD'
			};
		}
		if (item.deadline) ld.endDate = item.deadline;
		if (coverImageUrl) ld.image = coverImageUrl;
		return ld;
	});

	let lastTrackedSlug = $state('');

	$effect(() => {
		const slug = item?.slug?.trim();
		if (!browser || !slug || lastTrackedSlug === slug) return;
		lastTrackedSlug = slug;
		trackContentViewed({
			contentType: 'funding',
			slug,
			signedIn: Boolean(data.user)
		});
	});
</script>

<SeoHead
	{origin}
	pathname={item?.slug ? `/funding/${item.slug}` : '/funding'}
	title={item
		? `${item.title} | Funding | Knowledge Basket`
		: 'Opportunity not found | Knowledge Basket'}
	description={item ? metaDescription : 'This funding opportunity is no longer available.'}
	robotsMode={isIndexable ? 'index' : item ? 'noindex-follow' : 'noindex-nofollow'}
	ogImage={socialImage}
	ogImageAlt={`${item?.title ?? 'Funding'} social preview`}
	jsonLd={jsonLd ? [jsonLd] : []}
	{breadcrumbItems}
/>

{#if !item}
	<div class="mx-auto max-w-3xl px-4 py-12 sm:px-6">
		<p class="text-[var(--muted-foreground)]">This opportunity is no longer available.</p>
		<Button variant="outline" href="/funding" class="mt-4"
			><ArrowLeft class="size-4" /> Back to funding</Button
		>
	</div>
{:else}
	<CoilDetailHero
		title={item.title}
		subtitle={item.funderName ? `Funded by ${item.funderName}` : undefined}
		bannerImages={galleryImages}
		selectedBannerIndex={selectedGalleryIndex}
		onSelectBanner={(i) => (selectedGalleryIndex = i)}
		galleryLabel="Funder gallery"
		imageKind="logo"
		placeholderKey={item.slug}
	>
		{#snippet badges()}
			{#if applicationStatusLabel && !isClosed}
				<span class="kb-coil-tag kb-coil-tag--accent">{applicationStatusLabel}</span>
			{/if}
			{#each fundingTypesDisplay as ft (ft)}
				<span class="kb-coil-tag">{ft}</span>
			{/each}
			{#if deadlineCountdown && !isClosed}
				<span class="kb-coil-tag" class:kb-coil-tag--urgent={deadlineCountdown.urgent}>
					{deadlineCountdown.label}
				</span>
			{/if}
		{/snippet}
	</CoilDetailHero>

	<div class="kb-detail-wrap">
		{#if isClosed}
			<ListingClosedNotice
				noun="funding opportunity"
				closedAt={item.closedAt}
				browseHref="/funding"
				browseLabel="Browse open funding"
			/>
		{/if}
		<CoilDetailActionRail
			isAuthed={!!data.user}
			{isBookmarked}
			{loginHref}
			contentType="funding"
			contentSlug={item.slug}
			saveLabel="opportunity"
			accent="var(--color-flicker-700, #ca4404)"
		>
			{#snippet meta()}
				{#if deadlineLabel && !isClosed}
					<strong>Deadline {deadlineLabel}</strong>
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
								contentType: 'funding',
								slug: item.slug,
								action: 'apply',
								href: item.applyUrl,
								signedIn: Boolean(data.user)
							})}
					>
						Apply <ExternalLinkIcon class="size-[14px]" />
					</Button>
				{/if}
			{/snippet}
		</CoilDetailActionRail>

		<div class="kb-detail-grid">
			<!-- Main content -->
			<div class="min-w-0">
				{#if item.description}
					<section class="kb-detail-section">
						<h2 class="kb-detail-heading">About this opportunity</h2>
						<div class="prose">
							{@html item.description}
						</div>
					</section>
				{/if}

				{#if item.focusAreas?.length}
					<section class="kb-detail-section">
						<h2 class="kb-detail-heading">Focus areas</h2>
						<p class="prose">{item.focusAreas.join(', ')}</p>
					</section>
				{/if}
			</div>

			<!-- Sidebar -->
			<aside class="kb-detail-aside">
				<div class="kb-detail-panel">
					<h2>Details</h2>
					<dl>
						{#if amountLabel}
							<div>
								<dt>Amount</dt>
								<dd>
									{amountLabel}
								</dd>
							</div>
						{/if}
						{#if applicationStatusLabel && !isClosed}
							<div>
								<dt>Status</dt>
								<dd>{applicationStatusLabel}</dd>
							</div>
						{/if}
						{#if item.funderName}
							<div>
								<dt>Funder</dt>
								<dd>{item.funderName}</dd>
							</div>
						{/if}
						{#if openDateLabel}
							<div>
								<dt>Opens</dt>
								<dd>{openDateLabel}</dd>
							</div>
						{/if}
						{#if deadlineLabel}
							<div>
								<dt>Deadline</dt>
								<dd>{deadlineLabel}</dd>
								{#if item.fundingCycleNotes}
									<dd class="kb-detail-note">
										{item.fundingCycleNotes}
									</dd>
								{/if}
							</div>
						{/if}
						{#if cycleLabel()}
							<div>
								<dt>Cycle</dt>
								<dd>{cycleLabel()}</dd>
							</div>
						{/if}
						{#if item.awardDate}
							<div>
								<dt>Awards announced</dt>
								<dd>{formatDisplayValue(item.awardDate, { key: 'awardDate' })}</dd>
							</div>
						{/if}
						{#if item.fundingTerm}
							<div>
								<dt>Length of funding</dt>
								<dd>{item.fundingTerm}</dd>
							</div>
						{/if}
						{#if item.matchRequired || item.matchRequirements}
							<div>
								<dt>Matching funds</dt>
								<dd class="whitespace-pre-line">{item.matchRequirements || 'Required'}</dd>
							</div>
						{/if}
						{#if item.eligibleCosts}
							<div>
								<dt>Eligible costs</dt>
								<dd class="whitespace-pre-line">{item.eligibleCosts}</dd>
							</div>
						{/if}
						{#if fundingTypesDisplay.length}
							<div>
								<dt>Funding type</dt>
								<dd>{fundingTypesDisplay.join(', ')}</dd>
							</div>
						{/if}
						{#if eligibilityDisplay.length}
							<div>
								<dt>Eligibility</dt>
								<dd>{eligibilityDisplay.join(', ')}</dd>
							</div>
						{/if}
						{#if item.region}
							<div>
								<dt>Region</dt>
								<dd>{item.region}</dd>
							</div>
						{/if}
						{#if item.geographicRestrictions}
							<div>
								<dt>Geographic restrictions</dt>
								<dd>{item.geographicRestrictions}</dd>
							</div>
						{/if}
						{#if item.contactEmail}
							<div>
								<dt>Contact</dt>
								<dd>
									<a href="mailto:{item.contactEmail}" class="kb-text-link">{item.contactEmail}</a>
								</dd>
							</div>
						{/if}
					</dl>
				</div>

				<Button variant="ghost" href="/funding" class="self-start"
					><ArrowLeft class="size-4" /> Back to funding</Button
				>
			</aside>
		</div>
	</div>
{/if}
