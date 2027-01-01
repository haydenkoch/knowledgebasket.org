<script lang="ts">
	import { resolve } from '$app/paths';
	import SeoHead from '$lib/components/SeoHead.svelte';
	import KbSearch from '$lib/components/organisms/KbSearch.svelte';
	import KbHero from '$lib/components/organisms/KbHero.svelte';
	import EventCard from '$lib/components/molecules/EventCard.svelte';
	import EventListItem from '$lib/components/molecules/EventListItem.svelte';
	import FundingCard from '$lib/components/molecules/FundingCard.svelte';
	import JobListItem from '$lib/components/molecules/JobListItem.svelte';
	import RedPagesListItem from '$lib/components/molecules/RedPagesListItem.svelte';
	import { coilLabels, coilPaths, type CoilKey } from '$lib/data/kb';
	import type { ListingCard } from '$lib/server/listing-cards';
	import { formatEventDateShort, excerptText, jobPay } from '$lib/utils/format';
	import { formatToolboxLabel } from '$lib/toolbox/presentation';
	import { formatDisplayDate } from '$lib/utils/display';
	import {
		DEFAULT_HEADINGS,
		buildHomepageItemHref,
		buildHomepageSectionMoreHref,
		resolveSectionLayoutPreset
	} from '$lib/data/homepage';
	import { buildOgImagePath, buildWebSiteJsonLd } from '$lib/seo/metadata';

	import ChevronRight from '@lucide/svelte/icons/chevron-right';

	let { data } = $props();
	const origin = $derived((data.seoOrigin ?? data.origin ?? '') as string);

	const coilColors: Record<string, string> = {
		events: 'var(--teal)',
		funding: 'var(--gold)',
		jobs: 'var(--forest)',
		redpages: 'var(--red)',
		toolbox: 'var(--slate)'
	};

	const submitLinks: Array<{ href: string; label: string }> = [
		{ href: '/events/submit', label: 'Submit an event' },
		{ href: '/funding/submit', label: 'Submit funding' },
		{ href: '/red-pages/submit', label: 'Add your business' },
		{ href: '/jobs/submit', label: 'Post a job' },
		{ href: '/toolbox/submit', label: 'Submit a resource' }
	];

	function formatDate(d?: string) {
		return formatDisplayDate(
			d,
			{
				month: 'short',
				day: 'numeric',
				year: 'numeric'
			},
			''
		);
	}

	function eventDateLabel(item: ListingCard) {
		return item.coil === 'events' && 'startDate' in item && item.startDate
			? formatEventDateShort(item.startDate, item.endDate)
			: '';
	}
</script>

<SeoHead
	{origin}
	pathname="/"
	title="Knowledge Basket"
	description="Search Knowledge Basket for Indigenous-led events, funding opportunities, Native-owned businesses, jobs, and practical resources."
	robotsMode={data.seoIndexable === false ? 'noindex-follow' : 'index'}
	ogImage={buildOgImagePath({
		title: 'Knowledge Basket',
		eyebrow: 'Indigenous-led opportunities and resources',
		theme: 'site',
		meta: 'Events, funding, businesses, jobs, and practical resources'
	})}
	ogImageAlt="Knowledge Basket homepage social preview"
	jsonLd={[buildWebSiteJsonLd(origin)]}
/>

