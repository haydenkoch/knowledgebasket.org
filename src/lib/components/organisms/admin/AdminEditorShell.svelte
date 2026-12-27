<script lang="ts" module>
	// Saving a new listing opens its own page. A phone stays on the side it was showing.
	let keepDetails = false;
	/** Where the person was working, so they can carry on there. */
	let keepPlace: { id: string; at?: number | null; done: string } | undefined;
</script>

<script lang="ts">
	import { IsMobile } from '$lib/hooks/is-mobile.svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { enhance } from '$app/forms';
	import { toast } from 'svelte-sonner';
	import type { SubmitFunction } from '@sveltejs/kit';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Eye from '@lucide/svelte/icons/eye';
	import PanelRight from '@lucide/svelte/icons/panel-right';
	import Maximize2 from '@lucide/svelte/icons/maximize-2';
	import Minimize2 from '@lucide/svelte/icons/minimize-2';
	import { flushSync, onMount, setContext, tick, type Snippet } from 'svelte';
	import { formatDateTime } from '$lib/admin/labels';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { Button, buttonVariants } from '$lib/components/ui/button/index.js';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';
	import AdminEditorSection from './AdminEditorSection.svelte';
	import AdminSubmissionContextCard from './AdminSubmissionContextCard.svelte';
	import Disclosure from './Disclosure.svelte';
	import EditorCover from './EditorCover.svelte';
	import StatusBadge from './StatusBadge.svelte';
	import SwitchField from './SwitchField.svelte';
	import TextField from './TextField.svelte';
	import {
		changedFields,
		editorAction,
		fieldIn,
		keepFocus,
		overlayOpen,
		readFields,
		readTyping,
		type EditorChange,
		type EditorCheck,
		type EditorField,
		lostText
	} from './editor-support';
	import { stillSaving } from './unsaved-changes.svelte';

	type Listing = {
		id?: string;
		slug?: string;
		status?: string;
		imageUrl?: string;
		logoUrl?: string;
		imageUrls?: string[];
		adminNotes?: string;
		featured?: boolean;
		unlisted?: boolean;
		updatedAt?: string | null;
		publishedAt?: string | null;
		rejectionReason?: string;
	};
	type Submission = {
		createdAt?: string | null;
		submitterName?: string | null;
		submitterEmail?: string | null;
		contactName?: string | null;
		contactEmail?: string | null;
		contactPhone?: string | null;
	};
	let {
		children,
		sidebar,
		technical,
		section,
		noun,
		listing,
		title,
		titlePlaceholder,
		titleField = 'title',
		extraStatus,
		canClone = false,
		featuredBy,
		submission,
		check
	}: {
		children: Snippet;
		sidebar: Snippet;
		/** Rarely needed fields, shown under "Technical details". */
		technical?: Snippet;
		section: 'events' | 'jobs' | 'funding' | 'red-pages' | 'toolbox';
		/** What staff call one of these: "event", "job". */
		noun: string;
		/** Absent for a new listing. */
		listing?: Listing | null;
		title: string;
		titlePlaceholder: string;
		titleField?: 'title' | 'name';
		extraStatus?: 'closed' | 'cancelled';
		canClone?: boolean;
		/** A curated list that features this listing even with the switch off. */
		featuredBy?: string;
		submission?: Submission | null;
		/** What still needs attention, as the form stands now. */
		check: (data: FormData) => EditorCheck[];
	} = $props();
	/** Menu items for small windows only. Hidden by CSS, one would stop the arrow keys. */
	const narrow = new IsMobile(1024);

	const status = $derived(listing ? (listing.status ?? 'draft') : null);
	const live = $derived(
		status === 'published' && listing?.slug ? `/${section}/${listing.slug}` : null
	);
	const previewHref = $derived(listing?.id ? `/admin/preview/${section}/${listing.id}` : null);
	const wasPublic = $derived(status === 'published');
	/** Whether the public can see this, and whether what is on screen is what they see. */
	const standing = $derived.by(() => {
		if (submitting) return 'Saving…';
		if (dirty) return wasPublic ? 'Changes not live yet' : 'Unsaved changes';
		if (wasPublic)
			return listing?.unlisted ? 'Live for people with the link' : 'All changes are live';
		if (!status) return 'New draft';
		if (status === 'closed') return 'Saved, no longer in the public list';
		return status === 'draft' || status === 'pending' ? 'Saved, not public yet' : 'Saved';
	});

	/** Bound, so that words typed before the page finished loading stay. */
	let titleText = $derived(
		// An import that has to be added by hand brings its name along.
		listing ? title : title || (page.url.searchParams.get('title') ?? '')
	);
	let titleBox = $state<HTMLTextAreaElement>();
	let titleWidth = $state(0);
	// Older Safari has no `field-sizing`: there a long title would show its first line only.
	$effect(() => {
		void [titleText, titleWidth];
		if (!titleBox || CSS.supports('field-sizing', 'content')) return;
		titleBox.style.height = 'auto';
		titleBox.style.height = `${titleBox.scrollHeight}px`;
	});
	let form = $state<HTMLFormElement | null>(null);
	let focused = $state(false);
	let details = $state(keepDetails);
	keepDetails = false;
	let submitting = $state(false);
	let error = $state('');
	let conflict = $state(false);
	let errorNotice = $state<HTMLParagraphElement>();
	let baseline: Map<string, EditorField> | undefined;
	let fields = $state.raw(new Map<string, EditorField>());
	setContext('editor-fields', () => fields);
	let changes = $state<EditorChange[]>([]);
	let checks: EditorCheck[] = [];
	/**
	 * What the lists on the page show. Pressing a control also leaves the field before it; if a
	 * list shrank right then, the control would move away and the press would miss it.
	 */
	let listed = $state.raw<EditorCheck[]>([]);
	let pressing = false;
	/** A published listing already has what it needs, so only real mistakes are left to show. */
	const needed = $derived(listed.filter(({ empty, needed }) => !empty || (needed && !wasPublic)));
	// A new listing is mostly empty, so this would only repeat the form.
	const optional = $derived(
		listing && !wasPublic ? listed.filter(({ empty, needed }) => empty && !needed) : []
	);
	const dirty = $derived(changes.length > 0);
	/** Everything on screen is already stored. */
	const settled = $derived(!!status && !dirty);
	let next = $derived(status ?? 'draft');
	let reason = $derived(listing?.rejectionReason ?? '');
	setContext('editor-can-wait', () => next === 'draft' || (wasPublic && next !== 'published'));

	async function recompute() {
		await tick();
		if (!form) return;
		checks = check(new FormData(form));
		if (!pressing) listed = checks;
		fields = readFields(form);
		if (baseline) changes = changedFields(baseline, fields);
	}
	function edited() {
		// Someone else's save still stands in the way after more typing.
		if (!conflict) error = '';
		void recompute();
	}
	/** The click comes right after the release, so wait for it before anything moves. */
	function released() {
		if (!pressing) return;
		setTimeout(() => {
			pressing = false;
			listed = checks;
		});
	}
	async function syncBaseline(opening = false) {
		await tick();
		if (!form) return;
		baseline = readFields(form, opening);
		// A date typed before the page finished loading was never read as one.
		if (opening)
			for (const date of form.querySelectorAll('input[data-typing]'))
				for (const box of date.parentElement!.querySelectorAll('input:not([type=hidden])'))
					if (box !== document.activeElement)
						box.dispatchEvent(new Event('change', { bubbles: true }));
		await recompute();
	}

	/** Bring a field into view wherever it sits, and put the cursor in it. */
	async function jumpTo(field: string) {
		let target = document.getElementById(field);
		if (!target || !form?.contains(target)) return;
		if (target.hidden || (target instanceof HTMLInputElement && target.type === 'hidden')) {
			const place = target.parentElement;
			// Writing that has not been started opens from its "Add" button.
			place?.querySelector<HTMLElement>(':scope > button')?.click();
			await tick();
			target = place?.querySelector<HTMLElement>('[role=textbox],textarea:not([hidden])') ?? target;
		}
		target.parentElement?.closest<HTMLElement>('[hidden]')?.removeAttribute('hidden');
		revealPanel(target);
		await tick();
		target.focus({ preventScroll: true });
		const side = matchMedia('(min-width: 64rem)').matches && target.closest('aside');
		// Beside the writing, start from the top so the first fields are not cut off.
		if (side) side.scrollTop = 0;
		target.scrollIntoView({ block: side ? 'nearest' : 'center' });
	}
	function revealPanel(field: HTMLElement) {
		for (
			let section = field.closest('details');
			section;
			section = section.parentElement?.closest('details') ?? null
		)
			section.open = true;
		flushSync(() => {
			details = !!field.closest('aside');
			if (details) focused = false;
		});
	}

	async function showSaveError(message: string, first = message) {
		submitting = false;
		focused = false;
		// Leaving a field counts as an edit, which would clear the message.
		if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
		error = message;
		await tick();
		errorNotice?.focus();
		const field = !conflict && fieldIn(first);
		// The form may know which part of the field is wrong.
		const exact = checks.find((item) => !item.empty && field && item.field.startsWith(field));
		if (field) await jumpTo(exact?.field ?? (field === 'title' ? titleField : field));
	}

	/** Says that it is saved, with the way to the public page when there is one. */
	function say(done: string) {
		const href = live;
		toast.success(
			done,
			href
				? { action: { label: 'View on site', onClick: () => window.open(href, '_blank') } }
				: undefined
		);
	}

	const save: SubmitFunction = ({ cancel }) => {
		if (submitting || (settled && next === status)) return cancel();
		const saved = next === status ? 'Changes saved' : savedAs[next];
		const place = document.activeElement;
		const at = place instanceof HTMLTextAreaElement ? place.selectionStart : null;
		conflict = false;
		submitting = true;
		error = '';
		return async ({ result, update }) => {
			try {
				if (result.type === 'error') {
					await showSaveError(
						listing || result.status === 401 || result.status === 403
							? lostText(result)
							: 'That was not confirmed. Check your connection, and look in the list before you try again.'
					);
					return;
				}
				if (result.type === 'failure') {
					conflict = result.status === 409;
					const issues: string[] = result.data?.issues ?? [];
					await showSaveError(
						issues.length > 1
							? issues.map((issue) => issue.replace(/[^.!?/]$/, '$&.')).join(' ')
							: String(result.data?.error ?? 'Check your entries and try again.'),
						issues[0]
					);
					return;
				}
				if (result.type === 'redirect') {
					keepDetails = details;
					keepPlace = {
						id: place?.id || 'save-listing',
						at,
						done: next === 'published' ? 'Published' : 'Draft saved'
					};
					changes = [];
					// The listing takes the place of the form it came from, so going back opens the list
					// and not an empty form.
					await goto(result.location, { replaceState: true, invalidateAll: true });
					return;
				}
				await update({ reset: false });
				if (result.type === 'success') {
					await syncBaseline();
					say(saved);
				}
			} finally {
				submitting = false;
				next = status ?? 'draft';
			}
		};
	};
	function submitAs(target: string) {
		flushSync(() => (next = target));
		form?.requestSubmit();
		// The browser stopped the save to point at a field.
		if (!submitting) next = status ?? 'draft';
	}

	const Noun = $derived(noun[0].toUpperCase() + noun.slice(1));
	const savedAs = $derived<Record<string, string>>({
		published: 'Published',
		draft: 'Moved to drafts',
		pending: 'Sent to review',
		cancelled: `${Noun} cancelled`,
		closed: `${Noun} closed`,
		rejected: `${Noun} rejected`
	});
	const outcomes = $derived(
		(
			[
				['published', 'Publish'],
				['draft', wasPublic ? 'Unpublish and move to drafts' : 'Move to drafts'],
				['pending', wasPublic ? 'Unpublish and send to review' : 'Send to review'],
				...(extraStatus
					? [[extraStatus, extraStatus === 'closed' ? `Close ${noun}` : `Cancel ${noun}`]]
					: []),
				['rejected', 'Reject']
			] as [string, string][]
		).filter(
			([value]) =>
				value !== status && (value !== 'published' || (status !== 'draft' && status !== 'pending'))
		)
	);
	const primary = $derived(!status || status === 'draft' || status === 'pending');

	/** The outcome waiting for a yes. */
	let asking = $state('');
	const named = $derived(title ? `“${title}”` : `this ${noun}`);
	const question = $derived(
		{
			draft: {
				title: `Unpublish ${named}?`,
				text: 'It leaves the public site straight away and goes back to drafts. Your changes are saved.',
				action: 'Unpublish'
			},
			pending: {
				title: `Unpublish ${named}?`,
				text: 'It leaves the public site straight away and waits in the inbox. Your changes are saved.',
				action: 'Unpublish'
			},
			cancelled: {
				title: `Cancel ${named}?`,
				text: 'It leaves the public list straight away, and its page says it is cancelled. You can publish it again later.',
				action: `Cancel ${noun}`
			},
			closed: {
				title: `Close ${named}?`,
				text: 'It leaves the public list straight away. You can publish it again later.',
				action: `Close ${noun}`
			},
			rejected: {
				title: `Reject ${named}?`,
				text:
					status === 'pending'
						? 'It stays off the site. A contributor who submitted it is emailed that it was declined.'
						: `${wasPublic ? 'It leaves the public site straight away.' : 'It stays off the site.'} Your changes are saved.`,
				action: 'Reject'
			},
			delete: {
				title: `Delete ${named}?`,
				text: `This removes it for good and cannot be undone.${wasPublic ? ' To take it off the site but keep it, choose Unpublish instead.' : ''}`,
				action: 'Delete'
			}
		}[asking]
	);
	const asks = (outcome: string) =>
		wasPublic || ['cancelled', 'closed', 'rejected'].includes(outcome);
	function choose(outcome: string) {
		if (asks(outcome)) asking = outcome;
		else submitAs(outcome);
	}
	const blocked = 'Save or discard your changes first.';
	let acting = $state(false);
	let problem = $state('');
	const act =
		(done: string): SubmitFunction =>
		({ cancel }) => {
			if (acting) return cancel();
			acting = true;
			problem = '';
			return async ({ result, update }) => {
				acting = false;
				if (result.type === 'error') {
					// Leave the question and any typed reason in place for another try.
					if (asking) problem = lostText(result);
					else toast.error(lostText(result));
					return;
				}
				asking = '';
				if (result.type === 'failure')
					toast.error(String(result.data?.error ?? 'That did not work. Try again.'));
				else toast.success(done);
				if (result.type === 'redirect') changes = [];
				await update();
				if (result.type === 'success') await syncBaseline();
				else if (result.type === 'redirect') void keepFocus();
			};
		};
	let cloneForm = $state<HTMLFormElement>();

	beforeNavigate(({ cancel, willUnload }) => {
		if (willUnload || !dirty) return;
		if (!confirm(submitting ? stillSaving : 'Leave without saving your changes?')) cancel();
	});
	onMount(() => {
		if (keepPlace) {
			say(keepPlace.done);
			void carryOn(keepPlace);
		}
		keepPlace = undefined;
		void syncBaseline(true).then(() => {
			// "Fix listing" in the inbox links to the field that needs work.
			if (location.hash) void jumpTo(decodeURIComponent(location.hash.slice(1)));
		});
		function guard(event: SubmitEvent) {
			if (event.target === form || !(event.target instanceof HTMLFormElement)) return;
			if (
				(submitting || dirty) &&
				!event.target.hasAttribute('data-allow-unsaved') &&
				event.target.closest('#admin-main,[role=alertdialog]')
			) {
				event.preventDefault();
				event.stopImmediatePropagation();
				toast.error(blocked);
			}
		}
		document.addEventListener('submit', guard, true);
		return () => document.removeEventListener('submit', guard, true);
	});
	async function carryOn({ id, at }: NonNullable<typeof keepPlace>) {
		await keepFocus(() => document.getElementById(id));
		const place = document.activeElement;
		if (place?.id !== id) return;
		if (place instanceof HTMLTextAreaElement && at != null) place.setSelectionRange(at, at);
		else if (place instanceof HTMLElement && place.isContentEditable) {
			getSelection()?.selectAllChildren(place);
			getSelection()?.collapseToEnd();
		}
	}
	function shortcut(event: KeyboardEvent) {
		if (event.key === 'Escape' && focused && !event.defaultPrevented && !overlayOpen()) {
			focused = false;
			return;
		}
		if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return;
		event.preventDefault();
		if (submitting || overlayOpen()) return;
		readTyping(form);
		if (status !== 'published') form?.requestSubmit();
		// The shortcut is easy to press by habit, so it never changes the public page.
		else if (dirty) toast.info(`Choose ${editorAction(status, status)} to put your changes live.`);
	}

	function revealInvalid(event: Event) {
		const field = event.target;
		if (
			field instanceof HTMLElement &&
			field === form?.querySelector('input:invalid,select:invalid,textarea:invalid')
		) {
			// A hidden address field cannot show its message.
			field.closest<HTMLElement>('[hidden]')?.removeAttribute('hidden');
			revealPanel(field);
		}
	}
	let writingPosition = 0;
	async function switchPanel() {
		if (!details) writingPosition = window.scrollY;
		details = !details;
		await tick();
		window.scrollTo(0, details ? 0 : writingPosition);
	}
