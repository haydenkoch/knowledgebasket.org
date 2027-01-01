<script lang="ts">
	import type { Snippet } from 'svelte';
	import { LEGAL_LAST_UPDATED_DATE } from '$lib/legal/config';
	import { legalNavLinks } from '$lib/legal/config';
	import { page } from '$app/stores';

	interface Props {
		title: string;
		description: string;
		lastUpdated?: string;
		children?: Snippet;
	}

	let { title, description, lastUpdated = LEGAL_LAST_UPDATED_DATE, children }: Props = $props();

	const pathname = $derived($page.url.pathname);
</script>

<article>
	<header class="kb-page-hero">
		<div class="kb-page-column">
			<h1>{title}</h1>
			<p>{description}</p>
			<p class="kb-page-hero__note">Last updated {lastUpdated}</p>
		</div>
	</header>

	<nav class="legal-nav" aria-label="Support and policy pages">
		<div class="kb-page-column legal-nav__links">
			{#each legalNavLinks as link (link.href)}
				<a href={link.href} aria-current={pathname === link.href ? 'page' : undefined}>
					{link.label}
				</a>
			{/each}
		</div>
	</nav>

	<div class="kb-page-body">
		<div class="kb-page-column">
			<div class="prose legal-prose">
				{@render children?.()}
			</div>
		</div>
	</div>
</article>

<style>
	.legal-nav {
		padding: 0 1.25rem;
		overflow-x: auto;
		border-bottom: 1px solid var(--rule);
		background: var(--card);
	}
	.legal-nav__links {
		display: flex;
		gap: 1.5rem;
	}
	.legal-nav a {
		display: flex;
		align-items: center;
		min-height: 2.75rem;
		color: var(--mid);
		font-size: 0.9375rem;
		font-weight: 600;
		text-decoration: none;
		white-space: nowrap;
	}
	.legal-nav a:hover {
		color: var(--navy);
	}
	.legal-nav a[aria-current='page'] {
		color: var(--link);
	}
	@media (min-width: 768px) {
		.legal-nav {
			padding: 0 2rem;
		}
	}
	.legal-prose :global(h2) {
		margin: 2.5rem 0 0.75rem;
		font-family: var(--font-serif);
		font-size: 1.375rem;
		font-weight: 700;
		line-height: 1.3;
		scroll-margin-top: 6rem;
	}
	.legal-prose :global(h2:first-child) {
		margin-top: 0;
	}
</style>
