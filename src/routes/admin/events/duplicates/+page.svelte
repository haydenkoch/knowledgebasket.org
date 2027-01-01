<script lang="ts">
	import { onMount } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { enhance } from '$app/forms';
	import { toast } from 'svelte-sonner';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import * as Empty from '$lib/components/ui/empty/index.js';
	import ListingImage from '$lib/components/organisms/admin/ListingImage.svelte';
	import ListToolbar from '$lib/components/organisms/admin/ListToolbar.svelte';
	import StatusBadge from '$lib/components/organisms/admin/StatusBadge.svelte';
	import { keepFocus, lostText } from '$lib/components/organisms/admin/editor-support';
	import { formatDateTime } from '$lib/admin/labels.js';

	let { data } = $props();
	type Match = (typeof data.groups)[number]['group'][number];

	const facts: { label: string; value: (event: Match) => string }[] = [
		{
			label: 'Date',
			value: (event) => (event.startDate ? formatDateTime(event.startDate) : 'No date')
		},
		{ label: 'Location', value: (event) => event.venueName || event.location || 'No location' },
		{
			label: 'Organization',
			value: (event) => event.organizationName || event.hostOrg || 'No organization'
		},
		{
			label: 'Added',
			value: ({ source }) =>
				source === 'submission'
					? 'Sent in by the public'
					: !source || source === 'admin'
						? 'Added by staff'
						: 'Imported'
		}
	];

	// Kept in this browser only: there is nowhere on the server to record it yet.
	const STORE = 'kb:not-duplicates';
	const dismissed = new SvelteSet<string>();
	const keyOf = (group: Match[]) =>
		group
			.map((event) => event.id)
			.sort()
			.join(',');
	const groups = $derived(data.groups.map(({ group }) => ({ key: keyOf(group), events: group })));
	const shown = $derived(groups.filter(({ key }) => !dismissed.has(key)));

	onMount(() => {
		try {
			for (const key of JSON.parse(localStorage.getItem(STORE) ?? '[]')) dismissed.add(key);
		} catch {
			// Storage is off or unreadable: show every match.
		}
	});
	function remember() {
		// Forget pairs that no longer match, so the list cannot grow without end.
		const known = groups.map(({ key }) => key).filter((key) => dismissed.has(key));
		try {
			localStorage.setItem(STORE, JSON.stringify(known));
		} catch {
			// Storage is off: the choice lasts until the page closes.
		}
	}
	function dismiss(key: string) {
		dismissed.add(key);
		remember();
		void keepFocus();
		toast.success('Marked as different events', {
			action: {
				label: 'Undo',
				onClick: () => {
					dismissed.delete(key);
					remember();
					void keepFocus(() => document.getElementById(key));
				}
			}
		});
	}
	function showAll() {
		dismissed.clear();
		remember();
	}

	/** Keeping a copy that is not public would take the public one off the site. */
	const keepable = (event: Match, group: Match[]) =>
		event.status === 'published' || !group.some(({ status }) => status === 'published');

	let keeper = $state<Match | null>(null);
	let others = $state<Match[]>([]);
	let open = $state(false);
	let saving = $state(false);
	function keep(event: Match, group: Match[]) {
		keeper = event;
		others = group.filter(({ id }) => id !== event.id);
		open = true;
	}
</script>

