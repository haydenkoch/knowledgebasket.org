<script lang="ts">
	import Plus from '@lucide/svelte/icons/plus';
	import { tick } from 'svelte';
	import RichTextEditor from '$lib/components/molecules/RichTextEditor.svelte';

	/** Secondary text that takes no room until it is used. */
	let {
		name,
		label,
		value = $bindable(),
		placeholder
	}: { name: string; label: string; value?: string | null; placeholder: string } = $props();
	let used = $state(false);
	let root: HTMLDivElement;
	// Clearing the text leaves the editor open; only an unused one is folded away.
	const shown = $derived(used || Boolean(value));
	$effect(() => {
		if (value) used = true;
	});
	async function add() {
		used = true;
		await tick();
		// The editor swaps in after it mounts.
		await tick();
		root.querySelector<HTMLElement>('[role=textbox],textarea:not([hidden])')?.focus();
	}
</script>

<div bind:this={root} data-label={label}>
	{#if shown}
		<h2 class="mt-6 mb-1 flex min-h-8 items-center text-base font-semibold sm:w-fit">{label}</h2>
		<RichTextEditor
			{name}
			bind:value={() => value ?? '', (next) => (value = next)}
			mode="staff"
			minHeight="5rem"
			quiet
			{placeholder}
		/>
	{:else}
		<input type="hidden" id={name} {name} value="" />
		<button
			type="button"
			class="flex min-h-9 items-center gap-1.5 rounded-md pr-2 text-sm font-medium text-[var(--mid)] hover:text-foreground"
			onclick={add}><Plus aria-hidden="true" class="size-4" />Add {label.toLowerCase()}</button
		>
	{/if}
</div>
