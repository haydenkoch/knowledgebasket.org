<script lang="ts">
	import { keepFocus, lostText, webAddress } from '$lib/components/organisms/admin/editor-support';
	import { SvelteSet } from 'svelte/reactivity';
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import type { EventItem } from '$lib/data/kb';
	import { toast } from 'svelte-sonner';
	import FileUp from '@lucide/svelte/icons/file-up';
	import AdminPageHeader from '$lib/components/organisms/admin/AdminPageHeader.svelte';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Checkbox } from '$lib/components/ui/checkbox/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import { formatDateTime, shortDate } from '$lib/admin/labels.js';
	import { siteTimeToDate } from '$lib/utils/deadline';

	let { form } = $props();

	let busy = $state('');
	let again = $state(false);
	let fileForm = $state<HTMLFormElement>();

	// An error while importing keeps the events that were found.
	type Found = { events: EventItem[]; from: string };
	let found = $state<Found | null>(null);
	const skipped = new SvelteSet<number>();
	const step = $derived(again ? 1 : form?.success ? 3 : found ? 2 : 1);
	const chosen = $derived((found?.events.length ?? 0) - skipped.size);
	const steps = ['Choose', 'Check', 'Done'];

	const count = (n: number) => `${n} ${n === 1 ? 'event' : 'events'}`;
	/** A timed event comes as a day and clock on the site's own clock; an all-day one as a day. */
	function when(value?: string) {
		if (!value) return 'No date';
		return value.includes('T') ? formatDateTime(siteTimeToDate(value)) : shortDate(value);
	}
	const submit =
		(name: string): SubmitFunction =>
		({ cancel }) => {
			if (busy) return cancel();
			busy = name;
			return async ({ result, update }) => {
				busy = '';
				if (result.type === 'error') {
					// Stay here, so the address and the chosen events are kept.
					toast.error(
						result.status === 401
							? lostText(result)
							: 'Could not reach the server. Check Events before trying again.'
					);
					return;
				}
				again = false;
				if (result.type === 'success') {
					skipped.clear();
					found = result.data?.events
						? { events: result.data.events, from: String(result.data.from) }
						: null;
				}
				await update({ reset: result.type === 'success' });
				void keepFocus();
			};
		};
	function restart() {
		found = null;
		again = true;
	}
</script>

