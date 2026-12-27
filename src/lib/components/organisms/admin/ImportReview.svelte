<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll, preloadData } from '$app/navigation';
	import { resolve } from '$app/paths';
	import type { SubmitFunction } from '@sveltejs/kit';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import { toast } from 'svelte-sonner';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';
	import { rejectionLabel } from '$lib/admin/labels';
	import {
		justDecided,
		markDecided,
		shortTitle,
		type ImportReviewDetail,
		type ReviewEntry
	} from '$lib/admin/review';
	import CheckField from './CheckField.svelte';
	import CollapsibleDebug from './CollapsibleDebug.svelte';
	import Disclosure from './Disclosure.svelte';
	import OptionField from './OptionField.svelte';
	import ReviewPreview from './ReviewPreview.svelte';
	import StatusBadge from './StatusBadge.svelte';
	import { keepFocus, toOptions, lostText } from './editor-support';

	/** One import: what it says, what it would change, and the decision. */
	let {
		entry,
		detail,
		choosing = false,
		busy = $bindable(false),
		onsaved,
		ontaken = invalidateAll
	}: {
		entry: ReviewEntry;
		/** Given on the import's own page. In a list it is loaded here. */
		detail?: ImportReviewDetail;
		/** Several imports are being decided together, so this one shows no buttons. */
		choosing?: boolean;
		busy?: boolean;
		/** Runs after a decision, with what happened to it in words. */
		onsaved: (done: string) => Promise<unknown>;
		/** Runs when someone else decided it first. */
		ontaken?: () => Promise<unknown> | undefined;
	} = $props();

	const newListing: Record<string, `/admin/${string}/new`> = {
		Event: '/admin/events/new',
		Funding: '/admin/funding/new',
		Job: '/admin/jobs/new',
		'Red Pages listing': '/admin/red-pages/new',
		'Toolbox resource': '/admin/toolbox/new'
	};
	const uid = $props.id();
	const href = $derived(resolve(`/admin/sources/review/${entry.id}`));
	let loaded = $state.raw<ImportReviewDetail>();
	let reads = 0;
	let problem = $state('');
	let gone = $state(false);
	/** Which link to the directory is being changed. */
	let relinking = $state<'organization' | 'venue'>();
	const review = $derived(detail ?? loaded);
	const reasons = $derived((review?.entry ?? entry).reasons ?? []);
	const open = $derived(!entry.status || ['pending_review', 'needs_info'].includes(entry.status));

	let chosen = $state<string>();
	const NEW = 'new';
	const suggested = $derived.by(() => {
		if (!review) return '';
		if (review.matchedId) return review.matchedId;
		if (!review.matches.length || review.match === 'new') return NEW;
		// "May already be listed" has no safe default, so the reviewer says which it is.
		return review.match === 'ambiguous' ? '' : review.matches[0].id;
	});
	const choice = $derived(chosen ?? suggested);
	const updating = $derived(!!choice && choice !== NEW);
	/** A public listing is only overwritten after its changes have been on screen. */
	const compared = $derived(updating && choice === review?.matchedId);

	/** What stops it from being published as a new listing. Staff cannot edit an import. */
	const issue = $derived(open && !updating ? (review?.entry ?? entry).issue : undefined);
	const byHand = $derived(newListing[(review?.entry ?? entry).type]);

	let written = $state<string>();
	const note = $derived(written ?? review?.notes ?? '');
	let asking = $state<'reject' | 'needsInfo' | 'archive'>();
	const questions = {
		reject: {
			title: 'Reject',
			text: 'It will not be published.',
			button: 'Reject'
		},
		needsInfo: {
			title: 'Hold',
			text: 'It stays in import review, marked as waiting on info, until someone decides.',
			button: 'Hold for info'
		},
		archive: {
			title: 'Archive',
			text: 'It leaves import review without being published or counted as rejected.',
			button: 'Archive'
		}
	};
	const done: Record<string, string> = {
		approveAsNew: 'published',
		approveAsUpdate: 'updated',
		reject: 'rejected',
		needsInfo: 'held for info',
		archive: 'archived'
	};

	function ask(what: typeof asking) {
		problem = '';
		asking = what;
	}
	async function load() {
		problem = '';
		try {
			// A new address each time, because SvelteKit keeps the last preload.
			const result = await preloadData(`${href}?read=${++reads}`);
			// When it fails, this answers with the page that is already open and does not say why.
			const read = result.type === 'loaded' && (result.data.review as ImportReviewDetail);
			if (read) return void (loaded = read);
			gone = (await fetch(href, { method: 'HEAD' })).status === 404;
			problem = gone
				? 'This import is no longer here. Reload the page to see what is left.'
				: 'This import could not be opened. Check your connection and try again.';
		} catch {
			problem = 'This import could not be opened. Check your connection and try again.';
		}
	}
	async function retry() {
		await load();
		// The button leaves with the message, so carry on from the import's name.
		void keepFocus(() => document.getElementById('review-title'));
	}
	$effect(() => {
		if (detail) return;
		// Moving quickly through the list should not load every import on the way.
		const timer = setTimeout(() => untrack(load), 120);
		return () => clearTimeout(timer);
	});

	const submit: SubmitFunction = ({ action, cancel, submitter }) => {
		if (busy || justDecided()) return cancel();
		busy = true;
		problem = '';
		const name = action.search.slice(2);
		return async ({ result }) => {
			try {
				// The question stays open until the answer is saved, so a typed note is never lost.
				if (
					['success', 'redirect'].includes(result.type) ||
					('status' in result && result.status === 409)
				)
					asking = undefined;
				if (result.type === 'redirect') {
					// A decision ends at import review. Anywhere else means the session ended.
					if (!result.location.startsWith('/admin/sources/review')) return applyAction(result);
					await onsaved(`“${shortTitle(entry.title)}” ${done[name] ?? 'saved'}`);
					markDecided();
				} else if (result.type === 'success') {
					// Reloading the list could drop this import from it when a filter no longer fits.
					await (detail ? invalidateAll() : load());
					chosen = undefined;
					relinking = undefined;
					const kind = name.endsWith('Venue') ? 'venue' : 'organization';
					if (name !== 'resolveMatch')
						toast.success(kind === 'venue' ? 'Venue linked' : 'Organization linked');
					await tick();
					document.getElementById(`${uid}-${name === 'resolveMatch' ? 'changes' : kind}`)?.focus();
				} else if (result.type === 'failure') {
					const error = String(result.data?.error ?? 'That was not saved. Reload and try again.');
					if (result.status !== 409) return void (problem = error);
					// Someone else decided it first, so move on to what is left.
					await ontaken();
					toast.error(error);
				} else {
					problem = lostText(result);
				}
			} finally {
				busy = false;
				if (problem) void keepFocus(() => submitter);
			}
		};
	};
