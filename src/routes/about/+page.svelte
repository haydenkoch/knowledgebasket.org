<script lang="ts">
	import SeoHead from '$lib/components/SeoHead.svelte';
	import { legalConfig } from '$lib/legal/config';
	import { buildOgImagePath } from '$lib/seo/metadata';

	let { data } = $props();
	const origin = $derived((data.seoOrigin ?? '') as string);

	const coils: {
		title: string;
		description: string;
		href: string;
	}[] = [
		{
			title: 'Events',
			description: 'Gatherings, workshops, conferences, and cultural moments worth showing up for.',
			href: '/events'
		},
		{
			title: 'Funding',
			description:
				'Grants, contracts, and fellowships supporting Indigenous communities and organizations.',
			href: '/funding'
		},
		{
			title: 'Red Pages',
			description: 'Organizations, businesses, and community resources in a friendlier directory.',
			href: '/red-pages'
		},
		{
			title: 'Jobs',
			description: 'Work opportunities organized to help people find the right fit.',
			href: '/jobs'
		},
		{
			title: 'Toolbox',
			description:
				'Practical resources, guides, and materials gathered into a usable knowledge base.',
			href: '/toolbox'
		}
	];
</script>

<SeoHead
	{origin}
	pathname="/about"
	title="About Knowledge Basket"
	description="Knowledge Basket brings events, opportunities, jobs, directory listings, and practical resources into one warmer, easier-to-use community product."
	ogImage={buildOgImagePath({
		title: 'About Knowledge Basket',
		eyebrow: 'A warmer way to explore community knowledge',
		theme: 'about',
		meta: 'About the product, its purpose, and what lives here'
	})}
	ogImageAlt="Knowledge Basket about page social preview"
	breadcrumbItems={[
		{ name: 'Knowledge Basket', pathname: '/' },
		{ name: 'About', pathname: '/about' }
	]}
/>

<article>
	<header class="kb-page-hero">
		<div class="kb-page-column">
			<h1>A warmer way to explore community knowledge</h1>
			<p>
				Knowledge Basket brings together events, funding, jobs, a business directory, and practical
				resources in one place. It makes it easier to find what is happening, what is available, and
				who is doing meaningful work across the community.
			</p>
			<p class="kb-page-hero__note">Operated by {legalConfig.operatorName}</p>
		</div>
	</header>

	<div class="kb-page-body">
		<div class="kb-page-column">
			<section class="kb-page-section">
				<h2 class="kb-detail-heading">What lives here</h2>
				<ul class="about-list">
					{#each coils as coil (coil.href)}
						<li>
							<a href={coil.href} class="kb-text-link">{coil.title}</a>
							<p>{coil.description}</p>
						</li>
					{/each}
				</ul>
			</section>

			<section class="kb-page-section">
				<h2 class="kb-detail-heading">How submissions work</h2>
				<p class="prose">
					Community members can submit events, funding, jobs, businesses, and resources. Staff
					review every submission before it appears publicly, and may edit it for clarity,
					formatting, or policy compliance.
				</p>
			</section>

			<section class="kb-page-section">
				<h2 class="kb-detail-heading">Acknowledgment</h2>
				<p class="prose">
					Knowledge Basket was inspired in part by
					<a href="https://ipcaknowledgebasket.ca/" target="_blank" rel="noreferrer"
						>IPCA Knowledge Basket</a
					>. We are grateful for the example their work set and want to thank their team for helping
					show what a community-centered knowledge basket can look like online.
				</p>
			</section>

			<section class="kb-page-section">
				<h2 class="kb-detail-heading">Support and policies</h2>
				<ul class="about-list">
					<li>
						<a href="/support" class="kb-text-link">Support</a>
						<p>Help with your account, a submission, or a problem on the site.</p>
					</li>
					<li>
						<span>
							<a href="/privacy" class="kb-text-link">Privacy</a>,
							<a href="/terms" class="kb-text-link">terms</a>, and
							<a href="/cookies" class="kb-text-link">cookies</a>
						</span>
						<p>Your privacy rights, cookie choices, and the terms for using the site.</p>
					</li>
					<li>
						<a href="/open-source" class="kb-text-link">Open source</a>
						<p>The software Knowledge Basket is built with, and a thank-you to its makers.</p>
					</li>
				</ul>
			</section>
		</div>
	</div>
</article>

<style>
	.about-list {
		margin: 0;
		padding: 0;
		border-top: 1px solid var(--rule);
		list-style: none;
	}
	.about-list li {
		display: grid;
		gap: 0.125rem;
		padding: 0.875rem 0;
		border-bottom: 1px solid var(--rule);
	}
	.about-list li > :first-child {
		justify-self: start;
		color: var(--navy);
		font-weight: 600;
	}
	.about-list p {
		margin: 0;
		color: var(--mid);
		line-height: 1.5;
	}
	@media (min-width: 640px) {
		.about-list li {
			grid-template-columns: 13rem minmax(0, 1fr);
			gap: 1.5rem;
		}
	}
</style>
