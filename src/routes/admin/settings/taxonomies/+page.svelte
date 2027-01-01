<script lang="ts">
	import { lostText } from '$lib/components/organisms/admin/editor-support';
	import { enhance } from '$app/forms';
	import { toast } from 'svelte-sonner';
	import Plus from '@lucide/svelte/icons/plus';
	import X from '@lucide/svelte/icons/x';
	import AdminPageHeader from '$lib/components/organisms/admin/AdminPageHeader.svelte';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Dialog from '$lib/components/ui/dialog/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import {
		eventAudienceOptions,
		eventCostOptions,
		eventTypeTags,
		fundingTypeOptions,
		geographyOptions,
		jobSectorOptions,
		redPagesServiceTypeOptions,
		toolboxCategoryOptions
	} from '$lib/data/formSchema';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	/* '' is event types, which are stored apart from the other choices. */
	const builtIn: Record<string, readonly { value: string; label: string }[]> = {
		region: geographyOptions,
		audience: eventAudienceOptions,
		cost: eventCostOptions,
		job_sector: jobSectorOptions,
		funding_type: fundingTypeOptions,
		service_type: redPagesServiceTypeOptions,
		toolbox_category: toolboxCategoryOptions
	};
	const groups = $derived([
		{
			key: '',
			title: 'Event types',
			fixed: [...eventTypeTags] as string[],
			added: data.tags.filter((tag) => tag.group !== 'topic')
		},
		...Object.entries(data.optionLabels).map(([key, title]) => ({
			key,
			title,
			fixed: (builtIn[key] ?? []).filter(({ value }) => value).map(({ label }) => label),
			added: data.options.filter((option) => option.key === key)
		}))
	]);
	const topics = $derived(data.tags.filter((tag) => tag.group === 'topic'));

	type Added = { id: string; label: string; value?: string };
	let adding = $state<(typeof groups)[number] | null>(null);
	let removing = $state<{ action: string; item: Added; fromForms: boolean } | null>(null);
	let list: HTMLElement;
	let removed = false;
	let problem = $state('');
	let saving = $state(false);
</script>

<svelte:head><title>Categories | KB Admin</title></svelte:head>

