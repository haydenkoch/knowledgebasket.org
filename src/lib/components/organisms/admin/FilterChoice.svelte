<script lang="ts">
	/** One choice in a Filters list, such as a status, with how many it holds. */
	let {
		label,
		count,
		pressed,
		onclick
	}: { label: string; count?: number; pressed: boolean; onclick: () => void } = $props();
</script>

<button
	type="button"
	aria-pressed={pressed}
	class="flex min-h-8 w-full items-center justify-between rounded px-2 text-left text-sm hover:bg-muted aria-pressed:bg-[var(--color-lakebed-100)] aria-pressed:font-semibold"
	{onclick}
	>{label}{#if count !== undefined}<span class="font-normal text-[var(--mid)] tabular-nums"
			>{count}</span
		>{/if}</button
>
