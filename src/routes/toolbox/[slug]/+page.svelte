<script lang="ts">
	import { browser } from '$app/environment';
	import { trackContentViewed, trackExternalLinkClicked } from '$lib/insights/events';
	import SeoHead from '$lib/components/SeoHead.svelte';
	import { resolveAbsoluteUrl } from '$lib/config/public-assets';
	import type { ToolboxItem } from '$lib/data/kb';
	import { resolveSeoSocialImage } from '$lib/seo/images';
	import { buildOgImagePath, toMetaDescription } from '$lib/seo/metadata';
	import {
		formatToolboxLabel,
		getToolboxHostLabel,
		getToolboxPrimaryActionLabel
	} from '$lib/toolbox/presentation';
	import { stripHtml } from '$lib/utils/format';
	import { formatDisplayDate } from '$lib/utils/display';
	import { Button } from '$lib/components/ui/button/index.js';
	import ToolboxPdfViewer from '$lib/components/toolbox/ToolboxPdfViewer.svelte';
	import CoilDetailActionRail from '$lib/components/organisms/CoilDetailActionRail.svelte';
	import CoilDetailHero from '$lib/components/organisms/CoilDetailHero.svelte';
	import ExternalLinkIcon from '@lucide/svelte/icons/external-link';
	import DownloadIcon from '@lucide/svelte/icons/download';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';

	let { data } = $props();
	let item = $derived(data.item as ToolboxItem | null);
	const galleryImages = $derived(
		item
			? item.imageUrl
				? [item.imageUrl, ...(item.imageUrls ?? [])]
				: (item.imageUrls ?? [])
			: []
	);
	const origin = $derived((data.seoOrigin ?? data.origin ?? '') as string);
	const resolvedGalleryImages = $derived(
		galleryImages
			.map((url) => resolveAbsoluteUrl(url, { origin }) ?? url)
			.filter((value): value is string => Boolean(value))
	);
	let selectedGalleryIndex = $state(0);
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
						eyebrow: 'Knowledge Basket · Toolbox',
						theme: 'toolbox',
						meta: item.sourceName ?? item.category ?? 'Toolkits and practical resources'
					})
				})
			: buildOgImagePath({
					title: 'Toolbox',
					eyebrow: 'Knowledge Basket · Toolbox',
					theme: 'toolbox',
					meta: 'Toolkits and practical resources'
				})
	);
	const breadcrumbItems = $derived(
		item
			? [
					{ name: 'Knowledge Basket', pathname: '/' },
					{ name: 'Toolbox', pathname: '/toolbox' },
					{ name: item.title, pathname: item.slug ? `/toolbox/${item.slug}` : '/toolbox' }
				]
			: [
					{ name: 'Knowledge Basket', pathname: '/' },
					{ name: 'Toolbox', pathname: '/toolbox' }
				]
	);

	const jsonLd = $derived.by(() => {
		if (!item) return null;
		const ld: Record<string, unknown> = {
			'@context': 'https://schema.org',
			'@type': 'CreativeWork',
			name: item.title,
			description: metaDescription,
			url: canonicalUrl
		};
		if (item.author) ld.author = { '@type': 'Person', name: item.author };
		if (item.sourceName) ld.publisher = { '@type': 'Organization', name: item.sourceName };
		if (item.publishDate) ld.datePublished = item.publishDate;
		if (coverImageUrl) ld.image = coverImageUrl;
		if (primaryUrl) ld.sameAs = primaryUrl;
		return ld;
	});
	const isBookmarked = $derived(Boolean(data.isBookmarked));
	const fileUrl = $derived(item?.fileUrl ?? null);
	const externalUrl = $derived(item?.externalUrl ?? null);
	const loginHref = $derived(
		item?.slug
			? `/auth/login?redirect=${encodeURIComponent(`/toolbox/${item.slug}`)}`
			: '/auth/login?redirect=%2Ftoolbox'
	);

	const canonicalUrl = $derived(
		item?.slug ? `${origin}/toolbox/${item.slug}` : `${origin}/toolbox`
	);
	const metaDescription = $derived(
		item
			? item.description
				? toMetaDescription(stripHtml(String(item.description)))
				: `${item.title}${item.sourceName ? ` from ${item.sourceName}` : ''}${item.category ? `. ${item.category}` : ''}.`
			: ''
	);

	const isFile = $derived(item?.contentMode === 'file');
	const isHosted = $derived(item?.contentMode === 'hosted');
	const previewUrl = $derived.by(() => {
		if (
			item?.slug &&
			((fileUrl && /\.pdf(?:$|[?#])/i.test(fileUrl)) ||
				(externalUrl && /\.pdf(?:$|[?#])/i.test(externalUrl)))
		) {
			return `/toolbox/${item.slug}/preview`;
		}
		return null;
	});
	const hasPdfPreview = $derived(Boolean(previewUrl));

	const primaryUrl = $derived(isFile ? (fileUrl ?? externalUrl) : externalUrl);
	const sourceHost = $derived(getToolboxHostLabel(externalUrl));
	const displayMediaType = $derived(formatToolboxLabel(item?.mediaType));
	const displayResourceType = $derived(formatToolboxLabel(item?.resourceType));
	const displayCategory = $derived(formatToolboxLabel(item?.category));
	const primaryActionLabel = $derived(
		item ? getToolboxPrimaryActionLabel(item, { hasPdfPreview }) : 'Open resource'
	);
	const publishDateLabel = $derived(
		item?.publishDate ? formatDisplayDate(item.publishDate, undefined, '') : ''
	);
	let lastTrackedSlug = $state('');

	$effect(() => {
		const slug = item?.slug?.trim();
		if (!browser || !slug || lastTrackedSlug === slug) return;
		lastTrackedSlug = slug;
		trackContentViewed({
			contentType: 'toolbox',
			slug,
			signedIn: Boolean(data.user)
		});
	});
</script>

<SeoHead
	{origin}
	pathname={item?.slug ? `/toolbox/${item.slug}` : '/toolbox'}
	title={item
		? `${item.title} | Toolbox | Knowledge Basket`
		: 'Resource not found | Knowledge Basket'}
	description={item ? metaDescription : 'This resource is no longer available.'}
	robotsMode={!item ? 'noindex-nofollow' : item.unlisted ? 'noindex-follow' : 'index'}
	ogImage={socialImage}
	ogImageAlt={`${item?.title ?? 'Toolbox'} social preview`}
	jsonLd={jsonLd ? [jsonLd] : []}
	{breadcrumbItems}
/>

{#if !item}
	<div class="mx-auto max-w-3xl px-4 py-12 sm:px-6">
		<p class="text-[var(--muted-foreground)]">This resource is no longer available.</p>
		<Button variant="outline" href="/toolbox" class="mt-4"
			><ArrowLeft class="size-4" /> Back to toolbox</Button
		>
	</div>
{:else}
	<CoilDetailHero
		title={item.title}
		subtitle={item.sourceName ?? undefined}
		bannerImages={resolvedGalleryImages}
		selectedBannerIndex={selectedGalleryIndex}
		onSelectBanner={(i) => (selectedGalleryIndex = i)}
		galleryLabel="Resource gallery"
		placeholderKey={item.slug}
	>
		{#snippet badges()}
			{#if item.mediaType}
				<span class="kb-coil-tag">{displayMediaType}</span>
			{/if}
			{#if displayResourceType && displayResourceType !== displayMediaType}
				<span class="kb-coil-tag">{displayResourceType}</span>
			{/if}
			{#if displayCategory}
				<span class="kb-coil-tag">{displayCategory}</span>
			{/if}
		{/snippet}
	</CoilDetailHero>

	<div class="kb-detail-wrap">
		<CoilDetailActionRail
			isAuthed={!!data.user}
			{isBookmarked}
			{loginHref}
			contentType="toolbox"
			contentSlug={item.slug}
			saveLabel="resource"
			accent="var(--color-lakebed-700, #1a3a66)"
		>
			{#snippet meta()}
				{#if item.author}<strong>By {item.author}</strong>{/if}
				{#if publishDateLabel}<span>{publishDateLabel}</span>{/if}
			{/snippet}
			{#snippet primary()}
				{#if hasPdfPreview && (primaryUrl ?? previewUrl)}
					<Button
						href={primaryUrl ?? previewUrl!}
						target="_blank"
						rel="noopener"
						size="sm"
						onclick={() =>
							trackExternalLinkClicked({
								contentType: 'toolbox',
								slug: item.slug,
								action: 'open_pdf',
								href: primaryUrl ?? previewUrl,
								signedIn: Boolean(data.user)
							})}
					>
						{primaryActionLabel}
						<ExternalLinkIcon class="size-[14px]" />
					</Button>
				{:else if primaryUrl}
					{#if isFile}
						<Button
							href={primaryUrl}
							download
							size="sm"
							onclick={() =>
								trackExternalLinkClicked({
									contentType: 'toolbox',
									slug: item.slug,
									action: 'download',
									href: primaryUrl,
									signedIn: Boolean(data.user)
								})}
						>
							<DownloadIcon class="size-[14px]" />
							{primaryActionLabel}
						</Button>
					{:else}
						<Button
							href={primaryUrl}
							target="_blank"
							rel="noopener"
							size="sm"
							onclick={() =>
								trackExternalLinkClicked({
									contentType: 'toolbox',
									slug: item.slug,
									action: 'open_resource',
									href: primaryUrl,
									signedIn: Boolean(data.user)
								})}
						>
							{primaryActionLabel}
							<ExternalLinkIcon class="size-[14px]" />
						</Button>
					{/if}
				{/if}
			{/snippet}
		</CoilDetailActionRail>

		<div class="kb-detail-grid">
			<!-- Main content -->
			<div class="min-w-0">
				{#if item.description}
					<section class="kb-detail-section">
						<h2 class="kb-detail-heading">About this resource</h2>
						<div class="prose">
							{@html item.description}
						</div>
					</section>
				{/if}

				{#if isHosted && item.body}
					<section class="kb-detail-section">
						<div class="prose">
							{@html item.body}
						</div>
					</section>
				{/if}

				{#if hasPdfPreview && previewUrl}
					<section class="kb-detail-section" aria-label="Document preview">
						<ToolboxPdfViewer src={previewUrl} title={item.title} />
					</section>
				{/if}
			</div>

			<!-- Sidebar -->
			<aside class="kb-detail-aside">
				<div class="kb-detail-panel">
					<h2>Details</h2>
					<dl>
						{#if item.sourceName}
							<div>
								<dt>Source</dt>
								<dd>{item.sourceName}</dd>
							</div>
						{/if}
						{#if item.author}
							<div>
								<dt>Author</dt>
								<dd>{item.author}</dd>
							</div>
						{/if}
						{#if publishDateLabel}
							<div>
								<dt>Published</dt>
								<dd>{publishDateLabel}</dd>
							</div>
						{/if}
						{#if item.mediaType}
							<div>
								<dt>Media type</dt>
								<dd>{displayMediaType}</dd>
							</div>
						{/if}
						{#if displayCategory}
							<div>
								<dt>Category</dt>
								<dd>{displayCategory}</dd>
							</div>
						{/if}
						{#if externalUrl}
							<div>
								<dt>Website</dt>
								<dd>
									<a href={externalUrl} target="_blank" rel="noopener" class="kb-text-link"
										>{sourceHost ?? externalUrl}</a
									>
								</dd>
							</div>
						{/if}
					</dl>
				</div>

				<Button variant="ghost" href="/toolbox" class="self-start"
					><ArrowLeft class="size-4" /> Back to toolbox</Button
				>
			</aside>
		</div>
	</div>
{/if}