<div>
	{#if data.accountDeleted}
		<p
			role="status"
			class="border-b border-[var(--rule)] bg-white px-4 py-3 text-center text-sm font-medium sm:px-6"
		>
			Your account was deleted.
		</p>
	{/if}

	<!-- Hero -->
	<KbHero
		coil="home"
		title="Search the Knowledge Basket"
		description="Find events, funding, Native-owned vendors, jobs, and tools that support Indigenous-led economies in the Sierra Nevada and beyond."
		actionHref="#kb-submit-listing"
		actionLabel="Submit a listing"
	/>

	<!-- Search -->
	<section
		class="border-b border-[var(--rule)] bg-[var(--color-alpine-100,var(--bone))] px-4 py-4 sm:px-6 sm:py-5 lg:px-8"
		aria-labelledby="kb-home-search"
	>
		<div class="mx-auto max-w-6xl">
			<h2 id="kb-home-search" class="sr-only">Search Knowledge Basket</h2>
			<KbSearch variant="light" />
		</div>
	</section>

	<!-- Dynamic Sections -->
	{#each data.sections as section, sectionIdx (section.id)}
		{@const items = data.sectionData[section.id] ?? []}
		{@const color = coilColors[section.source]}
		{@const resolvedLayout = resolveSectionLayoutPreset(section)}
		{@const moreHref = buildHomepageSectionMoreHref(section)}
		{@const bgClass =
			sectionIdx % 2 === 0 ? 'bg-[var(--color-alpine-100,var(--bone))]' : 'bg-white'}

		<!-- Featured section -->
		{#if section.source === 'featured' && items.length > 0}
			{@const lead = items[0]}
			{@const leadEventDate = eventDateLabel(lead)}
			{@const secondary = items.slice(1)}
			<section
				class="border-b border-[var(--rule)] px-4 py-8 sm:px-6 lg:px-8 {bgClass}"
				aria-label={`${section.heading || "Editor's Picks"} featured section ${sectionIdx + 1}`}
			>
				<div class="mx-auto max-w-6xl">
					<h2
						id="kb-featured-{section.id}"
						class="mb-5 font-serif text-[21px] leading-tight font-semibold text-[var(--navy)] sm:text-[26px]"
					>
						{section.heading || "Editor's Picks"}
					</h2>

					{#if resolvedLayout === 'auto' || resolvedLayout === 'cards'}
						<!-- Lead + sidebar layout -->
						<div class="grid gap-5 lg:grid-cols-[1fr_340px]">
							<a
								href={resolve(buildHomepageItemHref(lead))}
								class="kb-listing flex flex-col overflow-hidden"
							>
								{#if 'imageUrl' in lead && lead.imageUrl}
									<img
										src={lead.imageUrl}
										alt=""
										class="h-[220px] w-full object-cover sm:h-[280px]"
										loading="eager"
									/>
								{/if}
								<div class="flex flex-1 flex-col p-5 sm:p-6">
									<p class="kb-listing__facts mb-2">
										<span class="font-semibold" style="color: {coilColors[lead.coil]}">
											{coilLabels[lead.coil]}
										</span>
										{#if leadEventDate}<span>{leadEventDate}</span>{/if}
									</p>
									<h3 class="kb-listing__title !text-2xl !leading-tight">{lead.title}</h3>
									{#if lead.description}
										<p class="kb-listing__excerpt mt-3 !text-base">
											{excerptText(String(lead.description))}
										</p>
									{/if}
								</div>
							</a>

							{#if secondary.length}
								<div class="flex flex-col gap-3">
									{#each secondary as feat (feat.coil + feat.id)}
										{@const featEventDate = eventDateLabel(feat)}
										<a
											href={resolve(buildHomepageItemHref(feat))}
											class="kb-listing block p-4 sm:p-5"
										>
											<p class="kb-listing__facts mb-1.5">
												<span class="font-semibold" style="color: {coilColors[feat.coil]}"
													>{coilLabels[feat.coil]}</span
												>
												{#if featEventDate}<span>{featEventDate}</span>{/if}
											</p>
											<h3 class="kb-listing__title">{feat.title}</h3>
											{#if feat.description}
												<p class="kb-listing__excerpt kb-listing__excerpt--short mt-2">
													{excerptText(String(feat.description))}
												</p>
											{/if}
										</a>
									{/each}
								</div>
							{/if}
						</div>
					{:else if resolvedLayout === 'list'}
						<!-- List layout -->
						<div class="space-y-3">
							{#each items as feat (feat.coil + feat.id)}
								{@const featEventDate = eventDateLabel(feat)}
								<a href={resolve(buildHomepageItemHref(feat))} class="kb-listing block p-4 sm:p-5">
									<p class="kb-listing__facts mb-1.5">
										<span class="font-semibold" style="color: {coilColors[feat.coil]}"
											>{coilLabels[feat.coil]}</span
										>
										{#if featEventDate}<span>{featEventDate}</span>{/if}
									</p>
									<h3 class="kb-listing__title">{feat.title}</h3>
									{#if feat.description}
										<p class="kb-listing__excerpt kb-listing__excerpt--short mt-2">
											{excerptText(String(feat.description))}
										</p>
									{/if}
								</a>
							{/each}
						</div>
					{:else}
						<!-- Compact layout -->
						<div
							class="divide-y divide-[var(--rule)] rounded-lg border border-[var(--rule)] bg-white"
						>
							{#each items as feat (feat.coil + feat.id)}
								{@const featEventDate = eventDateLabel(feat)}
								<a
									href={resolve(buildHomepageItemHref(feat))}
									class="group flex items-center gap-3 px-4 py-3 no-underline transition-colors hover:bg-[var(--color-alpine-snow-100)]/40 hover:no-underline"
								>
									<div class="min-w-0 flex-1">
										<h3
											class="text-base leading-snug font-medium text-[var(--navy)] transition-colors group-hover:text-link"
										>
											{feat.title}
										</h3>
										{#if featEventDate}
											<p class="mt-0.5 truncate text-sm text-[var(--mid)]">
												{featEventDate}
											</p>
										{/if}
									</div>
									<span
										class="shrink-0 text-sm font-semibold"
										style="color: {coilColors[feat.coil]}"
									>
										{coilLabels[feat.coil]}
									</span>
								</a>
							{/each}
						</div>
					{/if}
				</div>
			</section>

			<!-- Richtext / announcement sections -->
		{:else if section.source === 'richtext' && section.content}
			<section class="border-b border-[var(--rule)] px-4 py-8 sm:px-6 lg:px-8 {bgClass}">
				<div class="mx-auto max-w-6xl">
					{#if section.heading}
						<h2
							class="mb-5 font-serif text-[21px] leading-tight font-semibold text-[var(--navy)] sm:text-[26px]"
						>
							{section.heading}
						</h2>
					{/if}
					{#if resolvedLayout === 'cards'}
						<div class="rounded-lg border border-[var(--rule)] bg-white p-6 sm:p-8">
							<div class="prose max-w-none">
								{@html section.content}
							</div>
						</div>
					{:else}
						<div class="rounded-lg border border-[var(--rule)] bg-white px-5 py-5 sm:px-7 sm:py-6">
							<div class="prose max-w-none">
								{@html section.content}
							</div>
						</div>
					{/if}
				</div>
			</section>

			<!-- Coil sections -->
		{:else if section.source === 'container' && section.children?.length}
			<section class="border-b border-[var(--rule)] px-4 py-7 sm:px-6 sm:py-10 lg:px-8 {bgClass}">
				<div class="mx-auto max-w-6xl">
					{#if section.heading}
						<h2
							class="mb-5 font-serif text-[21px] leading-tight font-semibold text-[var(--navy)] sm:text-[26px]"
						>
							{section.heading}
						</h2>
					{/if}
					<div
						class="grid grid-cols-1 gap-6 md:[grid-template-columns:var(--kb-container-cols)]"
						style="--kb-container-cols: repeat({Math.min(
							section.columns ?? 2,
							section.children.length
						)}, minmax(0, 1fr))"
					>
						{#each section.children as child (child.id)}
							{@const childItems = data.sectionData[child.id] ?? []}
							{@const childLayout = resolveSectionLayoutPreset(child)}
							<div class="min-w-0">
								{#if child.heading}
									<h3 class="mb-3 font-sans text-base font-semibold text-foreground">
										{child.heading}
									</h3>
								{/if}
								{#if child.source === 'image' && child.imageUrl}
									{@const imgClass =
										child.imageHeight === 'sm'
											? 'h-32 sm:h-40'
											: child.imageHeight === 'lg'
												? 'h-64 sm:h-80'
												: child.imageHeight === 'xl'
													? 'h-80 sm:h-[28rem]'
													: 'h-48 sm:h-56'}
									{#if child.imageHref}
										<a href={child.imageHref} rel="external" class="block">
											<img
												src={child.imageUrl}
												alt={child.imageAlt ?? ''}
												class="w-full object-{child.imageFit ??
													'cover'} {imgClass} {child.imageRounded !== false ? 'rounded-lg' : ''}"
											/>
										</a>
									{:else}
										<img
											src={child.imageUrl}
											alt={child.imageAlt ?? ''}
											class="w-full object-{child.imageFit ??
												'cover'} {imgClass} {child.imageRounded !== false ? 'rounded-lg' : ''}"
										/>
									{/if}
								{:else if child.source === 'richtext' && child.content}
									<div class="prose max-w-none">
										{@html child.content}
									</div>
								{:else if childItems.length > 0}
									{#if childLayout === 'compact'}
										<div
											class="divide-y divide-[var(--rule)] rounded-lg border border-[var(--rule)] bg-white"
										>
											{#each childItems as ci (ci.coil + ci.id)}
												{@const childEventDate = eventDateLabel(ci)}
												<a
													href={resolve(buildHomepageItemHref(ci))}
													class="group flex items-center gap-2 px-4 py-2.5 no-underline hover:bg-[var(--color-alpine-snow-100)]/40 hover:no-underline"
												>
													<div class="min-w-0 flex-1">
														<span
															class="block text-sm text-[var(--dark)] transition-colors group-hover:text-link"
															>{ci.title}</span
														>
														{#if childEventDate}
															<span class="block text-sm text-[var(--mid)]">
																{childEventDate}
															</span>
														{/if}
													</div>
												</a>
											{/each}
										</div>
									{:else if childLayout === 'list'}
										<div class="space-y-2">
											{#each childItems as ci (ci.coil + ci.id)}
												{@const childEventDate = eventDateLabel(ci)}
												<a
													href={resolve(buildHomepageItemHref(ci))}
													class="group block rounded-lg border border-[var(--rule)] bg-white p-4 no-underline hover:border-[var(--navy)]/40 hover:no-underline"
												>
													<h4
														class="text-base leading-snug font-medium text-[var(--navy)] transition-colors group-hover:text-link"
													>
														{ci.title}
													</h4>
													{#if childEventDate}
														<p class="mt-1 text-sm text-[var(--mid)]">
															{childEventDate}
														</p>
													{/if}
													{#if ci.description}
														<p class="mt-1 line-clamp-1 text-sm text-[var(--mid)]">
															{excerptText(String(ci.description))}
														</p>
													{/if}
												</a>
											{/each}
										</div>
									{:else}
										<div
											class="grid gap-3"
											style="grid-template-columns: repeat(auto-fill, minmax(160px, 1fr))"
										>
											{#each childItems as ci (ci.coil + ci.id)}
												{@const childEventDate = eventDateLabel(ci)}
												<a
													href={resolve(buildHomepageItemHref(ci))}
													class="group rounded-lg border border-[var(--rule)] bg-white p-4 no-underline hover:border-[var(--navy)]/40 hover:no-underline"
												>
													<h4
														class="text-base leading-snug font-medium text-[var(--navy)] transition-colors group-hover:text-link"
													>
														{ci.title}
													</h4>
													{#if childEventDate}
														<p class="mt-1 text-sm text-[var(--mid)]">
															{childEventDate}
														</p>
													{/if}
												</a>
											{/each}
										</div>
									{/if}
								{/if}
							</div>
						{/each}
					</div>
				</div>
			</section>
		{:else if section.source === 'image' && section.imageUrl}
			{@const imgClass =
				section.imageHeight === 'sm'
					? 'h-32 sm:h-40'
					: section.imageHeight === 'lg'
						? 'h-64 sm:h-80'
						: section.imageHeight === 'xl'
							? 'h-80 sm:h-[28rem]'
							: 'h-48 sm:h-56'}
			<section class="border-b border-[var(--rule)] px-4 py-8 sm:px-6 lg:px-8 {bgClass}">
				<div class="mx-auto max-w-6xl">
					{#if section.heading}
						<h2
							class="mb-5 font-serif text-[21px] leading-tight font-semibold text-[var(--navy)] sm:text-[26px]"
						>
							{section.heading}
						</h2>
					{/if}
					{#if section.imageHref}
						<a href={section.imageHref} rel="external" class="block">
							<img
								src={section.imageUrl}
								alt={section.imageAlt ?? ''}
								class="w-full object-{section.imageFit ??
									'cover'} {imgClass} {section.imageRounded !== false ? 'rounded-lg' : ''}"
							/>
						</a>
					{:else}
						<img
							src={section.imageUrl}
							alt={section.imageAlt ?? ''}
							class="w-full object-{section.imageFit ??
								'cover'} {imgClass} {section.imageRounded !== false ? 'rounded-lg' : ''}"
						/>
					{/if}
				</div>
			</section>
		{:else if section.source !== 'featured' && section.source !== 'richtext' && section.source !== 'container' && section.source !== 'image' && items.length > 0}
			<section class="border-b border-[var(--rule)] px-4 py-7 sm:px-6 sm:py-10 lg:px-8 {bgClass}">
				<div class="mx-auto max-w-6xl">
					<div class="mb-5 flex items-baseline justify-between gap-3">
						<h2
							class="font-serif text-[21px] leading-tight font-semibold text-[var(--navy)] sm:text-[26px]"
						>
							{section.heading || DEFAULT_HEADINGS[section.source]}
						</h2>
						{#if moreHref}
							<a
								href={resolve(moreHref)}
								class="inline-flex min-h-8 shrink-0 items-center gap-1 font-sans text-base font-semibold text-[var(--section-color)] transition-colors hover:text-[var(--navy)]"
								style="--section-color: {color}"
							>
								View all<span class="sr-only">
									{section.heading || DEFAULT_HEADINGS[section.source]}</span
								><ChevronRight class="h-4 w-4" aria-hidden="true" />
							</a>
						{/if}
					</div>

					<!-- Events -->
					{#if section.source === 'events'}
						{#if resolvedLayout === 'compact'}
							<div
								class="divide-y divide-[var(--rule)] rounded-lg border border-[var(--rule)] bg-white"
							>
								{#each items as event (event.id)}
									{@const ev = event as ListingCard<'events'>}
									<a
										href={resolve(buildHomepageItemHref(ev))}
										class="group flex items-center gap-3 px-4 py-3 no-underline transition-colors hover:bg-[var(--color-alpine-snow-100)]/40 hover:no-underline"
									>
										<div class="min-w-0 flex-1">
											<h3
												class="text-base leading-snug font-medium text-[var(--navy)] transition-colors group-hover:text-link"
											>
												{ev.title}
											</h3>
										</div>
										{#if ev.startDate}
											<span class="shrink-0 text-sm text-[var(--mid)]"
												>{formatDate(ev.startDate)}</span
											>
										{/if}
									</a>
								{/each}
							</div>
						{:else if resolvedLayout === 'list'}
							<div class="flex flex-col gap-3">
								{#each items as event, i (event.id)}
									<EventListItem event={event as ListingCard<'events'>} index={i} />
								{/each}
							</div>
						{:else}
							<div class="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
								{#each items as event, i (event.id)}
									<EventCard event={event as ListingCard<'events'>} index={i} />
								{/each}
							</div>
						{/if}

						<!-- Funding -->
					{:else if section.source === 'funding'}
						{#if resolvedLayout === 'compact'}
							<div
								class="divide-y divide-[var(--rule)] rounded-lg border border-[var(--rule)] bg-white"
							>
								{#each items as item (item.id)}
									{@const fundingItem = item as ListingCard<'funding'>}
									<a
										href={resolve(buildHomepageItemHref(fundingItem))}
										class="group flex items-center gap-3 px-4 py-3 no-underline transition-colors hover:bg-[var(--color-alpine-snow-100)]/40 hover:no-underline"
									>
										<div class="min-w-0 flex-1">
											<h3
												class="text-base leading-snug font-medium text-[var(--navy)] transition-colors group-hover:text-link"
											>
												{fundingItem.title}
											</h3>
										</div>
										{#if fundingItem.deadline}
											<span class="shrink-0 text-sm text-[var(--mid)]"
												>{formatDate(fundingItem.deadline)}</span
											>
										{/if}
									</a>
								{/each}
							</div>
						{:else if resolvedLayout === 'list'}
							<div class="flex flex-col gap-3">
								{#each items as item (item.id)}
									{@const fundingItem = item as ListingCard<'funding'>}
									<a
										href={resolve(buildHomepageItemHref(fundingItem))}
										class="kb-listing p-4 sm:p-5"
									>
										<div class="flex flex-wrap items-start justify-between gap-3">
											<div class="min-w-0 flex-1">
												<h3 class="font-serif text-lg font-semibold text-[var(--dark)]">
													{fundingItem.title}
												</h3>
												{#if fundingItem.funderName}
													<p class="mt-1 text-sm text-[var(--muted-foreground)]">
														{fundingItem.funderName}
													</p>
												{/if}
											</div>
											{#if fundingItem.deadline}
												<span class="text-sm text-[var(--foreground)]">
													Deadline {formatDate(fundingItem.deadline)}
												</span>
											{/if}
										</div>
										{#if fundingItem.description}
											<p class="mt-3 line-clamp-2 text-sm leading-[1.5] text-[var(--mid)]">
												{excerptText(String(fundingItem.description))}
											</p>
										{/if}
									</a>
								{/each}
							</div>
						{:else}
							<div class="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
								{#each items as item (item.id)}
									<FundingCard item={item as ListingCard<'funding'>} />
								{/each}
							</div>
						{/if}

						<!-- Jobs -->
					{:else if section.source === 'jobs'}
						{#if resolvedLayout === 'cards'}
							<div class="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
								{#each items as job (job.id)}
									{@const jobItem = job as ListingCard<'jobs'>}
									{@const pay = jobPay(jobItem) ?? jobItem.compensationType}
									<a
										href={resolve(buildHomepageItemHref(jobItem))}
										class="kb-listing group flex flex-col p-5"
									>
										<h3 class="kb-listing__title mb-1">
											{jobItem.title}
										</h3>
										{#if jobItem.employerName}
											<p class="text-sm text-[var(--muted-foreground)]">{jobItem.employerName}</p>
										{/if}
										{#if jobItem.location}
											<p class="mt-2 text-sm text-[var(--mid)]">{jobItem.location}</p>
										{/if}
										{#if pay}
											<p class="mt-auto pt-3 text-sm font-medium text-[var(--dark)]">
												{pay}
											</p>
										{/if}
									</a>
								{/each}
							</div>
						{:else if resolvedLayout === 'compact'}
							<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
								{#each items as job (job.id)}
									{@const jobItem = job as ListingCard<'jobs'>}
									<a href={resolve(buildHomepageItemHref(jobItem))} class="kb-listing p-4 sm:p-5">
										<h3 class="kb-listing__title">
											{jobItem.title}
										</h3>
										{#if jobItem.employerName}
											<p class="mt-1 text-sm text-[var(--muted-foreground)]">
												{jobItem.employerName}
											</p>
										{/if}
										{#if jobItem.location}
											<p class="mt-2 text-sm text-[var(--mid)]">{jobItem.location}</p>
										{/if}
									</a>
								{/each}
							</div>
						{:else}
							<div class="flex flex-col gap-3">
								{#each items as job (job.id)}
									<JobListItem job={job as ListingCard<'jobs'>} />
								{/each}
							</div>
						{/if}

						<!-- Red Pages -->
					{:else if section.source === 'redpages'}
						{#if resolvedLayout === 'cards'}
							<div class="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
								{#each items as vendor (vendor.id)}
									{@const vendorItem = vendor as ListingCard<'redpages'>}
									<a
										href={resolve(buildHomepageItemHref(vendorItem))}
										class="kb-listing group flex flex-col p-5"
									>
										<h3 class="kb-listing__title mb-1">
											{vendorItem.title}
										</h3>
										{#if vendorItem.tribalAffiliation}
											<p class="text-sm text-[var(--muted-foreground)]">
												{vendorItem.tribalAffiliation}
											</p>
										{/if}
										{#if vendorItem.serviceType}
											<p class="mt-2 line-clamp-2 text-sm text-[var(--mid)]">
												{vendorItem.serviceType}
											</p>
										{/if}
									</a>
								{/each}
							</div>
						{:else if resolvedLayout === 'compact'}
							<div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
								{#each items as vendor (vendor.id)}
									{@const vendorItem = vendor as ListingCard<'redpages'>}
									<a
										href={resolve(buildHomepageItemHref(vendorItem))}
										class="kb-listing p-4 sm:p-5"
									>
										<h3 class="kb-listing__title">
											{vendorItem.title}
										</h3>
										{#if vendorItem.tribalAffiliation}
											<p class="mt-1 text-sm text-[var(--muted-foreground)]">
												{vendorItem.tribalAffiliation}
											</p>
										{/if}
										{#if vendorItem.serviceType}
											<p class="mt-2 line-clamp-2 text-sm text-[var(--mid)]">
												{vendorItem.serviceType}
											</p>
										{/if}
									</a>
								{/each}
							</div>
						{:else}
							<div class="grid grid-cols-1 gap-3 lg:grid-cols-2">
								{#each items as vendor (vendor.id)}
									<RedPagesListItem vendor={vendor as ListingCard<'redpages'>} />
								{/each}
							</div>
						{/if}

						<!-- Toolbox -->
					{:else if section.source === 'toolbox'}
						{#if resolvedLayout === 'cards'}
							<div class="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
								{#each items as resource (resource.id)}
									{@const res = resource as ListingCard<'toolbox'>}
									<a
										href={resolve(buildHomepageItemHref(res))}
										class="kb-listing group flex flex-col p-5"
									>
										<h3 class="kb-listing__title mb-1">
											{res.title}
										</h3>
										{#if res.sourceName}
											<p class="text-sm text-[var(--muted-foreground)]">{res.sourceName}</p>
										{/if}
										{#if res.description}
											<p class="mt-2 line-clamp-2 text-sm text-[var(--mid)]">
												{excerptText(String(res.description))}
											</p>
										{/if}
									</a>
								{/each}
							</div>
						{:else if resolvedLayout === 'compact'}
							<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
								{#each items as resource (resource.id)}
									{@const res = resource as ListingCard<'toolbox'>}
									<a
										href={resolve(buildHomepageItemHref(res))}
										class="kb-listing flex items-start gap-3 p-4 sm:p-5"
									>
										<div class="min-w-0 flex-1">
											<h3 class="kb-listing__title">
												{res.title}
											</h3>
											{#if res.sourceName}
												<p class="mt-1 text-sm text-[var(--muted-foreground)]">{res.sourceName}</p>
											{/if}
										</div>
									</a>
								{/each}
							</div>
						{:else}
							<div class="flex flex-col gap-3">
								{#each items as resource (resource.id)}
									{@const res = resource as ListingCard<'toolbox'>}
									<a
										href={resolve(buildHomepageItemHref(res))}
										class="kb-listing flex items-start gap-4 p-4 sm:p-5"
									>
										<div class="min-w-0 flex-1">
											<h3 class="kb-listing__title mb-1">
												{res.title}
											</h3>
											{#if res.sourceName}
												<p class="mb-1 text-sm text-[var(--muted-foreground)]">{res.sourceName}</p>
											{/if}
											{#if res.description}
												<p class="mb-2 line-clamp-2 text-sm leading-[1.5] text-[var(--mid)]">
													{excerptText(String(res.description))}
												</p>
											{/if}
											<div class="kb-listing__facts">
												{#if res.mediaType}
													<span>{formatToolboxLabel(res.mediaType)}</span>
												{/if}
												{#if res.category}
													<span>{formatToolboxLabel(res.category)}</span>
												{/if}
											</div>
										</div>
									</a>
								{/each}
							</div>
						{/if}
					{/if}
				</div>
			</section>
		{/if}
	{/each}

	<!-- Quick Navigation -->
	<section
		class="bg-[var(--color-lakebed-950)] px-4 py-10 sm:px-6 lg:px-8"
		aria-labelledby="kb-coils-nav"
	>
		<div class="mx-auto max-w-6xl">
			<h2
				id="kb-coils-nav"
				class="mb-5 font-serif text-[21px] leading-tight font-semibold text-white sm:text-[26px]"
			>
				Explore all five coils
			</h2>
			<nav
				class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
				aria-label="Browse all five coils"
			>
				{#each Object.entries(coilLabels) as [key, label] (key)}
					<a
						href={resolve(`/${coilPaths[key as CoilKey]}`)}
						class="group flex min-h-10 items-center rounded-[var(--radius)] border border-white/20 bg-white/5 px-4 no-underline transition-[background,border-color] duration-150 hover:border-white/20 hover:bg-white/10 hover:no-underline"
					>
						<span class="font-sans text-base font-semibold text-white/95 group-hover:text-white"
							>{label}</span
						>
					</a>
				{/each}
			</nav>

			<div id="kb-submit-listing" class="mt-8 border-t border-white/10 pt-7">
				<h3 class="mb-2 font-sans text-base font-semibold text-white">Share with the community</h3>
				<p class="mb-4 max-w-xl text-sm text-white/80">
					Post an event, grant, job, Native-owned business, or resource for staff review. Listings
					are free.
				</p>
				<div class="flex flex-wrap gap-2.5">
					{#each submitLinks as link (link.href)}
						<a
							href={link.href}
							class="inline-flex min-h-9 items-center rounded-[var(--radius)] border border-white/20 bg-white/10 px-3 py-1.5 font-sans text-sm font-semibold text-white no-underline transition-colors hover:bg-white/20 hover:no-underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
						>
							{link.label}
						</a>
					{/each}
				</div>
			</div>
		</div>
	</section>
</div>
