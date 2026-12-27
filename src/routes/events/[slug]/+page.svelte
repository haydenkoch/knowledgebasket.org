<script lang="ts">
	import { browser } from '$app/environment';
	import { trackContentViewed, trackExternalLinkClicked } from '$lib/insights/events';
	import SeoHead from '$lib/components/SeoHead.svelte';
	import { resolveAbsoluteUrl } from '$lib/config/public-assets';
	import type { EventItem } from '$lib/data/kb';
	import { resolveSeoSocialImage } from '$lib/seo/images';
	import { isDeadlinePast } from '$lib/utils/deadline';
	import { formatDisplayDate } from '$lib/utils/display';
	import { getEventPricingSummary, getEventRegistrationCtaLabel } from '$lib/utils/event-pricing';
	import { buildOgImagePath, toMetaDescription } from '$lib/seo/metadata';
	import { buildEventJsonLd } from '$lib/seo/structured-data';
	import {
		formatEventDateRange,
		formatEventTime,
		formatEventTimeRange,
		getEventTypeTags,
		eventDateForCalendarUrl,
		eventGoogleCalendarUrl,
		stripHtml
	} from '$lib/utils/format';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import NavigationIcon from '@lucide/svelte/icons/navigation';
	import CalendarPlusIcon from '@lucide/svelte/icons/calendar-plus';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Tooltip from '$lib/components/ui/tooltip/index.js';
	import EventCard from '$lib/components/molecules/EventCard.svelte';
	import CoilDetailHero from '$lib/components/organisms/CoilDetailHero.svelte';
	import CoilDetailActionRail from '$lib/components/organisms/CoilDetailActionRail.svelte';
	import ListingClosedNotice from '$lib/components/molecules/ListingClosedNotice.svelte';
	import LocationMap from '$lib/components/molecules/LocationMap.svelte';

	let { data } = $props();
	let event = $derived(data.event as EventItem);
	const isIcalEvent = $derived(data.isIcalEvent ?? false);
	const isBookmarked = $derived(Boolean(data.isBookmarked));
	const cancelled = $derived(event.status === 'cancelled');
	const host = $derived(event.hostOrg || event.organizationName);
	const galleryImages = $derived(
		event.imageUrl ? [event.imageUrl, ...(event.imageUrls ?? [])] : (event.imageUrls ?? [])
	);
	const pricing = $derived(getEventPricingSummary(event));
	const primaryImage = $derived(galleryImages[0]);
	let selectedGalleryIndex = $state(0);
	const calendarDate = $derived(eventDateForCalendarUrl(event.startDate));
	const googleCalendarUrl = $derived(cancelled ? null : eventGoogleCalendarUrl(event));
	const hasEventUrl = $derived(!!event.eventUrl?.trim());
	const hasRegistrationUrl = $derived(!!event.registrationUrl?.trim());
	const registrationOver = $derived(isDeadlinePast(event.registrationDeadlineInput));
	/** The one thing to do next: join the waitlist, register, or read the event's own page. */
	const primaryCta = $derived.by(() => {
		if (cancelled) return null;
		if (event.soldOut && event.waitlistUrl) {
			return { label: 'Join waitlist', href: event.waitlistUrl, action: 'waitlist' };
		}
		if (hasRegistrationUrl && !registrationOver) {
			return {
				label: getEventRegistrationCtaLabel(event),
				href: event.registrationUrl!,
				action: hasEventUrl ? 'register' : 'primary_cta'
			};
		}
		if (hasEventUrl) return { label: 'Learn more', href: event.eventUrl!, action: 'primary_cta' };
		return null;
	});
	const eventPageUrl = $derived(
		hasEventUrl && primaryCta?.action !== 'primary_cta' ? event.eventUrl! : null
	);
	const hasMap = $derived(
		event.lat != null && event.lng != null
			? true
			: Boolean(data.mapboxToken && (event.address || event.location))
	);
	// A street on its own can match another town, so the town goes with it.
	const mapSearch = $derived.by(() => {
		const { address, location } = event;
		if (!address || !location || address.includes(location))
			return address ?? location ?? event.venueName ?? undefined;
		// Submitted events keep venue, street and town together in the location.
		return location.includes(address)
			? location.slice(location.indexOf(address))
			: `${address}, ${location}`;
	});
	const formatLabel = $derived(
		event.eventFormat === 'online'
			? 'Online event'
			: event.eventFormat === 'hybrid'
				? 'Hybrid'
				: event.eventFormat === 'in_person'
					? 'In person'
					: null
	);
	const joinOnlineUrl = $derived(
		!cancelled &&
			(event.eventFormat === 'online' || event.eventFormat === 'hybrid') &&
			(event.virtualEventUrl ?? event.eventUrl)
			? (event.virtualEventUrl ?? event.eventUrl)!
			: null
	);
	function formatTierPrice(price: number): string {
		return price === 0
			? 'Free'
			: price.toLocaleString('en-US', {
					style: 'currency',
					currency: 'USD',
					maximumFractionDigits: 2
				});
	}
	const doorsOpenTime = $derived(formatEventTime(event.doorsOpenAt));
	const eventStartTime = $derived(formatEventTime(event.startDate));
	const eventTimeSummary = $derived(formatEventTimeRange(event.startDate, event.endDate));
	const eventTimeLabel = $derived(
		eventTimeSummary
			? eventTimeSummary.includes('–')
				? eventTimeSummary
				: `Starts ${eventTimeSummary}`
			: eventStartTime
				? `Starts ${eventStartTime}`
				: null
	);

	function mapUrl(location?: string): string {
		if (!location?.trim()) return '';
		const q = encodeURIComponent(location);
		return `https://www.google.com/maps/search/?api=1&query=${q}`;
	}
	const directionsUrl = $derived(
		event.eventFormat === 'online' || /^(online|virtual)\b/i.test(event.location?.trim() ?? '')
			? ''
			: mapUrl(event.address ?? event.location)
	);

	// The most specific place name we have, for the bar under the hero.
	const shortLocation = $derived.by(() => {
		if (event.venueName?.trim()) return event.venueName.trim();
		if (event.location?.trim()) return event.location.trim();
		if (event.region?.trim()) return event.region.trim();
		return null;
	});

	const calendarMonthUrl = $derived(
		calendarDate ? `/events?view=calendar&mode=month&date=${calendarDate}` : null
	);

	const origin = $derived((data.seoOrigin ?? data.origin ?? '') as string);
	const canonicalUrl = $derived(event.slug ? `${origin}/events/${event.slug}` : origin + '/events');
	const loginHref = $derived(
		`/auth/login?redirect=${encodeURIComponent(event.slug ? `/events/${event.slug}` : '/events')}`
	);
	const metaDescription = $derived(
		event.description
			? toMetaDescription(stripHtml(String(event.description)))
			: `${event.title}. ${event.region ?? ''} ${formatEventDateRange(event.startDate, event.endDate)}.`
	);
	const coverImageUrl = $derived(
		resolveAbsoluteUrl(event.imageUrl, {
			origin
		})
	);
	const socialImage = $derived(
		resolveSeoSocialImage({
			imageUrl: primaryImage,
			origin,
			seed: event.slug ?? event.title,
			fallbackOgImage: buildOgImagePath({
				title: event.title,
				eyebrow: 'Knowledge Basket · Events',
				theme: 'events',
				meta: `${event.region ?? 'Indigenous events'}${host ? ` · ${host}` : ''}`
			})
		})
	);
	const breadcrumbItems = $derived([
		{ name: 'Knowledge Basket', pathname: '/' },
		{ name: 'Events', pathname: '/events' },
		{
			name: event.title,
			pathname: event.slug ? `/events/${event.slug}` : '/events'
		}
	]);

	const jsonLd = $derived(
		buildEventJsonLd({
			event,
			url: canonicalUrl,
			description: metaDescription,
			image: coverImageUrl,
			price: { min: pricing.minPrice, isFree: pricing.isFree }
		})
	);
	let lastTrackedSlug = $state('');

	$effect(() => {
		const slug = event.slug?.trim();
		if (!browser || !slug || lastTrackedSlug === slug) return;
		lastTrackedSlug = slug;
		trackContentViewed({
			contentType: 'event',
			slug,
			signedIn: Boolean(data.user)
		});
	});
