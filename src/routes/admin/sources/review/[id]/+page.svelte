<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { afterNavigate, goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import ImportReview from '$lib/components/organisms/admin/ImportReview.svelte';
	import { keepFocus } from '$lib/components/organisms/admin/editor-support';
	import { openDecided } from '$lib/admin/review';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	/** The list this import was opened from, as it was filtered. */
	let list = resolve('/admin/sources/review');
	afterNavigate(({ from }) => {
		const path = from?.url.pathname;
		if (path === resolve('/admin') || path === resolve('/admin/sources/review'))
			list = path + from?.url.search;
	});
</script>

<div class="-mb-6 max-w-2xl pt-3">
	{#if !data.schemaHealth.ok}<p role="alert" class="mb-3 text-sm text-destructive">
			{data.schemaHealth.message}
		</p>{/if}
	{#key data.review.entry.id}
		<ImportReview
			entry={data.review.entry}
			detail={data.review}
			onsaved={async (message) => {
				const href = resolve('/admin/sources/review/[id]', { id: data.review.entry.id });
				await goto(list);
				toast.success(message, {
					position: 'top-center',
					action: { label: 'Open', onClick: () => openDecided(href) }
				});
				void keepFocus(() => document.getElementById('review-title'));
			}}
		/>
	{/key}
</div>
