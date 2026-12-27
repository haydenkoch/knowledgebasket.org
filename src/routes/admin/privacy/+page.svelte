<script lang="ts">
	import { lostText } from '$lib/components/organisms/admin/editor-support';
	import { tick } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import { enhance } from '$app/forms';
	import { toast } from 'svelte-sonner';
	import { shortDate } from '$lib/admin/labels';
	import AdminPageHeader from '$lib/components/organisms/admin/AdminPageHeader.svelte';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Request = (typeof data.requests)[number];
	type Task = 'fulfilled' | 'declined' | 'files';
	const kinds: Record<string, { name: string; first: string; declined: string }> = {
		remove_content: {
			name: 'Remove a listing',
			first: 'Closing does not remove the listing. Remove it first.',
			declined: 'The listing stays as it is.'
		},
		correct_content: {
			name: 'Correct a listing',
			first: 'Closing does not change the listing. Correct it first.',
			declined: 'The listing stays as it is.'
		},
		opt_out_marketing: {
			name: 'Stop marketing messages',
			first: 'Closing does not stop the messages. Take them off the mailing list first.',
			declined: 'They keep getting messages.'
		}
	};

	let replies = $state<Record<string, string>>({});
	let asking = $state.raw<{ task: Task; item?: Request } | null>(null);
	let open = $state(false);
	let working = $state(false);
	let problem = $state('');
	/** The reply was left empty. */
	let missing = $state(false);
	let closed = false;
	let list: HTMLElement;

	function ask(task: Task, item?: Request) {
		asking = { task, item };
		problem = '';
		missing = false;
		open = true;
	}
	/** People type these addresses, so only pages on this site become links. */
	function onThisSite(address: string) {
		try {
			return new URL(address).origin === page.url.origin;
		} catch {
			return false;
		}
	}
	beforeNavigate(({ cancel, willUnload }) => {
		const typed = data.requests.some(({ id }) => replies[id]?.trim());
		if (typed && (willUnload || !confirm('Leave without sending your reply?'))) cancel();
	});
</script>

<svelte:head><title>Privacy requests | KB Admin</title></svelte:head>