<div class="space-y-3 pt-0">
	<ListToolbar title="Possible duplicates" count={shown.length} />

	{#if shown.length}
		<ul class="divide-y border-y">
			{#each shown as { key, events } (key)}
				<li class="flex flex-col gap-3 py-5 sm:flex-row sm:items-start">
					<div class="grid min-w-0 flex-1 grid-cols-2 gap-x-4 gap-y-5 sm:gap-x-8">
						{#each events as event (event.id)}
							<article
								class="row-span-3 grid min-w-0 grid-rows-subgrid gap-y-2 text-sm"
								aria-label={event.title}
							>
								<div class="flex items-start gap-3">
									<ListingImage item={event} kind="events" />
									<div class="min-w-0 space-y-1">
										<a
											href="/admin/events/{event.id}"
											class="-mt-1.5 -mb-0.5 block py-1.5 font-medium wrap-anywhere text-[var(--dark)] hover:text-link"
											>{event.title}</a
										>
										<StatusBadge status={event.status} />
									</div>
								</div>
								<dl class="space-y-1 text-[0.8125rem]">
									{#each facts as fact (fact.label)}
										{@const value = fact.value(event)}
										{@const same = events.filter((other) => fact.value(other) === value).length}
										{@const differs = same * 2 <= events.length}
										<div>
											<dt class="sr-only">{fact.label}</dt>
											<dd class="wrap-anywhere text-[var(--mid)]">
												{#if differs}<mark
														class="-mx-1 rounded-sm bg-[var(--color-flicker-100)] box-decoration-clone px-1 font-medium text-[var(--dark)]"
														>{value}</mark
													>{:else}{value}{/if}
											</dd>
										</div>
									{/each}
								</dl>
								{#if keepable(event, events)}<Button
										class="justify-self-start"
										size="sm"
										variant="outline"
										aria-label="Keep this one: {event.title}, {facts[0].value(event)}"
										onclick={() => keep(event, events)}>Keep this one…</Button
									>{:else}<p class="text-[0.8125rem] text-[var(--mid)]">
										Keep the published one to merge this into it.
									</p>{/if}
							</article>
						{/each}
					</div>
					<Button
						class="self-start text-[var(--mid)] max-sm:-ml-3"
						size="sm"
						variant="ghost"
						id={key}
						aria-label="Not duplicates: {events.map(({ title }) => title).join(' and ')}"
						onclick={() => dismiss(key)}>Not duplicates</Button
					>
				</li>
			{/each}
		</ul>
	{:else}
		<Empty.Root>
			<Empty.Header>
				<h2 class="mb-1 text-lg font-semibold">No duplicates to check</h2>
				<Empty.Description
					>Events with a similar title and close dates show up here side by side.</Empty.Description
				>
			</Empty.Header>
			<Empty.Content
				><Button href="/admin/events" variant="outline">All events</Button></Empty.Content
			>
		</Empty.Root>
	{/if}
	{#if shown.length < groups.length}
		<p class="text-[0.8125rem] text-[var(--mid)]">
			{groups.length - shown.length} marked as different on this computer.
			<button type="button" class="font-medium text-link" onclick={showAll}>Show them again</button>
		</p>
	{/if}
</div>

<AlertDialog.Root bind:open>
	<AlertDialog.Content busy={saving}>
		<form
			method="POST"
			action="?/merge"
			use:enhance={({ cancel }) => {
				if (saving) return cancel();
				saving = true;
				const title = keeper?.title;
				return async ({ result, update }) => {
					saving = false;
					open = false;
					if (result.type === 'success') toast.success(`Kept “${title}” and merged the rest`);
					else
						toast.error(
							String(
								(result.type === 'failure' && result.data?.error) ||
									(result.type === 'error'
										? lostText(result)
										: 'Could not confirm the merge. Refresh before trying again.')
							)
						);
					if (result.type !== 'error') await update();
				};
			}}
		>
			<AlertDialog.Header>
				<AlertDialog.Title>Keep “{keeper?.title}”?</AlertDialog.Title>
				<AlertDialog.Description>
					{others.length === 1 ? 'The other event is' : `The other ${others.length} events are`} removed
					for good. Anything missing here, such as a date, picture or place, is filled in from {others.length ===
					1
						? 'it'
						: 'them'} first.
				</AlertDialog.Description>
			</AlertDialog.Header>
			<ul class="my-4 divide-y border-y text-sm">
				{#each others as event (event.id)}
					<li class="flex justify-between gap-3 py-2">
						<span class="min-w-0 truncate">{event.title}</span>
						<span class="shrink-0 text-[var(--mid)]">{facts[0].value(event)}</span>
					</li>
				{/each}
			</ul>
			<input type="hidden" name="keeperId" value={keeper?.id} />
			{#each others as event (event.id)}<input
					type="hidden"
					name="mergeIds"
					value={event.id}
				/>{/each}
			<AlertDialog.Footer>
				<AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
				<Button type="submit" variant="destructive" aria-disabled={saving}
					>{saving ? 'Merging…' : 'Merge events'}</Button
				>
			</AlertDialog.Footer>
		</form>
	</AlertDialog.Content>
</AlertDialog.Root>
