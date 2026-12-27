<script lang="ts">
	import { enhance } from '$app/forms';
	import { browser } from '$app/environment';
	import {
		trackContentViewed,
		trackExternalLinkClicked,
		trackOrganizationAction,
		trackOrganizationFollowChanged
	} from '$lib/insights/events';
	import SeoHead from '$lib/components/SeoHead.svelte';
	import EventCard from '$lib/components/molecules/EventCard.svelte';
	import FundingCard from '$lib/components/molecules/FundingCard.svelte';
	import JobListItem from '$lib/components/molecules/JobListItem.svelte';
	import RedPagesListItem from '$lib/components/molecules/RedPagesListItem.svelte';
	import CoilDetailHero from '$lib/components/organisms/CoilDetailHero.svelte';
	import CoilDetailActionRail from '$lib/components/organisms/CoilDetailActionRail.svelte';
	import LogoBadge from '$lib/components/molecules/LogoBadge.svelte';
	import ToolboxListItem from '$lib/components/molecules/ToolboxListItem.svelte';
	import LocationMap from '$lib/components/molecules/LocationMap.svelte';
	import { isAbsoluteHttpUrl, resolveAbsoluteUrl } from '$lib/config/public-assets';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';
	import * as Tooltip from '$lib/components/ui/tooltip/index.js';
	import { resolveSeoSocialImage } from '$lib/seo/images';
	import { buildOgImagePath } from '$lib/seo/metadata';
	import { formatDisplayValue } from '$lib/utils/display.js';
	import GlobeIcon from '@lucide/svelte/icons/globe';
	import MailIcon from '@lucide/svelte/icons/mail';
	import PhoneIcon from '@lucide/svelte/icons/phone';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';

	let { data, form } = $props();
	const organization = $derived(data.organization);
	// Only a web address becomes a link: a stored javascript: or data: value would run when clicked.
	const website = $derived(isAbsoluteHttpUrl(organization?.website) ? organization?.website : null);
	const collections = $derived(data.collections);
	const viewerMembershipRole = $derived(data.viewerMembershipRole as string | null);
	const viewerClaimStatus = $derived(data.viewerClaimStatus as string | null);
	const isFollowing = $derived(Boolean(data.isFollowing));
	const canManage = $derived(Boolean(data.canManageOrganization));
	const isSignedIn = $derived(Boolean(data.user));
	const origin = $derived((data.seoOrigin ?? '') as string);
	const loginHref = $derived(
		`/auth/login?redirect=${encodeURIComponent(`/o/${organization.slug}`)}`
	);
	const canonicalUrl = $derived(`${origin}/o/${organization.slug}`);
	const metaDescription = $derived(
		organization.description ??
			`Published Knowledge Basket content connected to ${organization.name}.`
	);
	const organizationLogoUrl = $derived(
		resolveAbsoluteUrl(organization.logoUrl, {
			origin
		})
	);
	const socialImage = $derived(
		resolveSeoSocialImage({
			imageUrl: organization.logoUrl,
			origin,
			seed: organization.slug ?? organization.name,
			fallbackOgImage: buildOgImagePath({
				title: organization.name,
				eyebrow: 'Knowledge Basket · Organization',
				theme: 'organization',
				meta: organization.region ?? organization.orgType ?? 'Organization hub'
			})
		})
	);
	const breadcrumbItems = $derived([
		{ name: 'Knowledge Basket', pathname: '/' },
		{ name: 'Organizations', pathname: '/o' },
		{ name: organization.name, pathname: `/o/${organization.slug}` }
	]);

	const locationLine = $derived(
		[organization.address, organization.city, organization.state, organization.zip]
			.filter(Boolean)
			.join(', ')
	);
	const orgTypeLabel = $derived(
		organization.orgType ? formatDisplayValue(organization.orgType, { key: 'orgType' }) : null
	);
	const hasMap = $derived(organization.lat != null && organization.lng != null);
	const shortLocation = $derived(
		[organization.city, organization.state].filter(Boolean).join(', ')
	);

	const organizationJsonLd = $derived.by(() => {
		const schema: Record<string, unknown> = {
			'@context': 'https://schema.org',
			'@type': 'Organization',
			name: organization.name,
			description: metaDescription,
			url: canonicalUrl
		};
		if (website) schema.sameAs = [website];
		if (organizationLogoUrl) schema.logo = organizationLogoUrl;
		if (organization.email) schema.email = organization.email;
		if (organization.phone) schema.telephone = organization.phone;
		if (locationLine) {
			schema.address = {
				'@type': 'PostalAddress',
				streetAddress: organization.address,
				addressLocality: organization.city,
				addressRegion: organization.state,
				postalCode: organization.zip
			};
		}
		return schema;
	});

	const hasPublishedContent = $derived(
		collections.events.length > 0 ||
			collections.funding.length > 0 ||
			collections.jobs.length > 0 ||
			collections.redpages.length > 0 ||
			collections.toolbox.length > 0
	);

	function initials(name: string): string {
		return (
			name
				.split(/\s+/)
				.filter(Boolean)
				.slice(0, 2)
				.map((w) => w[0])
				.join('')
				.toUpperCase() || '?'
		);
	}

	let lastTrackedSlug = $state('');

	$effect(() => {
		const slug = organization.slug?.trim();
		if (!browser || !slug || lastTrackedSlug === slug) return;
		lastTrackedSlug = slug;
		trackContentViewed({
			contentType: 'organization',
			slug,
			signedIn: Boolean(data.user)
		});
	});