<div class="max-w-4xl pb-8">
	<AdminPageHeader title="Privacy requests" count={data.requests.length} />
	{#if data.pendingErasures}
		<div
			class="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 text-sm"
		>
			<p class="min-w-0 flex-1 basis-64">
				{data.pendingErasures === 1
					? '1 deleted account still has'
					: `${data.pendingErasures} deleted accounts still have`}
				uploaded files in storage. The deletion is not complete until they are removed.
			</p>
			<Button type="button" size="sm" onclick={() => ask('files')}>Remove files…</Button>
		</div>
	{/if}
	<div
		bind:this={list}
		tabindex="-1"
		role="group"
		aria-label="Waiting requests"
		class="divide-y border-t outline-none"
	>
		{#each data.requests as item (item.id)}
			<section aria-labelledby="request-{item.id}" class="space-y-2 py-4 text-sm wrap-anywhere">
				<div>
					<h2 id="request-{item.id}" class="font-medium">{item.subject}</h2>
					<p class="text-[0.8125rem] text-[var(--mid)]">
						{kinds[item.type]?.name ?? 'Privacy request'}
						<span class="ml-2">{shortDate(item.requestedAt)}</span>
					</p>
				</div>
				<p class="max-w-prose whitespace-pre-wrap">{item.message}</p>
				{#if item.url}
					<p>
						{#if onThisSite(item.url)}<a
								class="font-medium text-link hover:text-primary"
								href={item.url}
								target="_blank"
								rel="noopener noreferrer">{item.url}</a
							>{:else}{item.url}{/if}
					</p>
				{/if}
				<div class="flex flex-wrap items-center gap-2 pt-1">
					<Button type="button" size="sm" variant="outline" onclick={() => ask('fulfilled', item)}
						>Close as done…</Button
					>
					<Button type="button" size="sm" variant="ghost" onclick={() => ask('declined', item)}
						>Decline…</Button
					>
					{#if replies[item.id]?.trim()}<span class="text-[0.8125rem] text-[var(--mid)]"
							>Reply not sent yet</span
						>{/if}
				</div>
			</section>
		{:else}
			<p class="py-3 text-sm text-[var(--mid)]" role="status">
				Nothing is waiting. Requests to correct or remove a listing appear here for you to answer.
			</p>
		{/each}
	</div>
</div>

<AlertDialog.Root bind:open>
	<AlertDialog.Content
		busy={working}
		onOpenAutoFocus={(event) => {
			if (!asking?.item) return;
			event.preventDefault();
			document.getElementById('response')?.focus();
		}}
		onCloseAutoFocus={(event) => {
			// The button that opened this is gone with its request.
			if (!closed) return;
			closed = false;
			event.preventDefault();
			void tick().then(() => list.focus());
		}}
	>
		{#if asking}
			{@const { task, item } = asking}
			{@const kind = item && kinds[item.type]}
			<form
				method="POST"
				action={task === 'files' ? '?/retryErasures' : '?/resolve'}
				class="grid gap-4"
				use:enhance={({ cancel }) => {
					if (working) return cancel();
					missing = !!item && !replies[item.id]?.trim();
					if (missing) {
						cancel();
						return document.getElementById('response')?.focus();
					}
					working = true;
					problem = '';
					return async ({ result, update }) => {
						try {
							if (result.type === 'failure')
								problem = String(result.data?.error ?? 'That did not work. Try again.');
							else if (result.type === 'error') problem = lostText(result);
							else {
								closed = result.type === 'success';
								if (item) delete replies[item.id];
								await update({ reset: false });
								open = false;
								toast.success(
									task === 'files'
										? 'Files removed'
										: task === 'declined'
											? 'Request declined'
											: 'Request closed as done'
								);
							}
						} finally {
							// Not before the page is up to date, or the question could be sent twice.
							working = false;
						}
					};
				}}
			>
				<AlertDialog.Header>
					<AlertDialog.Title
						>{task === 'files'
							? 'Remove the remaining files?'
							: task === 'declined'
								? `Decline “${item?.subject}”?`
								: `Close “${item?.subject}” as done?`}</AlertDialog.Title
					>
					<AlertDialog.Description>
						{#if task === 'files'}
							Uploads that belonged to deleted accounts are removed for good. This cannot be undone.
						{:else}
							{task === 'declined' ? kind?.declined : kind?.first} They see your reply in their account.
							No email is sent, and you cannot reopen the request.
						{/if}
					</AlertDialog.Description>
				</AlertDialog.Header>
				{#if item}
					<input type="hidden" name="id" value={item.id} />
					<input type="hidden" name="status" value={task} />
					<div class="space-y-1">
						<Label for="response">Your reply</Label>
						<Textarea
							id="response"
							name="response"
							bind:value={() => replies[item.id] ?? '', (text) => (replies[item.id] = text)}
							maxlength={2000}
							readonly={working}
							aria-required="true"
							aria-invalid={missing || undefined}
							aria-describedby={missing ? 'missing' : undefined}
							oninput={() => (missing = false)}
							rows={4}
						/>
						{#if missing}<p id="missing" role="alert" class="text-sm text-destructive">
								Write a reply first. They see it in their account.
							</p>{/if}
					</div>
				{/if}
				{#if problem}<p role="alert" class="text-sm text-destructive">{problem}</p>{/if}
				<AlertDialog.Footer>
					<AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
					<Button
						type="submit"
						aria-disabled={working}
						variant={task === 'files' ? 'destructive' : 'default'}
						>{task === 'files'
							? 'Remove files'
							: task === 'declined'
								? 'Decline request'
								: 'Close as done'}</Button
					>
				</AlertDialog.Footer>
			</form>
		{/if}
	</AlertDialog.Content>
</AlertDialog.Root>