{#snippet removable(action: string, item: Added, fromForms = true)}
	<li class="flex items-start py-1.5">
		<span class="wrap-anywhere"
			>{item.label}{#if item.value && item.value !== item.label}
				({item.value}){/if}</span
		>
		<button
			type="button"
			aria-label="Remove {item.label}"
			class="-my-1.5 grid size-8 shrink-0 place-items-center rounded-md text-[var(--mid)] hover:text-foreground"
			onclick={() => {
				removing = { action, item, fromForms };
			}}><X class="size-3.5" /></button
		>
	</li>
{/snippet}

<div class="max-w-4xl pb-8">
	<AdminPageHeader title="Categories" />
	<div
		bind:this={list}
		tabindex="-1"
		role="group"
		aria-label="Categories"
		class="divide-y border-t outline-none"
	>
		{#each groups as group (group.key)}
			<section
				class="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 py-3 text-sm sm:grid-cols-[10rem_minmax(0,1fr)_auto]"
			>
				<h2 class="py-1 font-semibold">{group.title}</h2>
				<ul
					class="grid grid-cols-2 items-start gap-x-4 max-sm:order-last max-sm:col-span-2 lg:grid-cols-3"
				>
					{#each group.fixed as label (label)}
						<li class="py-1 wrap-anywhere text-[var(--mid)]">{label}</li>
					{/each}
					{#each group.added as item (item.id)}
						{@render removable(group.key ? 'deleteOption' : 'deleteTag', item)}
					{/each}
				</ul>
				<Button
					type="button"
					variant="ghost"
					size="sm"
					aria-label="Add to {group.title}"
					onclick={() => {
						problem = '';
						adding = group;
					}}><Plus />Add</Button
				>
			</section>
		{/each}
		{#if topics.length}
			<section
				class="grid items-start gap-x-4 gap-y-1 py-3 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]"
			>
				<h2 class="py-1 font-semibold">Saved topics</h2>
				<div>
					<ul class="grid grid-cols-2 items-start gap-x-4 lg:grid-cols-3">
						{#each topics as item (item.id)}{@render removable('deleteTag', item, false)}{/each}
					</ul>
					<p class="mt-1 text-[0.8125rem] text-[var(--mid)]">These do not appear in forms.</p>
				</div>
			</section>
		{/if}
	</div>
</div>

<Dialog.Root bind:open={() => !!adding, (open) => !open && (adding = null)}>
	<Dialog.Content class="data-[state=closed]:hidden sm:max-w-md">
		{#if adding}
			<form
				method="POST"
				action={adding.key ? '?/createOption' : '?/createTag'}
				class="grid gap-4"
				use:enhance={({ formData, cancel }) => {
					if (saving) return cancel();
					const label = String(formData.get('value') ?? formData.get('label')).trim();
					const same = [
						...(adding?.fixed ?? []),
						...(adding?.added ?? []).map((item) => item.label)
					];
					if (same.some((entry) => entry.toLowerCase() === label.toLowerCase())) {
						problem = `“${label}” is already on this list.`;
						return cancel();
					}
					saving = true;
					problem = '';
					return async ({ result, update }) => {
						saving = false;
						if (result.type === 'success') {
							await update();
							adding = null;
							toast.success(`${label} added`);
						} else
							problem =
								result.type === 'failure'
									? String(result.data?.error ?? 'That did not work. Try again.')
									: result.type === 'error'
										? lostText(result)
										: '';
					};
				}}
			>
				<Dialog.Header>
					<Dialog.Title>Add to {adding.title.toLowerCase()}</Dialog.Title>
					<Dialog.Description
						>Staff and visitors can pick it on their forms right away.</Dialog.Description
					>
				</Dialog.Header>
				{#if adding.key}<input type="hidden" name="key" value={adding.key} />{/if}
				<div class="space-y-1">
					<Label for="new-choice">New choice</Label>
					<Input id="new-choice" name={adding.key ? 'value' : 'label'} required />
				</div>
				{#if problem}<p role="alert" class="text-sm text-destructive">{problem}</p>{/if}
				<Dialog.Footer>
					<Button type="button" variant="outline" onclick={() => (adding = null)}>Cancel</Button>
					<Button type="submit" aria-disabled={saving}>Add</Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>

<AlertDialog.Root bind:open={() => !!removing, (open) => !open && (removing = null)}>
	<AlertDialog.Content
		busy={saving}
		onCloseAutoFocus={(event) => {
			// The button that opened this is gone with its choice.
			if (!removed) return;
			removed = false;
			event.preventDefault();
			list.focus({ preventScroll: true });
		}}
	>
		<AlertDialog.Header>
			<AlertDialog.Title>Remove “{removing?.item.label}”?</AlertDialog.Title>
			<AlertDialog.Description
				>{removing?.fromForms ? 'It can no longer be picked on forms. ' : ''}Listings that already
				use it keep it.</AlertDialog.Description
			>
		</AlertDialog.Header>
		<form
			method="POST"
			action="?/{removing?.action}"
			use:enhance={({ cancel }) => {
				if (saving) return cancel();
				saving = true;
				const label = removing?.item.label;
				return async ({ result, update }) => {
					if (result.type !== 'error') await update();
					saving = false;
					removed = result.type === 'success';
					removing = null;
					if (result.type === 'success') toast.success(`${label} removed`);
					else
						toast.error(
							result.type === 'error' ? lostText(result) : 'That was not removed. Try again.'
						);
				};
			}}
		>
			<input type="hidden" name="id" value={removing?.item.id} />
			<AlertDialog.Footer>
				<AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
				<Button type="submit" variant="destructive" aria-disabled={saving}>Remove</Button>
			</AlertDialog.Footer>
		</form>
	</AlertDialog.Content>
</AlertDialog.Root>