</script>

<SeoHead
	{origin}
	pathname={`/o/${organization.slug}`}
	title={`${organization.name} | Organization | Knowledge Basket`}
	description={metaDescription}
	ogImage={socialImage}
	ogImageAlt={`${organization.name} organization social preview`}
	jsonLd={[organizationJsonLd]}
	{breadcrumbItems}
/>

<CoilDetailHero
	title={organization.name}
	subtitle={organization.tribalAffiliation ?? organization.region ?? undefined}
	placeholderKey={organization.slug}
>
	{#snippet badges()}
		<span class="kb-coil-tag">Organization</span>
		{#if organization.verified}
			<span class="kb-coil-tag kb-coil-tag--accent">Verified</span>
		{/if}
		{#if orgTypeLabel}
			<span class="kb-coil-tag">{orgTypeLabel}</span>
		{/if}
	{/snippet}
	{#snippet logo()}
		<LogoBadge
			src={organization.logoUrl}
			alt="{organization.name} logo"
			fallbackText={initials(organization.name)}
			size="hero"
		/>
	{/snippet}
</CoilDetailHero>

<div class="kb-detail-wrap">
	<CoilDetailActionRail accent="var(--teal)">
		{#snippet meta()}
			{#if shortLocation}
				<span>{shortLocation}</span>
			{/if}
		{/snippet}
		{#snippet actions()}
			{#if organization.phone}
				<Tooltip.Root>
					<Tooltip.Trigger>
						{#snippet child({ props })}
							<Button
								{...props}
								href={`tel:${organization.phone}`}
								variant="outline"
								size="icon-sm"
								aria-label="Call {organization.phone}"
								onclick={() =>
									trackExternalLinkClicked({
										contentType: 'organization',
										slug: organization.slug,
										action: 'call',
										href: `tel:${organization.phone}`,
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
			{#if organization.email}
				<Tooltip.Root>
					<Tooltip.Trigger>
						{#snippet child({ props })}
							<Button
								{...props}
								href={`mailto:${organization.email}`}
								variant="outline"
								size="icon-sm"
								aria-label="Email {organization.email}"
								onclick={() =>
									trackExternalLinkClicked({
										contentType: 'organization',
										slug: organization.slug,
										action: 'email',
										href: `mailto:${organization.email}`,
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
							contentType: 'organization',
							slug: organization.slug,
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
		<div class="min-w-0">
			{#if organization.description}
				<section class="kb-detail-section">
					<h2 class="kb-detail-heading">About</h2>
					<p class="prose whitespace-pre-line">
						{organization.description}
					</p>
				</section>
			{/if}

			{#if !hasPublishedContent && collections.venues.length === 0}
				<p class="text-muted-foreground">
					{organization.name} has not published any events, funding, jobs, listings or resources yet.
				</p>
			{/if}

			{#if collections.events.length > 0}
				<section class="kb-detail-section">
					<h2 class="kb-detail-heading">Upcoming events</h2>
					<ul class="grid list-none gap-4 p-0 md:grid-cols-2">
						{#each collections.events as event, index (event.id)}
							<li><EventCard {event} {index} /></li>
						{/each}
					</ul>
				</section>
			{/if}

			{#if collections.funding.length > 0}
				<section class="kb-detail-section">
					<h2 class="kb-detail-heading">Funding opportunities</h2>
					<div class="grid gap-4 md:grid-cols-2">
						{#each collections.funding as item (item.id)}
							<FundingCard {item} />
						{/each}
					</div>
				</section>
			{/if}

			{#if collections.jobs.length > 0}
				<section class="kb-detail-section">
					<h2 class="kb-detail-heading">Open roles</h2>
					<div class="flex flex-col gap-3">
						{#each collections.jobs as job (job.id)}
							<JobListItem {job} />
						{/each}
					</div>
				</section>
			{/if}

			{#if collections.redpages.length > 0}
				<section class="kb-detail-section">
					<h2 class="kb-detail-heading">Red Pages listings</h2>
					<div class="flex flex-col gap-3">
						{#each collections.redpages as vendor (vendor.id)}
							<RedPagesListItem {vendor} />
						{/each}
					</div>
				</section>
			{/if}

			{#if collections.toolbox.length > 0}
				<section class="kb-detail-section">
					<h2 class="kb-detail-heading">Toolbox resources</h2>
					<div class="grid gap-3">
						{#each collections.toolbox as resource (resource.id)}
							<ToolboxListItem {resource} />
						{/each}
					</div>
				</section>
			{/if}

			{#if collections.venues.length > 0}
				<section class="kb-detail-section">
					<h2 class="kb-detail-heading">Linked venues</h2>
					<div class="grid gap-3">
						{#each collections.venues as venue (venue.id)}
							<a href={`/v/${venue.slug ?? venue.id}`} class="kb-listing block p-5">
								<h3 class="kb-listing__title">{venue.name}</h3>
								{#if venue.address || venue.city || venue.state}
									<p class="kb-listing__meta mt-1">
										{[venue.address, venue.city, venue.state].filter(Boolean).join(', ')}
									</p>
								{/if}
								{#if venue.description}
									<p class="kb-listing__excerpt kb-listing__excerpt--short mt-2">
										{venue.description}
									</p>
								{/if}
							</a>
						{/each}
					</div>
				</section>
			{/if}
		</div>

		<aside class="kb-detail-aside">
			<div class="kb-detail-panel">
				<h2>Follow or manage</h2>
				<div class="flex flex-col gap-2">
					{#if canManage}
						<Button href={`/orgs/${organization.slug}`} class="w-full">Manage organization</Button>
					{:else if isSignedIn}
						<form
							method="POST"
							action="?/toggleFollow"
							use:enhance={() => {
								const nextFollowing = !isFollowing;
								return async ({ result, update }) => {
									if (result.type === 'success') {
										trackOrganizationFollowChanged({
											slug: organization.slug,
											following:
												typeof result.data?.following === 'boolean'
													? result.data.following
													: nextFollowing,
											signedIn: true
										});
									}
									await update();
								};
							}}
						>
							<Button type="submit" variant={isFollowing ? 'outline' : 'default'} class="w-full">
								{isFollowing ? 'Following' : 'Follow organization'}
							</Button>
						</form>

						{#if viewerClaimStatus === 'pending'}
							<div class="rounded-lg border border-[var(--border)] bg-[var(--background)] p-3">
								<p class="text-sm font-medium text-[var(--foreground)]">Claim pending</p>
								<p class="mt-1 text-sm text-[var(--muted-foreground)]">
									A staff reviewer will take a look soon.
								</p>
								<form method="POST" action="?/cancelClaim" class="mt-2">
									<Button type="submit" variant="ghost" size="sm">Cancel request</Button>
								</form>
							</div>
						{:else if viewerMembershipRole}
							<!-- Already on the team: nothing to claim. -->
						{:else if data.hasOwner}
							<p class="text-sm text-[var(--muted-foreground)]">
								This organization already has an owner. Ask them to invite you to the team.
							</p>
						{:else}
							<form
								method="POST"
								action="?/createClaim"
								class="space-y-2"
								onsubmit={() => trackOrganizationAction('create_claim', organization.slug)}
							>
								<label class="text-sm font-medium text-[var(--foreground)]" for="claim-evidence">
									Your connection to this organization
								</label>
								<Textarea
									id="claim-evidence"
									name="evidence"
									required
									rows={3}
									placeholder="Share a quick note about your role or connection to this organization."
								/>
								<Button type="submit" variant="outline" class="w-full">
									Claim this organization
								</Button>
							</form>
						{/if}
					{:else}
						<Button
							href={loginHref}
							class="w-full"
							onclick={() => trackOrganizationAction('follow_requires_login', organization.slug)}
						>
							Sign in to follow
						</Button>
						{#if !data.hasOwner}
							<Button
								href={loginHref}
								variant="outline"
								class="w-full"
								onclick={() => trackOrganizationAction('claim_requires_login', organization.slug)}
							>
								Claim this organization
							</Button>
						{/if}
					{/if}
					{#if form?.error}
						<p class="text-sm text-destructive" role="alert">{form.error}</p>
					{/if}
					{#if viewerMembershipRole}
						<p class="text-sm text-[var(--muted-foreground)]">
							Your role:
							<span class="font-semibold text-[var(--foreground)]">{viewerMembershipRole}</span>
						</p>
					{/if}
				</div>
			</div>

			<div class="kb-detail-panel">
				<h2>Details</h2>
				<dl>
					{#if orgTypeLabel}
						<div>
							<dt>Type</dt>
							<dd>{orgTypeLabel}</dd>
						</div>
					{/if}
					{#if organization.tribalAffiliation}
						<div>
							<dt>Tribal affiliation</dt>
							<dd>{organization.tribalAffiliation}</dd>
						</div>
					{/if}
					{#if organization.region}
						<div>
							<dt>Region</dt>
							<dd>{organization.region}</dd>
						</div>
					{/if}
					{#if locationLine && !hasMap}
						<div>
							<dt>Address</dt>
							<dd>{locationLine}</dd>
						</div>
					{/if}
					{#if organization.email}
						<div>
							<dt>Email</dt>
							<dd>
								<a href={`mailto:${organization.email}`} class="kb-text-link">
									{organization.email}
								</a>
							</dd>
						</div>
					{/if}
					{#if organization.phone}
						<div>
							<dt>Phone</dt>
							<dd>
								<a href={`tel:${organization.phone}`} class="kb-text-link">
									{organization.phone}
								</a>
							</dd>
						</div>
					{/if}
				</dl>
			</div>

			{#if hasMap}
				<LocationMap
					lat={organization.lat}
					lng={organization.lng}
					label={organization.name}
					address={locationLine || undefined}
					searchText={locationLine || organization.name}
					token={data.mapboxToken}
					accent="var(--teal)"
					height={240}
				/>
			{/if}

			{#if organization.socialLinks && Object.keys(organization.socialLinks).length > 0}
				<div class="kb-detail-panel">
					<h2>Social media</h2>
					<div class="flex flex-wrap gap-2">
						{#each Object.entries(organization.socialLinks) as [platform, url]}
							<a href={url} target="_blank" rel="noopener" class="kb-text-link capitalize"
								>{platform}</a
							>
						{/each}
					</div>
				</div>
			{/if}

			<Button variant="ghost" href="/o" class="self-start">
				<ArrowLeft class="size-4" /> Back to organizations
			</Button>
		</aside>
	</div>
</div>
