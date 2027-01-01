<script lang="ts">
	import SeoHead from '$lib/components/SeoHead.svelte';
	import { buildOgImagePath } from '$lib/seo/metadata';

	let { data } = $props();
	const origin = $derived((data.seoOrigin ?? '') as string);
</script>

<SeoHead
	{origin}
	pathname="/open-source"
	title="Open Source Thanks | Knowledge Basket"
	description="A living thank-you page for the open source libraries and tools that help power Knowledge Basket."
	ogImage={buildOgImagePath({
		title: 'Open Source Thanks',
		eyebrow: 'Built on the work of others',
		theme: 'open-source',
		meta: `${data.openSource.totalDirectPackages} packages powering Knowledge Basket`
	})}
	ogImageAlt="Knowledge Basket open source social preview"
	breadcrumbItems={[
		{ name: 'Knowledge Basket', pathname: '/' },
		{ name: 'Open Source', pathname: '/open-source' }
	]}
/>

<article>
	<header class="kb-page-hero">
		<div class="kb-page-column">
			<h1>Built on the work of others</h1>
			<p>
				Knowledge Basket depends on {data.openSource.totalDirectPackages} open source packages. This page
				exists to say thank you. Each name links to its repository.
			</p>
		</div>
	</header>

	<div class="kb-page-body">
		<div class="kb-page-column">
			{#each data.openSource.groups as group (group.title)}
				<section class="kb-page-section">
					<h2 class="kb-detail-heading">{group.title}</h2>
					<p class="prose">{group.description}</p>
					<ul class="oss-list">
						{#each group.packages as pkg (pkg.name)}
							<li>
								<a
									href={pkg.repositoryUrl ?? pkg.homepage ?? pkg.npmUrl}
									target="_blank"
									rel="noreferrer">{pkg.name}</a
								>
							</li>
						{/each}
					</ul>
				</section>
			{/each}
		</div>
	</div>
</article>

<style>
	.oss-list {
		margin: 1rem 0 0;
		padding: 0;
		column-gap: 2rem;
		list-style: none;
	}
	.oss-list li {
		break-inside: avoid;
	}
	.oss-list a {
		display: inline-block;
		padding: 0.25rem 0;
		color: var(--navy);
		font-size: 0.9375rem;
		line-height: 1.4;
		overflow-wrap: anywhere;
		text-decoration: none;
	}
	.oss-list a:hover {
		color: var(--link);
	}
	@media (min-width: 480px) {
		.oss-list {
			columns: 2;
		}
	}
	@media (min-width: 768px) {
		.oss-list {
			columns: 3;
		}
	}
</style>
