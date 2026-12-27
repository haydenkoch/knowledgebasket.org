<script lang="ts">
	import type { Snippet } from 'svelte';

	interface Props {
		title: string;
		/** How many the page lists, shown as `ListToolbar` shows it. */
		count?: number;
		sticky?: boolean;
		description?: string;
		actions?: Snippet;
		meta?: Snippet;
		/** Whether the record on screen is saved. On a phone it sits under the name, so nothing jumps. */
		standing?: string;
		/** What went wrong with the last save. It stays until the next edit. */
		problem?: Snippet;
	}

	let {
		title,
		count,
		sticky = false,
		description,
		actions,
		meta,
		standing,
		problem
	}: Props = $props();
</script>

<header
	data-admin-page-header
	class="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 pt-3 sm:items-start {sticky
		? 'sticky top-12 z-10 border-b bg-white pb-3'
		: ''}"
>
	<div class="min-w-0 flex-auto basis-36 max-sm:contents sm:space-y-1">
		<h1
			title={sticky ? title : undefined}
			class="min-w-0 py-0.5 text-xl leading-7 font-semibold text-[var(--dark)] max-sm:flex-auto max-sm:basis-36 {sticky
				? 'max-sm:truncate sm:line-clamp-2'
				: ''}"
		>
			{title}
			{#if count !== undefined}<span class="text-sm font-normal text-[var(--mid)] tabular-nums"
					>{count}</span
				>{/if}
		</h1>
		{#if description}
			<p class="max-w-prose text-sm text-[var(--mid)] max-sm:order-last max-sm:w-full">
				{description}
			</p>
		{/if}
		{#if meta || standing}<span class="order-last -mt-2 w-full sm:hidden"></span>{/if}
		{#if meta}
			<div
				class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.8125rem] text-[var(--mid)] max-sm:order-last [&_a]:font-medium [&_a]:text-link [&_a:hover]:text-primary"
			>
				{@render meta()}
			</div>
		{/if}
	</div>

	{#if standing}<span
			role="status"
			class="text-sm text-[var(--mid)] max-sm:order-last max-sm:text-[0.8125rem] sm:leading-8"
			>{standing}</span
		>{/if}
	{#if actions}
		<div class="flex max-w-full flex-wrap items-center gap-2">
			{@render actions()}
		</div>
	{/if}
	{@render problem?.()}
</header>
