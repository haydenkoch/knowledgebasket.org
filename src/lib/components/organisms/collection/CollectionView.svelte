<script lang="ts">
	import type { CollectionItem, MixedCollection } from '$lib/data/wordpress-homepage';
	import { collectionDate, collectionImage } from '$lib/data/wordpress-collection';
	let {
		attributes: a,
		items,
		editing = false,
		assetBaseUrl = ''
	}: {
		attributes: MixedCollection;
		items: CollectionItem[];
		editing?: boolean;
		assetBaseUrl?: string;
	} = $props();
	let failedImages = $state<Record<string, string>>({});
	const labels = { events: 'Event', jobs: 'Job', funding: 'Funding' };
</script>

<section
	class="kb-collection"
	data-layout={a.layout}
	data-tone={a.tone}
	data-density={a.density}
	style:--kb-columns={a.layout === 'featured' ? Math.max(2, a.columns) : a.columns}
>
	<header>
		{#if a.heading}<h2>{a.heading}</h2>{/if}
		{#if a.description}<p>{a.description}</p>{/if}
	</header>
	<div class="kb-collection-items">
		{#each items as item (item.id)}
			{@const image = collectionImage(item.imageUrl, assetBaseUrl)}
			<article>
				{#if a.showImage && item.imageUrl && failedImages[item.id] !== item.imageUrl}
					<img
						src={image}
						alt=""
						loading="lazy"
						draggable="false"
						style:object-position="{a.imagePositionX * 100}% {a.imagePositionY * 100}%"
						onerror={() => {
							failedImages[item.id] = item.imageUrl;
						}}
					/>
				{/if}
				<div class="kb-collection-copy">
					<p class="kb-collection-kind">{labels[item.kind]}{item.featured ? ' · Featured' : ''}</p>
					<h3>
						<a
							href={'/' + item.kind + '/' + encodeURIComponent(item.slug)}
							tabindex={editing ? -1 : undefined}
							onclick={(event) => {
								if (editing) event.preventDefault();
							}}>{item.title}</a
						>
					</h3>
					{#if a.showOrganization && item.organization}<p class="kb-collection-meta">
							{item.organization}
						</p>{/if}
					{#if a.showDate}<p class="kb-collection-meta">{collectionDate(item)}</p>{/if}
					{#if a.showExcerpt && item.excerpt}<p class="kb-collection-excerpt">
							{item.excerpt}
						</p>{/if}
				</div>
			</article>
		{/each}
	</div>
</section>

<style>
	.kb-collection {
		container-type: inline-size;
		box-sizing: border-box;
		padding: var(--kb-section-padding, 32px) clamp(16px, 3.3vw, 40px);
		background: var(--background);
		color: var(--foreground);
		font: 400 var(--kb-body-size, 16px)/1.5 var(--font-sans);
		border-bottom: 1px solid var(--border);
	}
	.kb-collection[data-tone='muted'] {
		background: var(--muted);
	}
	.kb-collection[data-tone='brand'] {
		background: var(--primary);
		color: var(--primary-foreground);
	}
	header {
		margin-bottom: var(--kb-gap, 20px);
	}
	h2 {
		font: 700 var(--kb-heading-size, 28px)/1.2 var(--font-display);
		margin: 0;
		color: inherit;
	}
	header p {
		margin: 8px 0 0;
		max-width: 70ch;
	}
	.kb-collection-items {
		display: grid;
		grid-template-columns: repeat(var(--kb-columns), minmax(0, 1fr));
		gap: var(--kb-gap, 20px);
	}
	article {
		min-width: 0;
		position: relative;
		overflow: hidden;
		background: var(--card);
		color: var(--foreground);
		border: 1px solid var(--border);
		border-radius: var(--radius, 6px);
		box-shadow: var(--kb-card-shadow, 0 2px 8px rgb(0 0 0 / 6%));
		display: flex;
		flex-direction: column;
	}
	article img {
		width: 100%;
		height: 180px;
		object-fit: cover;
		flex-shrink: 0;
	}
	.kb-collection-copy {
		padding: 20px;
	}
	.kb-collection-kind {
		font: 700 11px/1.5 var(--font-sans);
		letter-spacing: 0.09em;
		text-transform: uppercase;
		color: var(--primary);
		margin: 0 0 8px;
	}
	h3 {
		font: 700 22px/1.2 var(--font-display);
		margin: 0 0 12px;
		color: inherit;
	}
	a {
		color: inherit;
		text-decoration: none;
	}
	a:hover {
		text-decoration: underline;
		text-underline-offset: 3px;
	}
	a:focus-visible {
		outline: 2px solid var(--primary);
		outline-offset: 4px;
	}
	.kb-collection-meta {
		font-size: 13px;
		color: var(--muted-foreground);
		margin: 4px 0;
	}
	.kb-collection-excerpt {
		font-size: 14px;
		margin: 12px 0 0;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		overflow: hidden;
	}
	[data-density='compact'] .kb-collection-copy {
		padding: 12px;
	}
	[data-density='spacious'] .kb-collection-copy {
		padding: 28px;
	}
	[data-layout='rows'] .kb-collection-items {
		grid-template-columns: 1fr;
	}
	[data-layout='rows'] article {
		flex-direction: row;
		align-items: center;
	}
	[data-layout='rows'] article img {
		width: 120px;
		height: 120px;
		margin: 12px;
		border-radius: var(--radius);
	}
	[data-layout='rows'] h3 {
		font-size: 20px;
		margin-bottom: 6px;
	}
	[data-layout='rows'] .kb-collection-excerpt {
		-webkit-line-clamp: 1;
	}
	[data-layout='featured'] article:first-child {
		grid-column: span 2;
		grid-row: span 2;
	}
	[data-layout='featured'] article:first-child img {
		height: 300px;
	}
	[data-layout='featured'] article:first-child h3 {
		font-size: 32px;
	}
	[data-layout='split'] .kb-collection-items {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}
	[data-layout='split'] article {
		flex-direction: row;
	}
	[data-layout='split'] article img {
		width: 40%;
		height: auto;
		min-height: 220px;
	}
	[data-layout='tiles'] article {
		min-height: 320px;
		justify-content: flex-end;
		background: var(--primary);
		color: var(--primary-foreground);
	}
	[data-layout='tiles'] article img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	[data-layout='tiles'] .kb-collection-copy {
		position: relative;
		background: linear-gradient(transparent, rgb(0 0 0 / 85%));
		padding-top: 100px;
		color: #fff;
	}
	[data-layout='tiles'] .kb-collection-kind,
	[data-layout='tiles'] .kb-collection-meta {
		color: inherit;
	}
	@container (max-width: 760px) {
		.kb-collection-items {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		[data-layout='split'] .kb-collection-items {
			grid-template-columns: 1fr;
		}
	}
	@container (max-width: 480px) {
		.kb-collection-items {
			grid-template-columns: 1fr;
		}
		[data-layout='featured'] article:first-child {
			grid-column: auto;
			grid-row: auto;
		}
		[data-layout='rows'] article img {
			width: 80px;
			height: 100px;
			margin: 8px;
		}
		[data-layout='split'] article {
			flex-direction: column;
		}
		[data-layout='split'] article img {
			width: 100%;
			height: 180px;
			min-height: 0;
		}
	}
</style>
