<script lang="ts">
	import * as Card from '$lib/components/ui/card/index.js';
	import * as Field from '$lib/components/ui/field/index.js';
	import * as Tabs from '$lib/components/ui/tabs/index.js';
	import { Alert, AlertDescription, AlertTitle } from '$lib/components/ui/alert/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';
	import { openPrivacyChoices } from '$lib/privacy/consent';
	import type { BadgeVariant } from '$lib/components/ui/badge/index.js';
	import Download from '@lucide/svelte/icons/download';
	import Settings2 from '@lucide/svelte/icons/settings-2';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';

	let { data, form } = $props();

	function requestLabel(requestType: string): string {
		switch (requestType) {
			case 'export_data':
				return 'Export';
			case 'delete_account':
				return 'Delete account';
			case 'correct_content':
				return 'Correction';
			case 'remove_content':
				return 'Removal';
			case 'opt_out_marketing':
				return 'Marketing opt-out';
			default:
				return requestType;
		}
	}

	function statusVariant(status: string): BadgeVariant {
		switch (status) {
			case 'fulfilled':
				return 'default';
			case 'declined':
				return 'destructive';
			default:
				return 'secondary';
		}
	}

	const submissionCounts = $derived([
		{ label: 'Events', value: data.submissionCounts.events },
		{ label: 'Funding', value: data.submissionCounts.funding },
		{ label: 'Jobs', value: data.submissionCounts.jobs },
		{ label: 'Red pages', value: data.submissionCounts.redPages },
		{ label: 'Toolbox', value: data.submissionCounts.toolbox }
	]);
</script>

<svelte:head>
	<title>Privacy & data | Knowledge Basket</title>
</svelte:head>

