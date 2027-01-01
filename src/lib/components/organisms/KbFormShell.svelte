<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { CoilKey } from '$lib/data/kb';
	import * as Breadcrumb from '$lib/components/ui/breadcrumb/index.js';
	import { Button } from '$lib/components/ui/button/index.js';

	interface Props {
		coil: CoilKey;
		breadcrumbHref: string;
		breadcrumbLabel: string;
		pageTitle: string;
		pageDescription: string;
		footerContent?: Snippet;
		success?: { heading: string; message: string; backHref: string; backLabel: string } | null;
		children?: Snippet;
	}

	let {
		coil,
		breadcrumbHref,
		breadcrumbLabel,
		pageTitle,
		pageDescription,
		footerContent,
		success = null,
		children
	}: Props = $props();

	const coilAccent: Record<CoilKey, string> = {
		events: 'var(--teal)',
		funding: 'var(--gold)',
		redpages: 'var(--red)',
		jobs: 'var(--forest)',
		toolbox: 'var(--slate)'
	};

	const accent = $derived(coilAccent[coil] ?? 'var(--teal)');
</script>

<div
	class="mx-auto max-w-2xl px-4 pt-8 sm:px-6 sm:pt-12"
	style="--kb-accent: {accent}; padding-bottom: calc(3.5rem + var(--kb-consent-banner-offset, 0px));"
>
	<Breadcrumb.Root class="mb-6">
		<Breadcrumb.List>
			<Breadcrumb.Item>
				<Breadcrumb.Link href={breadcrumbHref}>{breadcrumbLabel}</Breadcrumb.Link>
			</Breadcrumb.Item>
			<Breadcrumb.Separator />
			<Breadcrumb.Item>
				<Breadcrumb.Page>{pageTitle}</Breadcrumb.Page>
			</Breadcrumb.Item>
		</Breadcrumb.List>
	</Breadcrumb.Root>

	{#if success}
		<div class="py-6">
			<h1 class="mb-3 font-serif text-3xl leading-tight font-bold text-[var(--navy)]">
				{success.heading}
			</h1>
			<p class="mb-6 max-w-prose text-base leading-relaxed">{success.message}</p>
			<Button href={success.backHref}>{success.backLabel}</Button>
		</div>
	{:else}
		<header class="border-b border-[var(--rule)] pb-8">
			<h1
				class="mb-3 font-serif text-3xl leading-tight font-bold text-[var(--navy)] sm:text-[2.25rem]"
			>
				{pageTitle}
			</h1>
			<p class="text-base leading-relaxed">{pageDescription}</p>
			<p class="mt-2 text-base leading-relaxed text-[var(--mid)]">
				Staff review each submission. If you’re signed in, you can track yours in your account.
				Fields marked <span class="text-destructive">*</span> are required.
			</p>
		</header>

		<div class="kb-submit-form">
			{@render children?.()}
		</div>

		{#if footerContent}
			<p class="mt-6 text-sm leading-relaxed text-[var(--mid)]">
				{@render footerContent()}
			</p>
		{/if}
	{/if}
</div>

<style>
	.kb-submit-form :global(textarea) {
		display: block;
		line-height: 1.5;
	}
	.kb-submit-form :global(:is(input, textarea)::placeholder),
	.kb-submit-form :global([data-slot='select-trigger'][data-placeholder]) {
		color: var(--color-obsidian-500);
		opacity: 1;
	}
</style>
