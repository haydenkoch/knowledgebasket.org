<script lang="ts">
	import { tick } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { toast } from 'svelte-sonner';
	import Check from '@lucide/svelte/icons/check';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronUp from '@lucide/svelte/icons/chevron-up';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import GripVertical from '@lucide/svelte/icons/grip-vertical';
	import Plus from '@lucide/svelte/icons/plus';
	import X from '@lucide/svelte/icons/x';
	import AdminPageHeader from '$lib/components/organisms/admin/AdminPageHeader.svelte';
	import Disclosure from '$lib/components/organisms/admin/Disclosure.svelte';
	import ListingImage from '$lib/components/organisms/admin/ListingImage.svelte';
	import StatusBadge from '$lib/components/organisms/admin/StatusBadge.svelte';
	import { keepFocus, lostText } from '$lib/components/organisms/admin/editor-support';
	import { Button, buttonVariants } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import * as Command from '$lib/components/ui/command/index.js';
	import * as Dialog from '$lib/components/ui/dialog/index.js';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
	import * as Empty from '$lib/components/ui/empty/index.js';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import { shortDate } from '$lib/admin/labels.js';
	import { hasWords } from '$lib/search/fold';

	let { data } = $props();
	type Item = (typeof data.listEvents)[number];

	// Every other list is followed as a calendar, which has no order but the dates.
	const featured = $derived(data.list.slug === 'featured');

	// The unsaved order. Adding or removing an event reloads the list but keeps it.
	let order = $state<string[] | null>(null);
	/** The stored order when the first event was moved. */
	let loaded: string[] = $state.raw([]);
	const events = $derived.by(() => {
		if (!order) return data.listEvents;
		const place = new Map(order.map((id, i) => [id, i]));
		const at = ({ id }: Item) => place.get(id) ?? place.size;
		return data.listEvents.toSorted((a, b) => at(a) - at(b));
	});
	const changed = $derived(events.some(({ id }, i) => id !== data.listEvents[i].id));
	const added = $derived(new Set(data.listEvents.map(({ id }) => id)));

	let adding = $state(false);
	let renaming = $state(false);
	let renameError = $state('');
	let removing = $state<Item | null>(null);
	let removeOpen = $state(false);
	let deleting = $state(false);
	let saving = $state(false);
	let addId = $state('');
	let addForm: HTMLFormElement;
	let dragged = $state('');
	let over = $state('');
	let announcement = $state('');

	beforeNavigate(({ cancel, willUnload }) => {
		if (!changed) return;
		if (willUnload || !confirm('Leave without saving the new order?')) cancel();
	});

	function move(id: string, to: number) {
		const next = events.map((event) => event.id);
		const from = next.indexOf(id);
		if (from < 0 || to < 0 || to >= next.length || from === to) return;
		if (!changed) loaded = data.listEvents.map((event) => event.id);
		next.splice(to, 0, ...next.splice(from, 1));
		order = next;
		announcement = `${events[to].title} is now ${to + 1} of ${next.length}`;
	}
	async function step(button: HTMLButtonElement, id: string, to: number) {
		const row = button.closest('li');
		move(id, to);
		await tick();
		// Moving a row drops its focus, and the first and last rows lose one arrow.
		if (!button.disabled) button.focus();
		else row?.querySelector<HTMLButtonElement>('[data-move]:not(:disabled)')?.focus();
	}

	function save(done: () => string, after?: () => void, place?: () => number): SubmitFunction {
		return ({ cancel }) => {
			if (saving) return cancel();
			saving = true;
			const message = done();
			const at = place?.() ?? -1;
			return async ({ result, update }) => {
				saving = false;
				const error =
					result.type === 'error' ? lostText(result) : 'data' in result && result.data?.error;
				if (error) {
					if (renaming) renameError = String(error);
					else toast.error(String(error));
					if (result.type === 'error') return;
				} else {
					after?.();
					toast.success(message);
				}
				await update({ reset: false });
				// A removed row takes its button with it, so the keyboard goes to the row in its place.
				void keepFocus(() => {
					const rows = document.querySelectorAll<HTMLElement>('[data-list-event]');
					return at < 0
						? null
						: (rows[Math.min(at, rows.length - 1)] ??
								document.querySelector<HTMLElement>('[data-add-event]'));
				});
			};
		};
	}
	let typed = $state('');
	// Enter adds the first match, so events found by name come before those found by place or host.
	const found = $derived.by(() => {
		const has = (...texts: (string | null | undefined)[]) => hasWords(texts.join(' '), typed);
		const byName = data.publishedEvents.filter(({ title }) => has(title));
		const rest = data.publishedEvents.filter(
			(event) => !byName.includes(event) && has(event.title, event.location, event.hostOrg)
		);
		return [...byName, ...rest];
	});
	async function add(id: string) {
		if (saving || added.has(id)) return;
		addId = id;
		await tick();
		addForm.requestSubmit();
	}
