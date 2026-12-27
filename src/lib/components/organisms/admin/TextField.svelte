<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';
	import { getContext, untrack } from 'svelte';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';

	import { notifyForm, webAddress } from './editor-support';

	let {
		name,
		label,
		value,
		type = 'text',
		rows,
		hint,
		required = false,
		hidden = false,
		placeholder,
		suggest = '',
		...rest
	}: {
		name: string;
		label: string;
		value?: string | number | null;
		type?: 'text' | 'url' | 'email' | 'tel' | 'number' | 'datetime-local';
		/** Set for a text area. */
		rows?: number;
		hint?: string;
		required?: boolean;
		/** Out of sight, but still sent, so switching a choice never clears it. */
		hidden?: boolean;
		placeholder?: string;
		/** Fills the field when this changes, unless something else was typed. */
		suggest?: string;
	} & Pick<HTMLInputAttributes, 'oninput' | 'min' | 'max' | 'step' | 'autocomplete'> = $props();
	/** Saving a draft or taking a live listing down never waits for a missing detail. */
	const canWait = getContext<(() => boolean) | undefined>('editor-can-wait');
	const enforced = $derived(required && !canWait?.());
	let input = $state<HTMLInputElement | null>(null);
	let suggested = untrack(() => suggest);
	$effect(() => {
		if (!input || suggest === suggested) return;
		if (!input.value.trim() || input.value === suggested) {
			input.value = suggest;
			void notifyForm(input);
		}
		suggested = suggest;
	});
	const described = $derived(hint ? name + '-hint' : undefined);
</script>

<div {hidden} data-label={label} class="min-w-0 space-y-1">
	<div class="flex items-baseline justify-between gap-2">
		<Label for={name}>{label}</Label>
		{#if required}<span aria-hidden="true" class="text-xs leading-none text-[var(--mid)]"
				>Required</span
			>{/if}
	</div>
	{#if rows}
		<Textarea
			id={name}
			{name}
			{rows}
			required={enforced}
			{placeholder}
			value={value ?? ''}
			data-stored={value ?? ''}
			aria-describedby={described}
		/>
	{:else}
		<Input
			bind:ref={input}
			id={name}
			{name}
			{type}
			required={enforced}
			{placeholder}
			pattern={type === 'url' ? '\\s*[Hh][Tt][Tt][Pp][Ss]?://.+' : undefined}
			title={type === 'url' ? 'Start the link with https://' : undefined}
			value={value ?? ''}
			data-stored={value ?? ''}
			aria-describedby={described}
			onchange={type === 'url'
				? (event) => (event.currentTarget.value = webAddress(event.currentTarget.value))
				: undefined}
			{...rest}
		/>
	{/if}
	{#if hint}<p id={described} class="text-xs text-[var(--mid)]">{hint}</p>{/if}
</div>
