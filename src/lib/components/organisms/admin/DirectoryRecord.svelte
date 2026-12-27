<script lang="ts">
	import { IsMobile } from '$lib/hooks/is-mobile.svelte';
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import { enhance } from '$app/forms';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Eye from '@lucide/svelte/icons/eye';
	import { toast } from 'svelte-sonner';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
	import { Button, buttonVariants } from '$lib/components/ui/button/index.js';
	import { Checkbox } from '$lib/components/ui/checkbox/index.js';
	import { shortDate } from '$lib/admin/labels';
	import { kindOf } from './kinds';
	import AdminRow from './AdminRow.svelte';
	import AdminPageHeader from './AdminPageHeader.svelte';
	import Disclosure from './Disclosure.svelte';
	import SaveProblem from './SaveProblem.svelte';
	import StatusBadge from './StatusBadge.svelte';
	import { keepFocus, lostText } from './editor-support';
	import { unsavedChanges } from './unsaved-changes.svelte';

	/** The page for one organization or venue: its details, its listings and its duplicates. */
	let {
		noun,
		record,
		section,
		saveAction,
		deleteAction,
		mergeAction,
		mergeText,
		listings,
		counts,
		matches,
		children,
		sidebar,
		more
	}: {
		noun: 'organization' | 'venue';
		record: { id: string; name: string; slug: string; updatedAt: Date };
		section: 'organizations' | 'venues';
		saveAction: string;
		deleteAction: string;
		mergeAction: string;
		mergeText: string;
		listings: {
			section: string;
			title: string;
			items: {
				id: string;
				name: string;
				status: string | null;
				imageUrl: string | null;
				date?: Date | null;
			}[];
		}[];
		/** Full totals by section, for when a list is cut short. */
		counts: Record<string, number>;
		matches: { id: string; name: string; reasons: string[]; count: number }[];
		children: Snippet;
		sidebar: Snippet;
		more?: Snippet;
	} = $props();
	/** Menu items for small windows only. Hidden by CSS, one would stop the arrow keys. */
	const narrow = new IsMobile(1024);

	const live = $derived(
		noun === 'venue'
			? resolve('/v/[slug]', { slug: record.slug })
			: resolve('/o/[slug]', { slug: record.slug })
	);
	const linked = $derived(listings.filter(({ items }) => items.length));
	let form = $state<HTMLFormElement>();
	let saving = $state(false);
	let failed = $state('');
	/** Someone else saved first, so editing again will not help. */
	let conflict = $state(false);
	let mergeIds = $state<string[]>([]);
	let asking = $state<'merge' | 'delete' | ''>('');
	let working = $state(false);

	const unsaved = unsavedChanges(
		() => form,
		() => saving
	);
	export const hasEdits = () => unsaved.edited().length > 0;
	function edited() {
		if (!conflict) failed = '';
		unsaved.check();
	}
</script>