</script>

{#snippet meta()}
	{#if review}
		<a
			class="font-medium text-link hover:text-primary"
			href={resolve(`/admin/sources/${review.sourceId}`)}>{review.sourceName}</a
		>
		{#if review.sourceItemUrl}<a
				class="font-medium text-link hover:text-primary"
				href={review.sourceItemUrl}
				target="_blank"
				rel="external noreferrer">View original</a
			>{/if}
	{/if}
	{#if !open}<StatusBadge status={entry.status} />{/if}
	{#if review?.listingHref}<a
			class="font-medium text-link hover:text-primary"
			href={resolve(review.listingHref as '/admin/events')}>Open the listing</a
		>{/if}
{/snippet}

{#snippet attention()}
	{#if issue}<p class="mt-3 text-sm">
			<span class="font-medium text-[var(--color-ember-800)]">{issue}.</span>
			Imports cannot be edited. If it belongs on the site, add it by hand, then reject this import.
		</p>{/if}
	{#if open && reasons.length}
		<ul class="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
			{#each reasons as reason (reason)}<li class="flex items-center gap-2">
					<span aria-hidden="true" class="size-2 rounded-full bg-[var(--color-flicker-600)]"
					></span>{reason}
				</li>{/each}
			{#if review?.searchHref}<li>
					<a
						class="font-medium text-link hover:text-primary"
						href={resolve(review.searchHref as '/admin/events')}
						target="_blank">Look for it</a
					>
				</li>{/if}
		</ul>
	{/if}
	{#if review?.holdReason && open}<p class="mt-2 text-sm">
			Reason for the hold: {review.holdReason}
		</p>{/if}
	{#if review?.notes && open}<p class="mt-2 text-sm">Note: {review.notes}</p>{/if}

	{#if review && open && review.matches.length}
		<fieldset class="mt-4 rounded-lg border border-border p-3">
			<legend class="sr-only">Is this already listed?</legend>
			<p aria-hidden="true" class="mb-1 text-sm font-medium">Is this already listed?</p>
			{#each [...review.matches.map( (match) => ({ value: match.id, label: `Yes, as “${match.title}”` }) ), { value: NEW, label: 'No, it is new' }] as option (option.value)}
				<label class="flex min-h-8 items-center gap-2 text-sm">
					<input
						type="radio"
						name="choice"
						required
						form="{uid}-accept"
						value={option.value}
						checked={choice === option.value}
						onchange={() => (chosen = option.value)}
						class="size-4 shrink-0 accent-primary"
					/>{option.label}
				</label>
			{/each}
		</fieldset>
	{/if}
	{#if open && review?.changes && compared}
		<section class="mt-4" aria-labelledby="{uid}-changes">
			<h3 id="{uid}-changes" tabindex="-1" class="text-sm font-semibold outline-none">
				What’s different
			</h3>
			{#if review.changes.length}
				<table class="mt-1 w-full table-fixed text-left text-sm">
					<thead class="text-[0.8125rem] text-[var(--mid)]">
						<tr class="border-b border-border">
							<th class="w-24 py-1.5 pr-3 font-normal sm:w-28"
								><span class="sr-only">Detail</span></th
							>
							<th class="py-1.5 pr-3 font-normal">Listed now</th>
							<th class="py-1.5 font-normal">After updating</th>
						</tr>
					</thead>
					<tbody>
						{#each review.changes as change (change.label)}
							<tr class="border-b border-border align-top">
								<th class="py-2 pr-3 font-normal text-[var(--mid)]">{change.label}</th>
								<td class="py-2 pr-3 text-[var(--mid)]"
									><span class="line-clamp-4">{change.now || 'Empty'}</span></td
								>
								<td class="py-2 font-medium"
									><span class="line-clamp-4">{change.next || 'Empty'}</span></td
								>
							</tr>
						{/each}
					</tbody>
				</table>
			{:else}<p class="mt-1 text-sm text-[var(--mid)]">
					Nothing. The listing already has these details.
				</p>{/if}
			{#if review.kept.length}<p class="mt-2 text-[0.8125rem] text-[var(--mid)]">
					Kept as staff wrote it: {review.kept.join(', ').toLowerCase()}.
				</p>{/if}
		</section>
	{/if}
{/snippet}

{#snippet directory(
	kind: 'organization' | 'venue',
	name: string,
	suggestions: { id: string; name: string; reasons: string[] }[],
	/** The one it is linked to. */
	linked: string | null,
	listed: boolean
)}
	{@const action = kind === 'venue' ? 'Venue' : 'Organization'}
	{@const asked = !linked || relinking === kind}
	<div class="space-y-2">
		<p id="{uid}-{kind}" tabindex="-1" class="text-sm outline-none">
			<span class="font-medium">{action}</span>
			{#if linked}
				<a
					class="font-medium text-link hover:text-primary"
					href={resolve(`/admin/${kind}s/${linked}`)}>{name}</a
				>
				<span class="text-[var(--mid)]">Linked</span>
				{#if !asked && suggestions.some(({ id }) => id !== linked)}<Button
						size="sm"
						variant="ghost"
						aria-label="Change the linked {kind}"
						onclick={() => (relinking = kind)}>Change</Button
					>{/if}
			{:else}<span class="text-[var(--mid)]">{name}</span>{/if}
		</p>
		{#if asked && suggestions.length}
			<form
				method="POST"
				action="{href}?/link{action}"
				use:enhance={submit}
				class="flex flex-wrap items-end gap-2"
			>
				<div class="min-w-0 flex-1">
					<OptionField
						name="{kind}Id"
						label="Same as this {kind}"
						value={linked ?? suggestions[0].id}
						empty=""
						options={suggestions.map((match) => ({
							value: match.id,
							label: `${match.name} (${match.reasons.join(', ')})`
						}))}
					/>
				</div>
				<Button type="submit" variant="outline" disabled={busy}>Link</Button>
			</form>
		{/if}
		{#if !linked && !listed}
			<form
				method="POST"
				action="{href}?/create{action}"
				use:enhance={submit}
				class="flex flex-wrap items-start gap-x-4 gap-y-2"
			>
				<div class="min-w-60 flex-1">
					<CheckField required name="publishDirectoryEntry" value="yes"
						>Publish this {kind} in the public directory. It will stay public even if this listing is
						rejected.</CheckField
					>
				</div>
				<Button type="submit" variant="outline" disabled={busy}>Publish {kind}</Button>
			</form>
		{/if}
	</div>
{/snippet}

<ReviewPreview
	entry={review?.entry ?? entry}
	{meta}
	note={attention}
	heading={detail ? 'h1' : 'h2'}
>
	{#if review}
		<div class="mt-5 border-t border-border pt-2">
			{#if open && (review.organization || review.venue)}
				<Disclosure
					title={!review.venue
						? 'Organization'
						: review.organization
							? 'Organization and venue'
							: 'Venue'}
					hint={(review.organization && !review.organizationId && review.organizations.length) ||
					(review.venue && !review.venueId && review.venues.length)
						? 'Not linked yet'
						: undefined}
				>
					<div class="space-y-5 pl-5.5">
						{#if review.organization}{@render directory(
								'organization',
								review.organization,
								review.organizations,
								review.organizationId,
								review.organizationListed
							)}{/if}
						{#if review.venue}{@render directory(
								'venue',
								review.venue,
								review.venues,
								review.venueId,
								review.venueListed
							)}{/if}
					</div>
				</Disclosure>
			{/if}
			{#if open}
				<Disclosure title="Add a note">
					<Textarea
						aria-label="Note"
						rows={2}
						form="{uid}-accept"
						name="reviewNotes"
						value={note}
						oninput={(event) => (written = event.currentTarget.value)}
						placeholder="Only staff see this"
					/>
				</Disclosure>
			{/if}
			<Disclosure title="Technical details">
				<div class="space-y-3">
					{#if review.technical.merge}<CollapsibleDebug
							label="How each detail was compared"
							data={review.technical.merge}
						/>{/if}
					<CollapsibleDebug label="Details as saved" data={review.technical.normalized} />
					<CollapsibleDebug label="Details as received" data={review.technical.raw} />
					<CollapsibleDebug label="Found in the text" data={review.technical.extractedFacts} />
					<CollapsibleDebug label="Import checks" data={review.technical.diagnostics} />
				</div>
			</Disclosure>
		</div>
	{/if}
</ReviewPreview>

{#if problem && !asking}<div
		role="alert"
		class="flex flex-wrap items-center gap-x-4 py-2 text-sm text-destructive"
	>
		{problem}
		{#if !review && !gone}<Button size="sm" variant="outline" onclick={retry}>Try again</Button
			>{/if}
	</div>{/if}
{#if open && !choosing}
	<div
		class="sticky bottom-0 z-10 flex shrink-0 items-center gap-2 border-t border-border bg-white py-3"
	>
		<Button
			type="button"
			variant="ghost"
			class="-ml-2"
			disabled={!review || busy}
			onclick={() => ask('reject')}>Reject…</Button
		>
		<span class="ml-auto"></span>
		<DropdownMenu.Root>
			<DropdownMenu.Trigger>
				{#snippet child({ props })}<Button
						{...props}
						variant="ghost"
						size="icon"
						disabled={!review || busy}
						aria-label="More decisions"
						title="More"><Ellipsis /></Button
					>{/snippet}
			</DropdownMenu.Trigger>
			<DropdownMenu.Content align="end" class="w-52">
				<DropdownMenu.Item onSelect={() => ask('needsInfo')}>Hold for info…</DropdownMenu.Item>
				<DropdownMenu.Item onSelect={() => ask('archive')}>Archive…</DropdownMenu.Item>
				{#if !detail}<DropdownMenu.Item
						>{#snippet child({ props })}<a {...props} {href}>Open full page</a
							>{/snippet}</DropdownMenu.Item
					>{/if}
			</DropdownMenu.Content>
		</DropdownMenu.Root>
		<form
			id="{uid}-accept"
			method="POST"
			action="{href}?/{compared ? 'approveAsUpdate' : updating ? 'resolveMatch' : 'approveAsNew'}"
			use:enhance={submit}
			aria-label={entry.title}
		>
			{#if updating}<input type="hidden" name="matchedCanonicalId" value={choice} />{/if}
			{#if issue && byHand}
				<Button
					href="{resolve(byHand as '/admin/events/new')}{entry.title === 'Untitled import'
						? ''
						: `?title=${encodeURIComponent(entry.title)}`}"
					target="_blank">Add by hand</Button
				>
			{:else}
				<Button
					type="submit"
					class="min-w-24"
					disabled={!review || busy || !choice}
					title={review && !choice ? 'First say if this is already listed' : undefined}
					>{busy
						? updating && !compared
							? 'Comparing…'
							: 'Saving…'
						: compared
							? 'Update listing'
							: updating
								? 'See changes'
								: 'Publish'}</Button
				>
			{/if}
		</form>
	</div>
{/if}

<AlertDialog.Root open={!!asking} onOpenChange={(now) => !now && (asking = undefined)}>
	<AlertDialog.Content {busy}>
		{#if asking}
			<AlertDialog.Header>
				<AlertDialog.Title class="wrap-anywhere"
					>{questions[asking].title} “{entry.title}”?</AlertDialog.Title
				>
				<AlertDialog.Description>{questions[asking].text}</AlertDialog.Description>
			</AlertDialog.Header>
			<form method="POST" action="{href}?/{asking}" use:enhance={submit} class="space-y-3">
				{#if asking === 'reject'}
					<OptionField
						name="rejectionReason"
						label="Reason"
						value="other"
						empty=""
						options={toOptions(rejectionLabel)}
					/>
				{/if}
				<div class="space-y-1">
					<label for="{uid}-note" class="text-sm font-medium"
						>{asking === 'needsInfo' ? 'What are you waiting for?' : 'Note'} (optional)</label
					>
					<Textarea id="{uid}-note" name="reviewNotes" rows={2} value={note} />
				</div>
				{#if problem}<p role="alert" class="text-sm text-destructive">{problem}</p>{/if}
				<AlertDialog.Footer>
					<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
					<AlertDialog.Action type="submit" aria-disabled={busy}
						>{busy ? 'Saving…' : questions[asking].button}</AlertDialog.Action
					>
				</AlertDialog.Footer>
			</form>
		{/if}
	</AlertDialog.Content>
</AlertDialog.Root>
