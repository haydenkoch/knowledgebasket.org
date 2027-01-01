<script lang="ts">
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import { friendly, shortDate, statusLabel } from '$lib/admin/labels';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';
	import DirectoryRecord from '$lib/components/organisms/admin/DirectoryRecord.svelte';
	import DirectoryTypeField from '$lib/components/organisms/admin/DirectoryTypeField.svelte';
	import Disclosure from '$lib/components/organisms/admin/Disclosure.svelte';
	import ImageField from '$lib/components/organisms/admin/ImageField.svelte';
	import TextField from '$lib/components/organisms/admin/TextField.svelte';
	import { keepFocus, lostText } from '$lib/components/organisms/admin/editor-support';

	let { data } = $props();
	/**
	 * What the form was filled with, kept while it holds unsaved words and someone else saved.
	 * Saving then says so, as it does without a claim being answered in between.
	 */
	let held = $state.raw<typeof data.organization>();
	const organization = $derived(held?.id === data.organization.id ? held : data.organization);
	let record = $state<DirectoryRecord>();
	type Claim = (typeof data.claimRequests)[number];
	const waiting = $derived(data.claimRequests.filter(({ status }) => status === 'pending'));
	const decided = $derived(data.claimRequests.filter(({ status }) => status !== 'pending'));
	/* A link to one answered request opens the list it is in. */
	let showDecided = $state(
		untrack(() => decided.some(({ id }) => page.url.hash === `#claim-${id}`))
	);
	let asking = $state.raw<{ status: 'approved' | 'denied'; claim: Claim } | null>(null);
	let open = $state(false);
	let busy = $state(false);
	let problem = $state('');
	function ask(status: 'approved' | 'denied', claim: Claim) {
		asking = { status, claim };
		problem = '';
		open = true;
	}
	let logo = $state<FileList>();
	$effect(() => {
		void organization.logoUrl;
		logo = undefined;
	});
</script>

