<script lang="ts">
	import type { Snippet } from 'svelte';
	import Plus from '@lucide/svelte/icons/plus';
	import { tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { enhance } from '$app/forms';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Dialog from '$lib/components/ui/dialog/index.js';
	import { keepFocus, lostText } from './editor-support';
	import { unsavedChanges } from './unsaved-changes.svelte';

	/** The "Add" button on a list and its short form. The action opens the new record when it is done. */
	let {
		noun,
		description,
		action,
		done,
		children
	}: {
		noun: 'organization' | 'venue' | 'source';
		description: string;
		action: string;
		/** What to say once it is added, when there is something left to do. */
		done?: string;
		children: Snippet;
	} = $props();

	let open = $state(false);
	let saving = $state(false);
	let problem = $state('');
	let form = $state<HTMLFormElement>();
	const unsaved = unsavedChanges(
		() => form,
		() => saving
	);
	$effect(() => {
		// Each opening starts with a fresh form.
		void form;
		void unsaved.settle();
	});
	/** Puts the keyboard on the field the message is about, or back on the Add button. */
	async function showProblem(message: string) {
		problem = message;
		saving = false;
		await tick();
		const words = message.toLowerCase();
		const field = [...(form?.querySelectorAll<HTMLElement>('[data-label]') ?? [])].find((entry) =>
			words.includes(entry.dataset.label!.toLowerCase())
		);
		(
			field?.querySelector<HTMLElement>('input:not([type="hidden"]), textarea, button') ??
			form?.querySelector<HTMLElement>('[type="submit"]')
		)?.focus();
	}
	function setOpen(next: boolean) {
		if (!next && (saving || (unsaved.dirty && !confirm(`Close without adding this ${noun}?`))))
			return;
		problem = '';
		open = next;
	}
</script>

<Dialog.Root bind:open={() => open, setOpen}>
	<Dialog.Trigger
		>{#snippet child({ props })}<Button {...props} size="sm" aria-label="Add {noun}"
				><Plus /><span
					>Add <span class={noun === 'organization' ? 'max-sm:hidden' : ''}>{noun}</span></span
				></Button
			>{/snippet}</Dialog.Trigger
	>
	<Dialog.Content class="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
		<Dialog.Header>
			<Dialog.Title>Add {noun}</Dialog.Title>
			<Dialog.Description>{description}</Dialog.Description>
		</Dialog.Header>
		<form
			bind:this={form}
			method="POST"
			{action}
			oninput={unsaved.check}
			onchange={unsaved.check}
			class="space-y-3"
			use:enhance={({ cancel }) => {
				if (saving) return cancel();
				saving = true;
				problem = '';
				return async ({ result, update }) => {
					// A form with an error keeps what was typed.
					if (result.type === 'failure')
						await showProblem(String(result.data?.error ?? 'Check your entries and try again.'));
					else if (result.type === 'error') await showProblem(lostText(result));
					else {
						await unsaved.settle();
						await update({ reset: false });
						const added = `${noun[0].toUpperCase()}${noun.slice(1)} added`;
						toast.success(
							document.getElementById('possible-duplicates')
								? `${added}. Check the possible duplicates below.`
								: (done ?? added)
						);
						void keepFocus();
					}
					saving = false;
				};
			}}
		>
			{@render children()}
			{#if problem}<p role="alert" class="text-sm text-destructive">{problem}</p>{/if}
			<Dialog.Footer>
				<Button type="button" variant="outline" disabled={saving} onclick={() => setOpen(false)}
					>Cancel</Button
				>
				<Button type="submit" aria-disabled={saving}>{saving ? 'Adding…' : `Add ${noun}`}</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
