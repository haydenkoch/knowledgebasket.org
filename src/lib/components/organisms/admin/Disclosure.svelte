<script lang="ts">
	import type { Snippet } from 'svelte';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	let {
		title,
		hint,
		open = $bindable(false),
		children
	}: { title: string; hint?: string; open?: boolean; children: Snippet } = $props();
</script>

<details bind:open class="group/disclosure">
	<summary
		class="flex min-h-9 w-fit cursor-pointer list-none items-center gap-1.5 rounded-md pr-2 text-sm font-medium hover:text-link [&::-webkit-details-marker]:hidden"
	>
		<ChevronRight
			aria-hidden="true"
			class="size-4 shrink-0 text-[var(--mid)] transition-transform group-open/disclosure:rotate-90 motion-reduce:transition-none"
		/>{title}{#if hint}<span class="font-normal text-[var(--mid)]">{hint}</span>{/if}
	</summary>
	<div class="pt-1 pb-3">{@render children()}</div>
</details>
