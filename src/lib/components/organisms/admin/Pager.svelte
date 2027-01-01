<script lang="ts">
	import { page } from '$app/state';
	import { Button } from '$lib/components/ui/button/index.js';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	let {
		total,
		current,
		pageSize,
		param = 'page'
	}: { total: number; current: number; pageSize: number; param?: string } = $props();
	const pages = $derived(Math.max(1, Math.ceil(total / pageSize)));
	const from = $derived(total ? (current - 1) * pageSize + 1 : 0);
	function href(next: number) {
		const url = new URL(page.url);
		url.searchParams.set(param, String(next));
		return url.pathname + url.search;
	}
</script>

{#if pages > 1 || current > 1}
	<nav
		aria-label="Pages"
		class="flex items-center justify-between gap-3 text-[0.8125rem] text-[var(--mid)]"
	>
		<span class="tabular-nums">{from} to {Math.min(total, current * pageSize)} of {total}</span>
		<div class="flex gap-1">
			<Button
				variant="outline"
				size="icon-sm"
				aria-label="Previous page"
				href={href(current - 1)}
				disabled={current <= 1}><ChevronLeft /></Button
			>
			<Button
				variant="outline"
				size="icon-sm"
				aria-label="Next page"
				href={href(current + 1)}
				disabled={current >= pages}><ChevronRight /></Button
			>
		</div>
	</nav>
{/if}
