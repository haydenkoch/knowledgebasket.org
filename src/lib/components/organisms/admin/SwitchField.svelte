<script lang="ts">
	import { Switch } from '$lib/components/ui/switch/index.js';
	import { notifyForm } from './editor-support';

	let {
		name,
		label,
		checked = $bindable(false),
		hint
	}: { name: string; label: string; checked?: boolean; hint?: string } = $props();
	let root: HTMLDivElement;
</script>

<div
	bind:this={root}
	data-switch
	data-label={label}
	class="flex min-h-9 items-center justify-between gap-3"
>
	<div class="min-w-0 text-sm">
		<label for={name} class="font-medium">{label}</label>
		{#if hint}<p id="{name}-hint" class="text-xs text-[var(--mid)]">{hint}</p>{/if}
	</div>
	<Switch
		id={name}
		{name}
		value="on"
		bind:checked
		aria-describedby={hint ? name + '-hint' : undefined}
		onCheckedChange={() => notifyForm(root.querySelector('input'))}
	/>
</div>
