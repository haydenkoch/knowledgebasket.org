<script lang="ts">
	import { page } from '$app/state';
	import { Button } from '$lib/components/ui/button/index.js';

	interface Props {
		/** Section name, e.g. "Events". */
		section: string;
		href: string;
		notFoundTitle: string;
		backLabel: string;
	}

	let { section, href, notFoundTitle, backLabel }: Props = $props();

	const heading = $derived(page.status === 404 ? notFoundTitle : 'Something went wrong');
	const message = $derived(
		page.status === 404
			? 'It may have been removed, or the link may be typed wrong.'
			: (page.error?.message ?? 'We could not load this page right now. Try again in a moment.')
	);
</script>

<svelte:head>
	<title>{heading} | {section} | Knowledge Basket</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<section class="mx-auto w-full max-w-2xl px-5 py-16 sm:py-24">
	<h1 class="mb-3 font-serif text-3xl leading-tight font-bold text-[var(--navy)]">{heading}</h1>
	<p class="mb-8 text-base leading-relaxed text-[var(--mid)]">{message}</p>
	<div class="flex flex-wrap gap-2">
		<Button {href}>{backLabel}</Button>
		<Button href="/search" variant="outline">Search all sections</Button>
	</div>
</section>