<div class="max-w-3xl space-y-4">
	<AdminPageHeader title="Import a calendar" />

	<ol class="flex flex-wrap gap-x-5 gap-y-1 text-[0.8125rem] text-[var(--mid)]">
		{#each steps as label, i (label)}
			<li
				aria-current={step === i + 1 ? 'step' : undefined}
				class="flex items-center gap-1.5 aria-[current=step]:font-medium aria-[current=step]:text-[var(--dark)]"
			>
				<span
					class={[
						'grid size-5 place-items-center rounded-full text-xs tabular-nums',
						step === i + 1 ? 'bg-primary text-primary-foreground' : 'bg-muted'
					]}>{i + 1}</span
				>{label}
			</li>
		{/each}
	</ol>

	{#if form?.error && !again}<p role="alert" class="text-sm text-destructive">{form.error}</p>{/if}

	{#if step === 1}
		<form method="POST" action="?/preview" use:enhance={submit('address')} class="space-y-1.5">
			<Label for="calendar-url">Calendar address</Label>
			<div class="flex gap-2">
				<Input
					id="calendar-url"
					name="url"
					type="url"
					required
					aria-describedby="calendar-url-hint"
					value={form?.url ?? ''}
					onchange={(event) => (event.currentTarget.value = webAddress(event.currentTarget.value))}
					class="min-w-0 flex-1"
				/>
				<Button type="submit" class="h-9" aria-disabled={Boolean(busy)}
					>{busy === 'address' ? 'Looking…' : 'Find events'}</Button
				>
			</div>
			<p id="calendar-url-hint" class="text-xs text-[var(--mid)]">It often ends in .ics</p>
		</form>
		<form
			bind:this={fileForm}
			method="POST"
			action="?/preview"
			enctype="multipart/form-data"
			use:enhance={submit('file')}
			class="flex flex-wrap items-center gap-3 text-sm text-[var(--mid)]"
		>
			<span>Or use a file saved from Google, Apple or Outlook</span>
			<label
				class="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-3 font-medium text-[var(--dark)] focus-within:outline-2 focus-within:outline-ring hover:bg-accent"
			>
				<FileUp aria-hidden="true" class="size-4" />{busy === 'file' ? 'Reading…' : 'Choose a file'}
				<input
					class="sr-only"
					type="file"
					name="file"
					accept=".ics,text/calendar"
					onchange={(e) => e.currentTarget.files?.length && fileForm?.requestSubmit()}
				/>
			</label>
			<noscript><Button type="submit" size="sm">Read file</Button></noscript>
		</form>
	{:else if step === 2 && found}
		{#if found.events.length}
			<form method="POST" action="?/import" use:enhance={submit('import')} class="space-y-3">
				<input type="hidden" name="events" value={JSON.stringify(found.events)} />
				<div class="flex flex-wrap items-center gap-2">
					<p class="mr-auto min-w-0 truncate text-sm" title={found.from}>
						{count(found.events.length)} found
					</p>
					<Button type="button" variant="ghost" size="sm" onclick={restart}>Start over</Button>
					<Button
						type="submit"
						size="sm"
						disabled={!chosen}
						aria-disabled={!chosen || Boolean(busy)}
						>{busy ? 'Importing…' : `Import ${count(chosen)}`}</Button
					>
				</div>
				<ul class="divide-y border-y text-sm">
					<li>
						<Label
							class="flex h-9 cursor-pointer items-center gap-3 px-2 font-normal text-[var(--mid)]"
						>
							<Checkbox
								checked={!skipped.size}
								indeterminate={skipped.size > 0 && chosen > 0}
								onCheckedChange={(on) => {
									skipped.clear();
									if (!on) found?.events.forEach((_, i) => skipped.add(i));
								}}
							/>All events
						</Label>
					</li>
					{#each found.events as event, i (event.id)}
						<li>
							<Label
								class="flex min-h-12 cursor-pointer items-center gap-3 px-2 py-1.5 leading-normal font-normal hover:bg-[var(--color-granite-50)]"
							>
								<Checkbox
									name="selected"
									value={String(i)}
									checked={!skipped.has(i)}
									onCheckedChange={(on) => (on ? skipped.delete(i) : skipped.add(i))}
								/>
								<span class="min-w-0 flex-1">
									<span class="block truncate font-medium" title={event.title}>{event.title}</span>
									<span class="flex gap-3 text-[0.8125rem] text-[var(--mid)]">
										<span class="shrink-0">{when(event.startDate)}</span>
										{#if event.location}<span class="truncate">{event.location}</span>{/if}
									</span>
								</span>
							</Label>
						</li>
					{/each}
				</ul>
			</form>
		{:else}
			<p class="py-6 text-sm">There are no upcoming events in this calendar.</p>
			<Button variant="outline" size="sm" onclick={restart}>Try another calendar</Button>
		{/if}
	{:else if form?.success}
		<div class="space-y-3 text-sm" role="status">
			<p class="font-medium">{count(form.imported ?? 0)} imported and waiting for review.</p>
			{#if form.missed?.length}
				<div>
					<p>These could not be added. Add them by hand:</p>
					<ul class="mt-1 list-disc pl-5">
						{#each form.missed as title, i (i)}<li>{title}</li>{/each}
					</ul>
				</div>
			{/if}
		</div>
		<div class="flex gap-2">
			<Button size="sm" href="/admin/events?status=pending">Review events</Button>
			<Button size="sm" variant="outline" onclick={restart}>Import another</Button>
		</div>
	{/if}
</div>
