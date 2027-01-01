<script lang="ts">
	import type { ToolboxItem } from '$lib/data/kb';
	import { formatToolboxLabel } from '$lib/toolbox/presentation';
	import { stripHtml } from '$lib/utils/format';

	let { resource }: { resource: ToolboxItem } = $props();

	const mediaType = $derived(formatToolboxLabel(resource.mediaType));
	const category = $derived(formatToolboxLabel(resource.category));
</script>

<a href="/toolbox/{resource.slug ?? resource.id}" class="kb-listing block p-5">
	{#if mediaType || category}
		<p class="kb-listing__facts mb-1.5">
			{#if mediaType}<span class="font-semibold text-[var(--foreground)]">{mediaType}</span>{/if}
			{#if category}<span>{category}</span>{/if}
		</p>
	{/if}
	<h3 class="kb-listing__title">{resource.title}</h3>
	{#if resource.description}
		<p class="kb-listing__excerpt kb-listing__excerpt--short mt-2">
			{stripHtml(resource.description)}
		</p>
	{/if}
</a>
