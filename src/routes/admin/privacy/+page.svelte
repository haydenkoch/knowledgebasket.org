<script lang="ts">
	import { resolve } from '$app/paths';
	import { enhance } from '$app/forms';
	import type { PageProps } from './$types';
	let { data, form }: PageProps = $props();
	let saving = $state(false);
</script>

<svelte:head><title>Privacy requests | Knowledge Basket</title></svelte:head>

<div class="mx-auto max-w-2xl space-y-5 py-6">
	<a href={resolve('/admin')} class="text-sm text-primary underline">Work queue</a>
	<h1 class="font-display text-3xl font-bold">Privacy requests</h1>
	{#if form?.error}<p role="alert" class="text-destructive">{form.error}</p>
	{:else if form?.success}<p role="status">Response saved to the requester’s account.</p>{/if}
	{#each data.requests as item (item.id)}
		<form
			method="POST"
			action="?/resolve"
			class="space-y-3 border-t py-5 [overflow-wrap:anywhere]"
			use:enhance={({ cancel }) => {
				if (saving) return cancel();
				saving = true;
				return async ({ update }) => {
					try {
						await update();
					} finally {
						saving = false;
					}
				};
			}}
		>
			<input type="hidden" name="id" value={item.id} />
			<p class="text-sm text-muted-foreground">
				{item.type === 'remove_content'
					? 'Removal'
					: item.type === 'correct_content'
						? 'Correction'
						: 'Marketing opt-out'} · {new Date(item.requestedAt).toLocaleDateString('en-US', {
					timeZone: 'America/Los_Angeles'
				})}
			</p>
			<h2 class="text-lg font-semibold">{item.subject}</h2>
			{#if item.url}<p class="text-sm">{item.url}</p>{/if}
			<p class="whitespace-pre-wrap">{item.message}</p>
			<label class="block"
				>Response visible to the requester
				<textarea
					name="response"
					maxlength="2000"
					required
					rows="3"
					class="mt-1 block w-full rounded-md border p-2"
				></textarea>
			</label>
			<p class="text-sm text-muted-foreground">
				Make any changes to the listing before marking this complete.
			</p>
			<div class="flex flex-wrap gap-2">
				<select
					class="rounded-md border bg-background p-2"
					name="status"
					required
					aria-label="Outcome"
				>
					<option value="">Choose outcome</option>
					<option value="fulfilled">Completed</option>
					<option value="declined">Declined</option>
				</select>
				<button
					disabled={saving}
					class="rounded-md bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50"
					>Save response</button
				>
			</div>
		</form>
	{:else}
		<p>No open privacy requests.</p>
	{/each}
</div>