<AdminPageHeader sticky title={record.name} standing={unsaved.standing}>
	{#snippet actions()}
		<DropdownMenu.Root>
			<DropdownMenu.Trigger
				aria-label="More actions"
				class={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}
				><Ellipsis class="size-4" /></DropdownMenu.Trigger
			>
			<DropdownMenu.Content align="end" class="w-48">
				{#if narrow.current}
					<DropdownMenu.Item
						>{#snippet child({ props })}<a {...props} href={live} target="_blank" rel="noreferrer"
								>View on site</a
							>{/snippet}</DropdownMenu.Item
					>
					<DropdownMenu.Separator />
				{/if}
				<DropdownMenu.Item onSelect={() => (asking = 'delete')}>Delete…</DropdownMenu.Item>
			</DropdownMenu.Content>
		</DropdownMenu.Root>
		<Button
			href={live}
			target="_blank"
			rel="noreferrer"
			size="sm"
			variant="ghost"
			class="hidden lg:inline-flex"><Eye class="size-4" />View on site</Button
		>
		<Button type="submit" form="edit-record" size="sm" aria-disabled={saving || !unsaved.dirty}
			><span>Save <span class="max-sm:sr-only">changes</span></span></Button
		>
	{/snippet}
	{#snippet problem()}
		<SaveProblem text={failed} href={conflict ? `/admin/${section}/${record.id}` : undefined} />
	{/snippet}
</AdminPageHeader>

<!-- The header leaves room under its line; the side column starts right at it. -->
<div class="grid items-start lg:-mt-3 lg:grid-cols-[minmax(0,1fr)_20rem]">
	<!-- One form over both columns: its fields join it by the form's own grid placement. -->
	<form
		id="edit-record"
		bind:this={form}
		method="POST"
		action={saveAction}
		enctype="multipart/form-data"
		oninput={edited}
		onchange={edited}
		inert={saving}
		use:enhance={({ cancel }) => {
			if (saving || !unsaved.dirty) return cancel();
			const place = document.activeElement as HTMLElement | null;
			saving = true;
			failed = '';
			conflict = false;
			return async ({ result, update }) => {
				try {
					if (result.type === 'failure') {
						failed = String(result.data?.error ?? 'Check your entries and try again.');
						conflict = result.status === 409;
					} else if (result.type === 'error') failed = lostText(result);
					if (result.type !== 'success') return;
					await update({ reset: false });
					await unsaved.settle();
					const renamed = Number(result.data?.listingsRenamed);
					const moved = Number(result.data?.listingsMoved);
					const notes = [
						renamed &&
							`${renamed === 1 ? '1 listing shows' : `${renamed} listings show`} the new name too.`,
						moved &&
							`${moved === 1 ? '1 upcoming event shows' : `${moved} upcoming events show`} the new address too.`,
						result.data?.pinRemoved &&
							'It leaves the venues map until the site maintainer places the new address.'
					].filter(Boolean);
					toast.success(
						notes.length ? `Changes saved. ${notes.join(' ')}` : 'Changes saved',
						result.data?.pinRemoved ? { duration: 10000 } : undefined
					);
				} finally {
					saving = false;
					void keepFocus(() => place);
				}
			};
		}}
		class="contents"
	>
		<input type="hidden" name="loadedUpdatedAt" value={record.updatedAt.toISOString()} />
		<div class="grid max-w-[46rem] min-w-0 grid-cols-[minmax(0,1fr)] gap-4 py-2 lg:pt-5 lg:pr-8">
			{@render children()}
		</div>
		<aside
			aria-label="Details"
			class="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-3 py-2 max-lg:pt-3 lg:row-span-2 lg:self-stretch lg:border-l lg:px-4 lg:pt-5"
		>
			{@render sidebar()}
		</aside>
	</form>

	<div class="max-w-[46rem] min-w-0 divide-y border-t max-lg:mt-3 lg:mt-4 lg:mr-8 lg:max-w-[44rem]">
		{@render more?.()}
		{#if matches.length > 0}
			<section class="py-4">
				<h2 id="possible-duplicates" class="text-sm font-semibold">Possible duplicates</h2>
				<ul class="mt-2">
					{#each matches as match (match.id)}
						<li class="flex min-h-11 items-center gap-3">
							<label class="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-1">
								<Checkbox
									checked={mergeIds.includes(match.id)}
									onCheckedChange={(on) =>
										(mergeIds = on
											? [...mergeIds, match.id]
											: mergeIds.filter((id) => id !== match.id))}
								/>
								<span class="min-w-0">
									<span class="block truncate text-sm font-medium">{match.name}</span>
									<span class="block truncate text-xs text-[var(--mid)]"
										>{match.reasons
											.map((reason, i) => (i ? reason.toLowerCase() : reason))
											.join(', ')}, {match.count}
										{noun === 'venue' ? 'event' : 'listing'}{match.count === 1 ? '' : 's'}</span
									>
								</span>
							</label>
							<Button
								href={resolve(`/admin/${section}/${match.id}` as '/')}
								variant="ghost"
								size="sm"
								aria-label="Open {match.name}">Open</Button
							>
						</li>
					{/each}
				</ul>
				<Button
					type="button"
					variant="outline"
					size="sm"
					class="mt-2"
					disabled={!mergeIds.length}
					onclick={() => {
						if (unsaved.dirty) toast.error('Save your changes before merging.');
						else asking = 'merge';
					}}>Merge into this {noun}…</Button
				>
			</section>
		{/if}
		<section class="py-4">
			<h2 class="text-sm font-semibold">Listings</h2>
			{#each linked as group, index (group.section)}
				{@const total = counts[group.section] ?? group.items.length}
				<Disclosure title={group.title} hint={String(total)} open={index === 0}>
					<ul>
						{#each group.items as item (item.id)}
							<AdminRow
								href={resolve(`/admin/${group.section}/${item.id}` as '/')}
								title={item.name}
								image={item}
								kind={kindOf(group.section)}
								details={[item.date && shortDate(item.date)]}
							>
								{#snippet aside()}{#if item.status}<span class="block sm:w-24"
											><StatusBadge status={item.status} /></span
										>{/if}{/snippet}
							</AdminRow>
						{/each}
					</ul>
					{#if total > group.items.length}
						<p class="mt-1 text-sm text-[var(--mid)]">
							Showing {group.items.length} of {total}
						</p>
					{/if}
				</Disclosure>
			{:else}
				<p class="mt-1 text-sm text-[var(--mid)]">
					Listings appear here once staff choose this {noun} on them.
				</p>
			{/each}
		</section>
	</div>
</div>

<AlertDialog.Root bind:open={() => !!asking, (open) => !open && (asking = '')}>
	<AlertDialog.Content busy={working}>
		<AlertDialog.Header>
			<AlertDialog.Title
				>{asking === 'merge'
					? `Merge ${mergeIds.length} ${noun}${mergeIds.length === 1 ? '' : 's'} into “${record.name}”?`
					: `Delete “${record.name}”?`}</AlertDialog.Title
			>
			<AlertDialog.Description
				>{asking === 'merge'
					? mergeText
					: `This removes the ${noun} for good and cannot be undone. ${linked.length ? `Its ${noun === 'venue' ? 'events' : 'listings'} stay, but lose their link to this ${noun}.` : ''}${noun === 'organization' ? ' Its members and followers are removed too.' : ''}`}</AlertDialog.Description
			>
		</AlertDialog.Header>
		{#if asking === 'merge'}
			<ul aria-label="Removed by merging" class="max-h-40 overflow-y-auto text-sm font-medium">
				{#each matches.filter(({ id }) => mergeIds.includes(id)) as match (match.id)}
					<li class="truncate" title={match.name}>{match.name}</li>
				{/each}
			</ul>
		{/if}
		<form
			method="POST"
			action={asking === 'merge' ? mergeAction : deleteAction}
			use:enhance={({ cancel }) => {
				if (working) return cancel();
				working = true;
				const merging = asking === 'merge';
				const { name } = record;
				return async ({ result, update }) => {
					working = false;
					asking = '';
					// Stay here with anything typed, rather than on an error page.
					if (result.type === 'error') {
						toast.error(lostText(result));
						return void keepFocus();
					}
					if (result.type === 'failure')
						toast.error(String(result.data?.error ?? 'That did not work. Try again.'));
					else {
						toast.success(merging ? `Merged into “${name}”` : `“${name}” deleted`);
						if (result.type === 'redirect') await unsaved.settle();
					}
					await update({ reset: false });
					if (result.type === 'success') {
						mergeIds = [];
						await unsaved.settle();
					}
					await keepFocus();
				};
			}}
		>
			{#if asking === 'merge'}{#each mergeIds as id (id)}<input
						type="hidden"
						name="mergeId"
						value={id}
					/>{/each}{/if}
			<AlertDialog.Footer>
				<AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
				<AlertDialog.Action
					type="submit"
					aria-disabled={working}
					class={buttonVariants({ variant: 'destructive' })}
					>{asking === 'merge'
						? working
							? 'Merging…'
							: 'Merge'
						: working
							? 'Deleting…'
							: 'Delete'}</AlertDialog.Action
				>
			</AlertDialog.Footer>
		</form>
	</AlertDialog.Content>
</AlertDialog.Root>