{#snippet request(claim: Claim)}
	<li
		id="claim-{claim.id}"
		class="flex scroll-mt-32 flex-wrap items-start justify-between gap-3 py-3 text-sm target:-mx-3 target:rounded-md target:bg-muted target:px-3"
	>
		<div class="min-w-0 flex-1 basis-60 wrap-anywhere">
			<p class="font-medium">{claim.requesterName}</p>
			<p class="text-[var(--mid)]">
				<a class="hover:text-link" href="mailto:{claim.requesterEmail}">{claim.requesterEmail}</a>
			</p>
			{#if claim.evidence}<p class="mt-1">{claim.evidence}</p>{/if}
			{#if claim.reviewNotes}<p class="mt-1">Reason: {claim.reviewNotes}</p>{/if}
		</div>
		{#if claim.status === 'pending'}
			<div class="flex gap-2">
				<Button type="button" size="sm" variant="ghost" onclick={() => ask('denied', claim)}
					>Reject…</Button
				>
				<Button type="button" size="sm" variant="outline" onclick={() => ask('approved', claim)}
					>Approve as owner…</Button
				>
			</div>
		{:else}
			<span class="text-[var(--mid)]"
				>{friendly({ ...statusLabel, denied: 'Rejected' }, claim.status)}
				{shortDate(claim.reviewedAt)}</span
			>
		{/if}
	</li>
{/snippet}

{#key organization.id}
	<DirectoryRecord
		bind:this={record}
		noun="organization"
		section="organizations"
		record={organization}
		saveAction="?/updateOrganization"
		deleteAction="?/deleteOrganization"
		mergeAction="?/mergeOrganizations"
		mergeText="Members, followers and listings move to this organization, and people who are in both keep their higher role. These entries are then removed for good. Details here stay, and only empty ones are filled in. Check they really are the same organization first."
		listings={data.listings}
		counts={{
			events: data.impact.events,
			funding: data.impact.funding,
			jobs: data.impact.jobs,
			'red-pages': data.impact.redPages,
			toolbox: data.impact.toolbox,
			venues: data.impact.venues
		}}
		matches={data.suggestedMatches.map((match) => ({
			id: match.organization.id,
			name: match.organization.name,
			reasons: match.reasons,
			count: match.usageCount
		}))}
	>
		{#snippet children()}
			<div data-label="Logo">
				<ImageField name="logo" label="Logo" src={organization.logoUrl} bind:files={logo} />
			</div>
			<TextField name="name" label="Name" required value={organization.name} />
			<TextField name="description" label="Description" rows={5} value={organization.description} />
			<TextField
				name="aliases"
				label="Other names"
				rows={2}
				value={(organization.aliases ?? []).join('\n')}
				hint="One per line. Search and imports match these too."
			/>
		{/snippet}
		{#snippet sidebar()}
			<DirectoryTypeField name="orgType" value={organization.orgType} />
			<TextField name="region" label="Region" value={organization.region} />
			<TextField name="address" label="Street address" value={organization.address} />
			<TextField name="city" label="City" value={organization.city} />
			<div class="grid grid-cols-2 gap-3">
				<TextField name="state" label="State" value={organization.state} />
				<TextField name="zip" label="ZIP" value={organization.zip} />
			</div>
			<TextField name="website" label="Website" type="url" value={organization.website} />
			<TextField name="email" label="Email" type="email" value={organization.email} />
			<TextField name="phone" label="Phone" type="tel" value={organization.phone} />
		{/snippet}
		{#snippet more()}
			{#if data.claimRequests.length > 0}
				<section class="py-4">
					<h2 class="text-sm font-semibold">Requests to manage this page</h2>
					{#if waiting.length}<ul class="divide-y">
							{#each waiting as claim (claim.id)}{@render request(claim)}{/each}
						</ul>{/if}
					{#if decided.length}
						<Disclosure title="Answered" hint={String(decided.length)} bind:open={showDecided}>
							<ul class="divide-y">
								{#each decided as claim (claim.id)}{@render request(claim)}{/each}
							</ul>
						</Disclosure>
					{/if}
				</section>
			{/if}
		{/snippet}
	</DirectoryRecord>
{/key}

<AlertDialog.Root bind:open>
	<AlertDialog.Content {busy}>
		{#if asking}
			{@const { status, claim } = asking}
			<AlertDialog.Header>
				<AlertDialog.Title
					>{status === 'approved'
						? `Make ${claim.requesterName} the owner?`
						: `Reject the claim from ${claim.requesterName}?`}</AlertDialog.Title
				>
				<AlertDialog.Description>
					{#if status === 'approved'}
						They can change the public page of “{organization.name}” and invite others to it. Check
						that {claim.requesterEmail} belongs to the organization first.
					{:else}
						They do not become an owner of “{organization.name}”. They get a notice that the claim
						was not approved, and they can send a new claim.
					{/if}
				</AlertDialog.Description>
			</AlertDialog.Header>
			<form
				method="POST"
				action="?/reviewClaim"
				use:enhance={({ cancel }) => {
					if (busy) return cancel();
					busy = true;
					problem = '';
					// The question stays open until the answer is saved, so a typed reason is never lost.
					return async ({ result, update }) => {
						try {
							if (result.type === 'error') {
								problem = lostText(result);
								return;
							}
							open = false;
							if (result.type === 'success')
								toast.success(status === 'approved' ? 'Claim approved' : 'Claim rejected');
							else if (result.type === 'failure')
								toast.error(String(result.data?.error ?? 'The claim was not changed'));
							held = record?.hasEdits() ? organization : undefined;
							await update({ reset: false });
							// Someone else may have answered it, so show how it stands now.
							if (result.type === 'failure') await invalidateAll();
							if (held?.updatedAt.getTime() === data.organization.updatedAt.getTime())
								held = undefined;
							void keepFocus();
						} finally {
							busy = false;
						}
					};
				}}
			>
				<input type="hidden" name="claimRequestId" value={claim.id} />
				<input type="hidden" name="status" value={status} />
				{#if status === 'denied'}
					<div class="mb-4 space-y-1">
						<Label for="claim-reason">Reason, shown to the person who asked (optional)</Label>
						<Textarea id="claim-reason" name="reviewNotes" rows={2} />
					</div>
				{/if}
				{#if problem}<p role="alert" class="mb-4 text-sm text-destructive">{problem}</p>{/if}
				<AlertDialog.Footer>
					<AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
					<AlertDialog.Action type="submit" aria-disabled={busy}
						>{status === 'approved' ? 'Make owner' : 'Reject'}</AlertDialog.Action
					>
				</AlertDialog.Footer>
			</form>
		{/if}
	</AlertDialog.Content>
</AlertDialog.Root>