</script>

<svelte:head>
	<title>{data.list.title} | Curated lists | KB Admin</title>
</svelte:head>

<form
	bind:this={addForm}
	method="POST"
	action="?/addEvent"
	hidden
	use:enhance={save(() => `“${data.publishedEvents.find(({ id }) => id === addId)?.title}” added`)}
>
	<input type="hidden" name="eventId" value={addId} />
</form>

<AdminPageHeader title={data.list.title} count={events.length}>
	{#snippet actions()}
		{#if changed}
			<Button
				size="sm"
				variant="ghost"
				onclick={() => {
					order = null;
					void keepFocus();
				}}>Undo</Button
			>
			<form
				method="POST"
				action="?/reorder"
				use:enhance={save(
					() => 'Order saved',
					() => (order = null)
				)}
			>
				<input type="hidden" name="orderedIds" value={events.map(({ id }) => id).join(',')} />
				<input type="hidden" name="loadedIds" value={loaded.join(',')} />
				<Button type="submit" size="sm" aria-disabled={saving}>Save order</Button>
			</form>
		{/if}
		<DropdownMenu.Root>
			<DropdownMenu.Trigger
				aria-label="More actions"
				class={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}
				><Ellipsis class="size-4" /></DropdownMenu.Trigger
			>
			<DropdownMenu.Content align="end" class="w-48">
				<DropdownMenu.Item
					onSelect={() => {
						renameError = '';
						renaming = true;
					}}>Rename…</DropdownMenu.Item
				>
				<DropdownMenu.Item
					>{#snippet child({ props })}<a
							{...props}
							href={resolve(`/events/feed.ics?list=${encodeURIComponent(data.list.slug)}`)}
							target="_blank"
							rel="noopener">Open calendar feed</a
						>{/snippet}</DropdownMenu.Item
				>
				{#if featured}<DropdownMenu.Item
						>{#snippet child({ props })}<a
								{...props}
								href={resolve('/events')}
								target="_blank"
								rel="noopener">View on site</a
							>{/snippet}</DropdownMenu.Item
					>{/if}
				<DropdownMenu.Separator />
				<DropdownMenu.Item onSelect={() => (deleting = true)}>Delete list…</DropdownMenu.Item>
			</DropdownMenu.Content>
		</DropdownMenu.Root>
		<Popover.Root bind:open={adding} onOpenChange={() => (typed = '')}>
			<Popover.Trigger
				>{#snippet child({ props })}<Button
						{...props}
						data-add-event
						size="sm"
						variant={changed ? 'outline' : 'default'}><Plus />Add event</Button
					>{/snippet}</Popover.Trigger
			>
			<Popover.Content class="w-[min(26rem,calc(100vw-1.5rem))] p-0" align="end" sideOffset={6}>
				<Command.Root shouldFilter={false}>
					<Command.Input bind:value={typed} placeholder="Search published events…" />
					<Command.List
						tabindex={0}
						class="p-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
					>
						<Command.Empty
							>{data.publishedEvents.length
								? 'No published events match.'
								: 'No events are published yet.'}</Command.Empty
						>
						{#each found as event (event.id)}
							{@const inList = added.has(event.id)}
							{@const gap = ' '}
							<Command.Item
								value={event.id}
								disabled={saving}
								onSelect={() => add(event.id)}
								class="gap-3"
							>
								<ListingImage
									item={{ imageUrl: event.imageUrl, status: 'published' }}
									kind="events"
								/>
								<span class="min-w-0 flex-1">
									<span class="block truncate font-medium">{event.title}</span>
									<span class="block truncate text-[0.8125rem] text-[var(--mid)]"
										>{event.startDate
											? shortDate(event.startDate)
											: 'No date'}{#if event.location}{gap}<span class="ml-2">{event.location}</span
											>{/if}</span
									>
								</span>
								{#if inList}<span class="flex items-center gap-1 text-[0.8125rem] text-[var(--mid)]"
										><Check />In list</span
									>{:else if event.over}<StatusBadge label="Over" />{/if}
							</Command.Item>
						{/each}
					</Command.List>
				</Command.Root>
			</Popover.Content>
		</Popover.Root>
	{/snippet}
</AdminPageHeader>

<p class="sr-only" role="status">{announcement}</p>
<p class="mb-2 text-[0.8125rem] text-[var(--mid)]">
	{featured
		? 'These events are marked Featured on the public Events page. “Featured first” shows them in this order.'
		: 'People follow this list through its calendar feed.'}
</p>
{#if events.length === 0}
	<Empty.Root>
		<Empty.Header>
			<h2 class="mb-1 text-lg font-semibold">No events in this list</h2>
			<Empty.Description
				>{featured
					? 'Add published events and put them in the order you want.'
					: 'Add published events. They sort themselves by date.'}</Empty.Description
			>
		</Empty.Header>
	</Empty.Root>
{:else}
	<ol class="divide-y border-y">
		{#each events as event, i (event.id)}
			{@const from = events.findIndex(({ id }) => id === dragged)}
			<li
				draggable={featured}
				ondragstart={(e) => {
					dragged = event.id;
					if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
				}}
				ondragend={() => (dragged = over = '')}
				ondragover={(e) => {
					if (!dragged) return;
					e.preventDefault();
					over = event.id;
				}}
				ondrop={(e) => {
					e.preventDefault();
					move(dragged, i);
					dragged = over = '';
				}}
				class={[
					'group/row relative flex h-14 items-center gap-3 text-sm hover:bg-[var(--color-granite-50)]',
					featured && 'sm:pl-7',
					dragged === event.id && 'opacity-40',
					over === event.id &&
						from !== i &&
						(from > i
							? 'shadow-[inset_0_2px_var(--color-lakebed-500)]'
							: 'shadow-[inset_0_-2px_var(--color-lakebed-500)]')
				]}
			>
				{#if featured}<GripVertical
						aria-hidden="true"
						class="absolute left-1.5 hidden size-4 cursor-grab text-[var(--color-granite-400)] group-hover/row:text-[var(--mid)] sm:block"
					/>{/if}
				<ListingImage item={{ imageUrl: event.imageUrl, status: event.status }} kind="events" />
				<div class="min-w-0 flex-1">
					<a
						href={resolve('/admin/events/[id]', { id: event.id })}
						title={event.title}
						data-list-event
						draggable="false"
						class="block truncate font-medium text-[var(--dark)] outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring {featured
							? 'sm:after:left-7'
							: ''}">{event.title}</a
					>
					<p class="flex gap-3 text-[0.8125rem] text-[var(--mid)]">
						<span class="shrink-0">{event.startDate ? shortDate(event.startDate) : 'No date'}</span>
						{#if event.location}<span class="truncate">{event.location}</span>{/if}
						<!-- Only what keeps the event from visitors is worth a word here. -->
						{#if event.status !== 'published'}<StatusBadge status={event.status} />
						{:else if event.unlisted}<StatusBadge label="Unlisted" />
						{:else if event.over}<StatusBadge label="Over" />{/if}
					</p>
				</div>
				<div
					class="z-1 flex shrink-0 items-center text-[var(--mid)] group-focus-within/row:opacity-100 group-hover/row:opacity-100 sm:pr-1 sm:opacity-0 pointer-coarse:opacity-100"
				>
					{#if featured}
						<Button
							data-move
							variant="ghost"
							size="icon-sm"
							aria-label="Move {event.title} up"
							title="Move up"
							disabled={i === 0}
							onclick={(e) => step(e.currentTarget as HTMLButtonElement, event.id, i - 1)}
							><ChevronUp /></Button
						>
						<Button
							data-move
							variant="ghost"
							size="icon-sm"
							aria-label="Move {event.title} down"
							title="Move down"
							disabled={i === events.length - 1}
							onclick={(e) => step(e.currentTarget as HTMLButtonElement, event.id, i + 1)}
							><ChevronDown /></Button
						>
					{/if}
					<Button
						class="ml-1"
						variant="ghost"
						size="icon-sm"
						aria-label="Remove {event.title}"
						title="Remove from list"
						onclick={() => {
							removing = event;
							removeOpen = true;
						}}><X /></Button
					>
				</div>
			</li>
		{/each}
	</ol>
{/if}

<AlertDialog.Root bind:open={removeOpen}>
	<AlertDialog.Content busy={saving}>
		<form
			method="POST"
			action="?/removeEvent"
			class="space-y-4"
			use:enhance={save(
				() => `“${removing?.title}” removed from the list`,
				() => (removeOpen = false),
				() => events.findIndex(({ id }) => id === removing?.id)
			)}
		>
			<AlertDialog.Header>
				<AlertDialog.Title>Remove “{removing?.title}” from this list?</AlertDialog.Title>
				<AlertDialog.Description>The event itself stays in Events.</AlertDialog.Description>
			</AlertDialog.Header>
			<input type="hidden" name="eventId" value={removing?.id} />
			<AlertDialog.Footer>
				<AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
				<Button type="submit" aria-disabled={saving}>Remove</Button>
			</AlertDialog.Footer>
		</form>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root bind:open={deleting}>
	<AlertDialog.Content busy={saving}>
		<form
			method="POST"
			action="?/deleteList"
			class="space-y-4"
			use:enhance={save(
				() => `“${data.list.title}” deleted`,
				() => {
					deleting = false;
					order = null;
				}
			)}
		>
			<AlertDialog.Header>
				<AlertDialog.Title>Delete “{data.list.title}”?</AlertDialog.Title>
				<AlertDialog.Description
					>{#if events.length}Its events stay in Events.{/if}
					{featured
						? 'Nothing will be featured on the public Events page, and calendars'
						: 'Calendars'} that follow this list will be empty. This cannot be undone.</AlertDialog.Description
				>
			</AlertDialog.Header>
			<AlertDialog.Footer>
				<AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
				<Button type="submit" variant="destructive" aria-disabled={saving}>Delete list</Button>
			</AlertDialog.Footer>
		</form>
	</AlertDialog.Content>
</AlertDialog.Root>

<Dialog.Root bind:open={renaming}>
	<Dialog.Content>
		<Dialog.Header><Dialog.Title>Rename list</Dialog.Title></Dialog.Header>
		<form
			method="POST"
			action="?/updateList"
			class="space-y-4"
			use:enhance={save(
				() => 'Changes saved',
				() => (renaming = false)
			)}
		>
			<div class="space-y-1.5">
				<Label for="title">Name</Label>
				<Input
					id="title"
					name="title"
					value={data.list.title}
					required
					aria-invalid={renameError.includes('name')}
					aria-describedby={renameError ? 'rename-error' : undefined}
				/>
			</div>
			<Disclosure title="Technical details" open={renameError.includes('address')}>
				<div class="space-y-1.5">
					<Label for="slug">Calendar feed address</Label>
					<Input
						id="slug"
						name="slug"
						value={data.list.slug}
						aria-invalid={renameError.includes('address')}
						aria-describedby={renameError ? 'rename-error' : undefined}
					/>
					<p class="text-[0.8125rem] text-[var(--mid)]">
						Changing this breaks calendars that already follow the list.
					</p>
				</div>
			</Disclosure>
			{#if renameError}<p id="rename-error" role="alert" class="text-sm text-destructive">
					{renameError}
				</p>{/if}
			<Dialog.Footer>
				<Button type="button" variant="outline" disabled={saving} onclick={() => (renaming = false)}
					>Cancel</Button
				>
				<Button type="submit" aria-disabled={saving}>Save</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