<Card.Root>
	<Card.Header>
		<Card.Title role="heading" aria-level={2}>Your data</Card.Title>
		<Card.Description>
			Download everything in your account as a JSON file, or change the cookie choices stored in
			your browser.
		</Card.Description>
	</Card.Header>
	<Card.Content class="space-y-6">
		<div class="flex flex-wrap gap-3">
			<Button href="/account/privacy/export">
				<Download class="size-4" />
				Download my data
			</Button>
			<Button type="button" variant="outline" onclick={openPrivacyChoices}>
				<Settings2 class="size-4" />
				Privacy choices
			</Button>
		</div>

		<div class="space-y-3">
			<p class="text-base font-semibold">Content linked to your account</p>
			<dl class="flex flex-wrap gap-x-8 gap-y-3">
				{#each submissionCounts as stat (stat.label)}
					<div class="flex gap-2">
						<dt class="text-[var(--mid)]">{stat.label}</dt>
						<dd class="font-semibold tabular-nums">{stat.value}</dd>
					</div>
				{/each}
			</dl>
		</div>
	</Card.Content>
</Card.Root>

<Card.Root>
	<Card.Header>
		<Card.Title role="heading" aria-level={2}>Submit a request</Card.Title>
		<Card.Description>
			Corrections and removals are reviewed by the moderation team. Their reply appears under
			Request history on this page.
		</Card.Description>
	</Card.Header>
	<Card.Content>
		<Tabs.Root value="correction">
			<Tabs.List>
				<Tabs.Trigger value="correction">Correction</Tabs.Trigger>
				<Tabs.Trigger value="removal">Removal</Tabs.Trigger>
			</Tabs.List>

			<Tabs.Content value="correction" class="pt-5">
				<form method="POST" action="?/requestCorrection" class="space-y-4">
					<Field.Field>
						<Field.Label for="correction-subject">Subject</Field.Label>
						<Field.Content>
							<Input
								id="correction-subject"
								name="subject"
								placeholder="Correct my event listing title"
							/>
						</Field.Content>
					</Field.Field>
					<Field.Field>
						<Field.Label for="correction-url">Content URL</Field.Label>
						<Field.Content>
							<Input
								id="correction-url"
								name="contentUrl"
								type="url"
								placeholder="https://knowledgebasket.org/events/example"
							/>
						</Field.Content>
					</Field.Field>
					<Field.Field>
						<Field.Label for="correction-message">What should change?</Field.Label>
						<Field.Content>
							<Textarea
								id="correction-message"
								name="message"
								rows={4}
								placeholder="Describe the update you need and why it matters."
							/>
						</Field.Content>
					</Field.Field>
					{#if form?.correctionError}
						<p class="text-sm text-destructive">{form.correctionError}</p>
					{:else if form?.correctionSuccess}
						<p class="text-sm text-[var(--forest)]">
							{form.correctionSuccess}
						</p>
					{/if}
					<Button type="submit">Submit correction request</Button>
				</form>
			</Tabs.Content>

			<Tabs.Content value="removal" class="pt-5">
				<form method="POST" action="?/requestRemoval" class="space-y-4">
					<Field.Field>
						<Field.Label for="removal-subject">Subject</Field.Label>
						<Field.Content>
							<Input
								id="removal-subject"
								name="subject"
								placeholder="Remove contact details from my listing"
							/>
						</Field.Content>
					</Field.Field>
					<Field.Field>
						<Field.Label for="removal-url">Content URL</Field.Label>
						<Field.Content>
							<Input
								id="removal-url"
								name="contentUrl"
								type="url"
								placeholder="https://knowledgebasket.org/red-pages/example"
							/>
						</Field.Content>
					</Field.Field>
					<Field.Field>
						<Field.Label for="removal-message">What should be removed?</Field.Label>
						<Field.Content>
							<Textarea
								id="removal-message"
								name="message"
								rows={4}
								placeholder="Explain what should be taken down or hidden and why."
							/>
						</Field.Content>
					</Field.Field>
					{#if form?.removalError}
						<p class="text-sm text-destructive">{form.removalError}</p>
					{:else if form?.removalSuccess}
						<p class="text-sm text-[var(--forest)]">
							{form.removalSuccess}
						</p>
					{/if}
					<Button type="submit" variant="outline">Submit removal request</Button>
				</form>
			</Tabs.Content>
		</Tabs.Root>
	</Card.Content>
</Card.Root>

<Card.Root>
	<Card.Header>
		<Card.Title role="heading" aria-level={2}>Request history</Card.Title>
		<Card.Description>Recent privacy actions linked to this account.</Card.Description>
	</Card.Header>
	<Card.Content>
		{#if !data.requests}
			<p class="text-base text-[var(--mid)]">
				Your requests couldn't be loaded. Refresh the page to try again.
			</p>
		{:else if data.requests.length === 0}
			<p class="text-base text-[var(--mid)]">No privacy requests yet.</p>
		{:else}
			<ul class="divide-y divide-[var(--rule)]">
				{#each data.requests as request (request.id)}
					<li class="space-y-1 py-3 first:pt-0 last:pb-0">
						<div class="flex items-center justify-between gap-3">
							<p class="text-sm font-medium">{requestLabel(request.requestType)}</p>
							<Badge
								variant={statusVariant(request.status)}
								class="inline-block shrink-0 text-sm first-letter:uppercase"
							>
								{request.status.replace('_', ' ')}
							</Badge>
						</div>
						{#if request.subject}
							<p class="text-sm text-[var(--mid)]">{request.subject}</p>
						{/if}
						{#if request.resolutionNotes}
							<p class="text-sm [overflow-wrap:anywhere] whitespace-pre-wrap">
								{request.resolutionNotes}
							</p>
						{/if}
						<p class="text-sm text-[var(--mid)]">
							Requested {new Date(request.requestedAt).toLocaleString()}
						</p>
					</li>
				{/each}
			</ul>
		{/if}
	</Card.Content>
</Card.Root>

<Card.Root>
	<Card.Header>
		<Card.Title role="heading" aria-level={2}>Recent submissions</Card.Title>
		<Card.Description
			>Content linked to your account for moderation or publication.</Card.Description
		>
	</Card.Header>
	<Card.Content>
		{#if data.submissions.length === 0}
			<p class="text-base text-[var(--mid)]">No linked submissions yet.</p>
		{:else}
			<ul class="divide-y divide-[var(--rule)]">
				{#each data.submissions as submission (submission.coil + submission.id)}
					<li class="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
						<div class="min-w-0">
							<p class="truncate text-sm font-medium">{submission.title}</p>
							<p class="text-sm font-semibold text-muted-foreground">
								{submission.coil}
							</p>
						</div>
						<Badge variant="secondary" class="inline-block shrink-0 text-sm first-letter:uppercase">
							{submission.status ?? 'unknown'}
						</Badge>
					</li>
				{/each}
			</ul>
		{/if}
	</Card.Content>
</Card.Root>

<Card.Root>
	<Card.Header>
		<Card.Title role="heading" aria-level={2} class="text-destructive">Delete account</Card.Title>
		<Card.Description>
			This removes sign-in access, clears session data, and anonymizes your account record.
			Published listings may remain as part of the public knowledge base, but submitter contact
			details are stripped where available.
		</Card.Description>
	</Card.Header>
	<Card.Content>
		<Alert variant="destructive" class="mb-4">
			<TriangleAlert class="size-4" />
			<AlertTitle>This cannot be undone</AlertTitle>
			<AlertDescription>
				You will immediately lose access to this account and any in-progress submissions.
			</AlertDescription>
		</Alert>
		<form method="POST" action="?/deleteAccount" class="space-y-4">
			<Field.Field>
				<Field.Label for="delete-confirmation">
					Type <span class="font-semibold">DELETE</span> to confirm
				</Field.Label>
				<Field.Content>
					<Input id="delete-confirmation" name="confirmation" />
				</Field.Content>
			</Field.Field>
			{#if form?.deleteError}
				<p class="text-sm text-destructive">{form.deleteError}</p>
			{/if}
			<Button type="submit" variant="destructive">Delete my account</Button>
		</form>
	</Card.Content>
</Card.Root>