</script>

<svelte:window
	onkeydown={shortcut}
	onmousedowncapture={() => (pressing = true)}
	onmouseupcapture={released}
	ondragendcapture={released}
	onkeydowncapture={released}
	onbeforeunload={(event) => {
		if (dirty) event.preventDefault();
	}}
/>

<h1 class="sr-only">{title || titlePlaceholder}</h1>
<div
	class="sticky {focused
		? 'top-[calc(3rem+1px)] lg:top-0'
		: 'top-[calc(3rem+1px)]'} z-20 flex flex-wrap items-center gap-2 border-b border-border bg-white pt-3 pb-2"
>
	{#if details}<p aria-hidden="true" class="w-full truncate font-semibold lg:hidden">
			{fields.get(titleField)?.text || title || titlePlaceholder}
		</p>{/if}
	<div class="flex items-center gap-2 max-sm:order-last max-sm:w-full">
		{#if status}<StatusBadge {status} />{/if}
		<span class="text-sm text-[var(--mid)]" role="status">{standing}</span>
	</div>
	<div class="ml-auto flex flex-wrap items-center justify-end gap-2 max-[22.5rem]:gap-1">
		<Button
			size="icon-sm"
			variant="ghost"
			type="button"
			class="hidden lg:inline-flex"
			aria-label={focused ? 'Exit focus' : 'Focus'}
			title={focused ? 'Show the sidebars' : 'Hide everything but the writing'}
			aria-pressed={focused}
			onclick={() => (focused = !focused)}
			>{#if focused}<Minimize2 />{:else}<Maximize2 />{/if}</Button
		>
		{#if listing}
			<DropdownMenu.Root>
				<DropdownMenu.Trigger
					aria-label="More actions"
					disabled={submitting}
					class={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}
					><Ellipsis class="size-4" /></DropdownMenu.Trigger
				>
				<DropdownMenu.Content align="end" class="w-68">
					{#if live && narrow.current}<DropdownMenu.Item
							>{#snippet child({ props })}<a {...props} href={live} target="_blank" rel="noreferrer"
									>View on site</a
								>{/snippet}</DropdownMenu.Item
						>{/if}
					{#if previewHref && (live || narrow.current)}<DropdownMenu.Item
							>{#snippet child({ props })}<a
									{...props}
									href={previewHref}
									target="_blank"
									rel="noreferrer">Preview saved version</a
								>{/snippet}</DropdownMenu.Item
						>{/if}
					{#if canClone}<DropdownMenu.Item onSelect={() => cloneForm?.requestSubmit()}
							>Make a copy</DropdownMenu.Item
						>{/if}
					{#if canClone || (live && previewHref) || (narrow.current && (live || previewHref))}
						<DropdownMenu.Separator />
					{/if}
					{#each outcomes as [value, text] (value)}
						<DropdownMenu.Item onSelect={() => choose(value)}
							>{text}{asks(value) ? '…' : ''}</DropdownMenu.Item
						>
					{/each}
					<DropdownMenu.Separator />
					<DropdownMenu.Item onSelect={() => (asking = 'delete')}>Delete…</DropdownMenu.Item>
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		{/if}
		<Button
			size="sm"
			type="button"
			variant="ghost"
			class="px-2 lg:hidden"
			aria-controls="editor-details"
			aria-expanded={details}
			onclick={switchPanel}
			>{#if !details}<PanelRight class="size-4 max-[22.5rem]:hidden" />{/if}{details
				? 'Write'
				: 'Details'}</Button
		>
		{#if live}<Button
				href={live}
				target="_blank"
				rel="noreferrer"
				size="sm"
				variant="ghost"
				class="hidden lg:inline-flex"><Eye class="size-4" />View on site</Button
			>{:else if previewHref}<Button
				href={previewHref}
				target="_blank"
				rel="noreferrer"
				size="sm"
				variant="ghost"
				class="hidden lg:inline-flex"
				title="Preview saved version"
				aria-label="Preview saved version"><Eye class="size-4" />Preview</Button
			>{/if}
		<Button
			id="save-listing"
			size="sm"
			form="listing-editor"
			type="submit"
			variant={primary ? 'outline' : 'default'}
			aria-disabled={submitting || settled}
			>{#if status === 'pending'}<span>Save <span class="max-sm:sr-only">corrections</span></span
				>{:else if primary}<span>Save <span class="max-sm:sr-only">draft</span></span
				>{:else}{editorAction(status, status ?? 'draft')}{/if}</Button
		>
		{#if primary}
			<Button size="sm" type="button" disabled={submitting} onclick={() => submitAs('published')}
				>Publish</Button
			>
		{/if}
	</div>
	{#if error}<p
			bind:this={errorNotice}
			role="alert"
			tabindex="-1"
			class="w-full text-sm text-destructive max-sm:order-last"
		>
			{error}
			{#if conflict}<a
					class="ml-1 font-semibold text-link"
					href={form?.action.split('?')[0]}
					target="_blank"
					rel="noreferrer">Open the saved version</a
				>{/if}
		</p>{/if}
</div>

{#if canClone && listing}<form
		bind:this={cloneForm}
		hidden
		method="POST"
		action="?/clone"
		use:enhance={act('Copy made. You are now editing the copy.')}
	></form>{/if}

<AlertDialog.Root
	bind:open={() => !!asking, (open) => !open && (asking = '')}
	onOpenChangeComplete={(open) => !open && (problem = '')}
>
	<AlertDialog.Content busy={acting}>
		<AlertDialog.Header>
			<AlertDialog.Title class="wrap-anywhere">{question?.title}</AlertDialog.Title>
			<AlertDialog.Description>{question?.text}</AlertDialog.Description>
		</AlertDialog.Header>
		{#if problem}<p role="alert" class="text-sm text-destructive">{problem}</p>{/if}
		{#if asking === 'delete'}
			<form method="POST" action="?/delete" data-allow-unsaved use:enhance={act(`${Noun} deleted`)}>
				<AlertDialog.Footer>
					<AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
					<AlertDialog.Action
						type="submit"
						aria-disabled={acting}
						class={buttonVariants({ variant: 'destructive' })}>Delete</AlertDialog.Action
					>
				</AlertDialog.Footer>
			</form>
		{:else if asking === 'rejected' && status === 'pending' && !dirty}
			<!-- Rejecting as sent in works even when required details are missing. -->
			<form method="POST" action="?/reject" class="space-y-4" use:enhance={act(`${Noun} rejected`)}>
				<div class="space-y-1">
					<label for="reject-reason" class="text-sm font-medium">Reason (optional)</label>
					<Textarea id="reject-reason" name="reason" rows={2} aria-describedby="reject-hint" />
					<p id="reject-hint" class="text-xs text-[var(--mid)]">Kept with the listing for staff</p>
				</div>
				<AlertDialog.Footer>
					<AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
					<AlertDialog.Action type="submit" aria-disabled={acting}>Reject</AlertDialog.Action>
				</AlertDialog.Footer>
			</form>
		{:else}
			{#if asking === 'rejected'}
				<div class="space-y-1">
					<label for="reject-reason" class="text-sm font-medium">Reason (optional)</label>
					<Textarea
						id="reject-reason"
						rows={2}
						bind:value={reason}
						aria-describedby="reject-hint"
					/>
					<p id="reject-hint" class="text-xs text-[var(--mid)]">Kept with the listing for staff</p>
				</div>
			{/if}
			<AlertDialog.Footer>
				<!-- "Cancel" next to "Cancel event" would not say which is which. -->
				<AlertDialog.Cancel>{asking === 'cancelled' ? `Keep ${noun}` : 'Cancel'}</AlertDialog.Cancel
				>
				<AlertDialog.Action
					onclick={() => {
						const outcome = asking;
						asking = '';
						submitAs(outcome);
					}}>{question?.action}</AlertDialog.Action
				>
			</AlertDialog.Footer>
		{/if}
	</AlertDialog.Content>
</AlertDialog.Root>

{#snippet todo(title: string, items: EditorCheck[], line: string)}
	{#if items.length}
		<div class="{line} py-3">
			<h2 class="text-sm font-semibold">{title}</h2>
			<ul class="mt-1 flex flex-wrap gap-x-4">
				{#each items as item (item.field + item.label)}
					<li>
						<button
							type="button"
							class="flex min-h-8 items-center rounded-md text-left text-sm text-link hover:text-primary"
							onclick={() => jumpTo(item.field)}>{item.label}</button
						>
					</li>
				{/each}
			</ul>
		</div>
	{/if}
{/snippet}

<form
	id="listing-editor"
	data-focused={focused || undefined}
	oninvalidcapture={revealInvalid}
	bind:this={form}
	method="POST"
	enctype="multipart/form-data"
	action={listing ? '?/update' : undefined}
	use:enhance={save}
	oninput={edited}
	onchange={edited}
	class="grid items-start {focused
		? ''
		: 'lg:grid-cols-[minmax(0,1fr)_min(20rem,45%)]'} [&_input]:scroll-mt-40 [&_textarea]:scroll-mt-40"
>
	<input type="hidden" name="status" value={next} data-unlisted />
	{#if status}
		<input type="hidden" name="loadedStatus" value={status} />
		<input type="hidden" name="loadedUpdatedAt" value={listing?.updatedAt ?? ''} />
	{/if}
	<div
		inert={submitting}
		class="mx-auto w-full max-w-[46rem] min-w-0 py-4 sm:py-6 lg:block lg:px-7 xl:px-10"
		class:hidden={details}
	>
		{#if section === 'red-pages'}
			<EditorCover kind="logo" field="logoUrl" imageUrl={listing?.logoUrl} {status} />
		{:else}
			<!-- The public job and funding pages show this picture as the employer's or funder's logo. -->
			<EditorCover
				kind={section === 'jobs' || section === 'funding' ? 'logo' : 'cover picture'}
				imageUrl={listing?.imageUrl}
				{status}
			/>
		{/if}
		<div data-label={titlePlaceholder}>
			<!-- A new listing opens ready to type its title. -->
			<!-- svelte-ignore a11y_autofocus -->
			<textarea
				autofocus={!listing}
				id={titleField}
				name={titleField}
				rows="1"
				aria-label={titlePlaceholder}
				required
				bind:value={titleText}
				bind:this={titleBox}
				bind:clientWidth={titleWidth}
				data-stored={title}
				placeholder={titlePlaceholder}
				class="mb-3 block field-sizing-content w-full resize-none rounded-sm bg-transparent text-[1.75rem] leading-tight font-bold tracking-tight text-foreground placeholder:font-semibold placeholder:text-[var(--mid)]/70 focus-visible:outline-none sm:text-4xl"
				onkeydown={(e) => {
					if (e.key === 'Enter' && !e.isComposing) {
						e.preventDefault();
						e.currentTarget
							.closest('form')
							?.querySelector<HTMLElement>(
								'[contenteditable=true],iframe,textarea:not([name=title],[name=name],[hidden])'
							)
							?.focus();
					}
				}}
			></textarea>
		</div>
		{@render children()}
	</div>
	<aside
		id="editor-details"
		aria-label="Listing details"
		class:hidden={!details}
		inert={submitting}
		class="min-w-0 pb-8 lg:sticky lg:top-25.5 {focused
			? 'lg:hidden'
			: 'lg:block'} lg:-mb-6 lg:max-h-[calc(100dvh-6.375rem)] lg:min-h-[calc(100dvh-6.375rem)] lg:overflow-y-auto lg:overscroll-contain lg:border-l lg:border-border lg:px-4"
	>
		{@render todo(wasPublic ? 'Needs a look' : 'Needed to publish', needed, 'border-b')}
		<div class="grid min-w-0 gap-3 py-4">
			{#if status === 'rejected'}
				<div data-label="Reason for rejecting" class="space-y-1">
					<label for="rejectionReason" class="text-sm font-medium">Reason for rejecting</label>
					<Textarea id="rejectionReason" name="rejectionReason" rows={2} bind:value={reason} />
				</div>
			{:else}<input
					type="hidden"
					name="rejectionReason"
					data-label="Reason for rejecting"
					value={reason}
				/>{/if}
			{@render sidebar()}
		</div>
		<AdminEditorSection storageKey="{section}:pictures" title="More pictures">
			{#if section === 'red-pages'}<EditorCover imageUrl={listing?.imageUrl} {status} />{/if}
			<TextField
				name="imageUrls"
				label="Picture links"
				rows={3}
				value={listing?.imageUrls?.join('\n')}
				hint="One link per line"
			/>
		</AdminEditorSection>
		<AdminEditorSection storageKey="{section}:admin" title="Visibility and notes">
			<!-- Only events are shown as featured. The others keep what was stored. -->
			{#if section === 'events'}<SwitchField
					name="featured"
					label="Featured"
					hint={featuredBy && `Featured by the list “${featuredBy}” even when this is off`}
					checked={listing?.featured ?? false}
				/>{:else if listing?.featured}<input type="hidden" name="featured" value="on" />{/if}
			<SwitchField
				name="unlisted"
				label="Unlisted"
				hint="Only people with the link can find it"
				checked={listing?.unlisted ?? false}
			/>
			<TextField
				name="adminNotes"
				label="Staff notes"
				rows={3}
				value={listing?.adminNotes}
				hint="Never shown to the public"
			/>
		</AdminEditorSection>
		{#if listing || technical}
			<AdminEditorSection
				storageKey="{section}:technical"
				title="Technical details"
				summary={false}
			>
				{#if listing}<TextField
						name="slug"
						label="Web address ending"
						value={listing.slug}
						hint={section === 'events'
							? 'The old address keeps working'
							: 'Changing it breaks links people have saved'}
					/>{/if}
				{@render technical?.()}
			</AdminEditorSection>
		{/if}
		<!-- Last, so the fields above stay where they are when it appears. -->
		{@render todo('Still to add', optional, 'border-t')}
		{#if listing}
			<div class="grid gap-1 border-t py-3 text-sm wrap-anywhere text-[var(--mid)]">
				{#if listing.publishedAt}<p>Published {formatDateTime(listing.publishedAt)}</p>{/if}
				{#if listing.updatedAt}<p>Last saved {formatDateTime(listing.updatedAt)}</p>{/if}
				{#if live}<a
						class="w-fit font-medium text-link hover:text-primary"
						href={resolve(live as '/')}
						target="_blank"
						rel="noreferrer">View on site</a
					>{/if}
				{#if submission}<AdminSubmissionContextCard {...submission} />{/if}
				{#if dirty}
					<Disclosure title="Unsaved changes" hint={String(changes.length)}>
						<dl class="grid gap-3 text-sm">
							{#each changes as change (change.label)}
								<div>
									<dt class="font-medium text-foreground">{change.label}</dt>
									<dd class="line-clamp-3">Was: {change.before || 'empty'}</dd>
									<dd class="line-clamp-3 text-foreground">Now: {change.after || 'empty'}</dd>
								</div>
							{/each}
						</dl>
					</Disclosure>
				{/if}
			</div>
		{/if}
	</aside>
</form>