</script>

<SeoHead
	{origin}
	pathname={event.slug ? `/events/${event.slug}` : '/events'}
	title={`${event.title} | Events | Knowledge Basket`}
	description={metaDescription}
	robotsMode={event.unlisted ? 'noindex-follow' : 'index'}
	ogImage={socialImage}
	ogImageAlt={`${event.title} event social preview`}
	jsonLd={[jsonLd]}
	{breadcrumbItems}
/>

<CoilDetailHero
	title={event.title}
	subtitle={host ? `Presented by ${host}` : undefined}
	bannerImages={galleryImages}
	selectedBannerIndex={selectedGalleryIndex}
	onSelectBanner={(index) => (selectedGalleryIndex = index)}
	galleryLabel="Event images"
	placeholderKey={event.slug ?? event.title}
>
	{#snippet badges()}
		{#if event.soldOut && !cancelled}<span class="kb-coil-tag kb-coil-tag--urgent">Sold out</span
			>{/if}
		{#if formatLabel}<span class="kb-coil-tag">{formatLabel}</span>{/if}
		{#if event.region}<span class="kb-coil-tag">{event.region}</span>{/if}
		{#if pricing.summaryLabel}
			<span class="kb-coil-tag" class:kb-coil-tag--free={pricing.badgeTone === 'free'}
				>{pricing.summaryLabel}</span
			>
		{/if}
		{#each getEventTypeTags(event) as tag (tag)}
			<span class="kb-coil-tag capitalize">{tag}</span>
		{/each}
	{/snippet}
</CoilDetailHero>

{#if cancelled}
	<div class="kb-event-rail-inner">
		<ListingClosedNotice
			noun="event"
			cancelled
			browseHref="/events"
			browseLabel="See upcoming events"
		/>
	</div>
{/if}

<!-- The bar stays in view while the page scrolls, so the date and main action are always at hand. -->
<div class="kb-event-rail">
	<div class="kb-event-rail-inner">
		<CoilDetailActionRail
			isAuthed={!!data.user}
			{isBookmarked}
			{loginHref}
			contentType="event"
			contentSlug={event.slug}
			saveLabel="event"
			accent="var(--teal)"
		>
			{#snippet meta()}
				<strong>{formatEventDateRange(event.startDate, event.endDate)}</strong>
				{#if shortLocation}<span>{shortLocation}</span>{/if}
			{/snippet}
			{#snippet actions()}
				{#if directionsUrl}
					<Tooltip.Root>
						<Tooltip.Trigger>
							{#snippet child({ props })}
								<Button
									{...props}
									href={directionsUrl}
									target="_blank"
									rel="noopener"
									variant="outline"
									size="icon-sm"
									aria-label="Directions"
									onclick={() =>
										trackExternalLinkClicked({
											contentType: 'event',
											slug: event.slug,
											action: 'directions',
											href: directionsUrl,
											signedIn: Boolean(data.user)
										})}
								>
									<NavigationIcon class="size-4" />
								</Button>
							{/snippet}
						</Tooltip.Trigger>
						<Tooltip.Content>Directions</Tooltip.Content>
					</Tooltip.Root>
				{/if}
				{#if googleCalendarUrl}
					<Tooltip.Root>
						<Tooltip.Trigger>
							{#snippet child({ props })}
								<Button
									{...props}
									href={googleCalendarUrl}
									target="_blank"
									rel="noopener"
									variant="outline"
									size="icon-sm"
									aria-label="Add to calendar"
									onclick={() =>
										trackExternalLinkClicked({
											contentType: 'event',
											slug: event.slug,
											action: 'calendar_google',
											href: googleCalendarUrl,
											signedIn: Boolean(data.user)
										})}
								>
									<CalendarPlusIcon class="size-4" />
								</Button>
							{/snippet}
						</Tooltip.Trigger>
						<Tooltip.Content>Add to calendar</Tooltip.Content>
					</Tooltip.Root>
				{/if}
				{#if eventPageUrl}
					<Button
						href={eventPageUrl}
						target="_blank"
						rel="noopener"
						variant="outline"
						onclick={() =>
							trackExternalLinkClicked({
								contentType: 'event',
								slug: event.slug,
								action: 'event_page',
								href: eventPageUrl,
								signedIn: Boolean(data.user)
							})}
					>
						Event page
					</Button>
				{/if}
			{/snippet}
			{#snippet primary()}
				{#if primaryCta}
					<Button
						href={primaryCta.href}
						target="_blank"
						rel="noopener"
						onclick={() =>
							trackExternalLinkClicked({
								contentType: 'event',
								slug: event.slug,
								action: primaryCta.action,
								href: primaryCta.href,
								signedIn: Boolean(data.user)
							})}
					>
						{primaryCta.label}
					</Button>
				{/if}
			{/snippet}
		</CoilDetailActionRail>
	</div>
</div>

<div class="kb-detail-wrap">
	<div class="kb-detail-grid">
		<div>
			<section class="kb-detail-section">
				<h2 class="kb-detail-heading">About this event</h2>
				{#if event.description}
					<div class="prose">{@html event.description}</div>
				{:else}
					<p class="text-muted-foreground">
						The host has not added a description. Check the event page for details.
					</p>
				{/if}
			</section>
			{#if data.relatedEvents?.length > 0}
				<section class="kb-detail-section">
					<h2 class="kb-detail-heading">
						{#if event.organizationId && event.venueId}
							Related events
						{:else if event.organizationId}
							More from this organizer
						{:else}
							More at this venue
						{/if}
					</h2>
					<ul class="grid list-none gap-4 p-0 sm:grid-cols-2">
						{#each data.relatedEvents as relatedEvent, i (relatedEvent.id)}
							<li><EventCard event={relatedEvent} index={i} /></li>
						{/each}
					</ul>
				</section>
			{/if}
		</div>

		<aside class="kb-detail-aside">
			<div class="kb-detail-panel">
				<h2>Details</h2>
				<dl>
					<div>
						<dt>Date and time</dt>
						<dd>{formatEventDateRange(event.startDate, event.endDate)}</dd>
						{#if doorsOpenTime || eventTimeLabel}
							<dd>
								{#if doorsOpenTime}Doors open {doorsOpenTime}{/if}
								{#if eventTimeLabel}<span class="block">{eventTimeLabel}</span>{/if}
							</dd>
						{:else if isIcalEvent}
							<dd class="kb-detail-note">See the event page for exact times.</dd>
						{/if}
					</div>
					{#if !hasMap && (event.venueName || event.address || event.location)}
						<div>
							<dt>Location</dt>
							<dd>
								{#if event.venueSlug}
									<a href="/v/{event.venueSlug}" class="kb-text-link"
										>{event.venueName ?? event.location ?? 'Venue'}</a
									>
								{:else}
									{event.venueName ?? event.location ?? event.address}
								{/if}
								{#if event.address && event.venueName}
									<span class="block">{event.address}</span>
								{/if}
								{#if directionsUrl}
									<a
										href={directionsUrl}
										target="_blank"
										rel="noopener"
										class="kb-text-link block w-fit">Get directions</a
									>
								{/if}
							</dd>
						</div>
					{/if}
					{#if joinOnlineUrl}
						<div>
							<dt>Online</dt>
							<dd>
								<a href={joinOnlineUrl} target="_blank" rel="noopener" class="kb-text-link"
									>Join online</a
								>
							</dd>
						</div>
					{/if}
					{#if pricing.summaryLabel || pricing.detailNote || pricing.pricingTiers.length > 0}
						<div>
							<dt>Cost</dt>
							{#if pricing.pricingTiers.length > 0}
								{#each pricing.pricingTiers as tier, index (tier.label + index)}
									<dd class="flex justify-between gap-4">
										<span>{tier.label || `Tier ${index + 1}`}</span>
										<span class="font-semibold tabular-nums">{formatTierPrice(tier.price)}</span>
									</dd>
								{/each}
							{:else if pricing.summaryLabel}
								<dd>{pricing.summaryLabel}</dd>
							{/if}
							{#if pricing.detailNote}
								<dd class="kb-detail-note">{pricing.detailNote}</dd>
							{/if}
						</div>
					{/if}
					{#if event.registrationDeadlineInput && !cancelled}
						<div>
							<dt>{registrationOver ? 'Registration closed' : 'Register by'}</dt>
							<dd>
								{formatDisplayDate(
									event.registrationDeadlineInput,
									{ weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' },
									'Deadline not listed'
								)}
							</dd>
						</div>
					{/if}
					{#if event.soldOut || event.capacity != null}
						<div>
							<dt>Capacity</dt>
							<dd>{event.soldOut ? 'Sold out' : `Limited to ${event.capacity}`}</dd>
						</div>
					{/if}
					{#if event.audience}
						<div>
							<dt>Audience</dt>
							<dd>{event.audience}</dd>
						</div>
					{/if}
					{#if event.ageRestriction}
						<div>
							<dt>Age</dt>
							<dd>{event.ageRestriction}</dd>
						</div>
					{/if}
					{#if event.accessibilityNotes}
						<div>
							<dt>Accessibility</dt>
							<dd>{event.accessibilityNotes}</dd>
						</div>
					{/if}
					{#if host}
						<div>
							<dt>{isIcalEvent ? 'Source' : 'Host'}</dt>
							<dd>
								{#if !isIcalEvent && event.organizationSlug}
									<a href="/o/{event.organizationSlug}" class="kb-text-link">{host}</a>
								{:else}
									{host}
								{/if}
							</dd>
						</div>
					{/if}
				</dl>
			</div>
			<!-- Contact info intentionally hidden on the public events detail page for now. -->

			{#if hasMap}
				<LocationMap
					lat={event.lat}
					lng={event.lng}
					label={event.venueName ?? event.location ?? 'Event location'}
					address={event.address ?? event.location ?? undefined}
					searchText={mapSearch}
					token={data.mapboxToken}
					accent="var(--teal)"
					secondaryActionHref={event.venueSlug ? `/v/${event.venueSlug}` : undefined}
					height={220}
				/>
			{/if}

			{#if event.startDate && !cancelled}
				<div class="kb-detail-panel">
					<h2>Add to calendar</h2>
					<div class="flex flex-wrap gap-2">
						{#if googleCalendarUrl}
							<Button href={googleCalendarUrl} target="_blank" rel="noopener" variant="outline"
								>Google</Button
							>
						{/if}
						{#if event.slug && (event.status ?? 'published') === 'published'}
							<Button href="/events/{event.slug}/feed.ics" download="event.ics" variant="outline"
								>Apple or Outlook</Button
							>
						{/if}
					</div>
					{#if calendarMonthUrl}
						<p class="mt-3">
							<a href={calendarMonthUrl} class="kb-text-link">See what else is on that month</a>
						</p>
					{/if}
				</div>
			{/if}

			<Button href="/events" variant="ghost" class="self-start">
				<ArrowLeft class="size-4" /> Back to events
			</Button>
		</aside>
	</div>
</div>

<style>
	.kb-event-rail {
		position: sticky;
		top: 60px;
		z-index: 40;
		background: var(--background);
	}
	.kb-event-rail-inner {
		max-width: 1200px;
		margin: 0 auto;
		padding-inline: 1.25rem;
	}
	@media (min-width: 768px) {
		.kb-event-rail-inner {
			padding-inline: 1.5rem;
		}
	}
	/* On a phone the stacked bar would cover too much of the page to stay fixed. */
	@media (max-width: 720px) {
		.kb-event-rail {
			position: static;
		}
	}
</style>
