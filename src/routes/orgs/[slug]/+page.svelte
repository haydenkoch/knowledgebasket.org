<script lang="ts">
	import * as Card from '$lib/components/ui/card/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { statusLabel } from '$lib/admin/labels';

	let { data } = $props();
</script>

<div class="grid gap-6 lg:grid-cols-[1.05fr_0.95fr]">
	<div class="space-y-6">
		<Card.Root>
			<Card.Header>
				<Card.Title>Your listings</Card.Title>
				<Card.Description>Listings connected to this organization.</Card.Description>
			</Card.Header>
			<Card.Content class="grid grid-cols-3 gap-4">
				<div>
					<div class="text-sm text-muted-foreground">Events</div>
					<div class="text-2xl leading-tight font-semibold tabular-nums">{data.eventCount}</div>
				</div>
				<div>
					<div class="text-sm text-muted-foreground">Jobs</div>
					<div class="text-2xl leading-tight font-semibold tabular-nums">{data.jobCount}</div>
				</div>
				<div>
					<div class="text-sm text-muted-foreground">Resources</div>
					<div class="text-2xl leading-tight font-semibold tabular-nums">
						{data.resourceCount}
					</div>
				</div>
			</Card.Content>
		</Card.Root>

		<Card.Root>
			<Card.Header>
				<Card.Title>Recent content</Card.Title>
				<Card.Description>The newest listings from this organization.</Card.Description>
			</Card.Header>
			<Card.Content class="divide-y divide-border">
				{#each data.recent as item}
					<div class="py-3 first:pt-0 last:pb-0">
						<p class="font-medium">{item.title}</p>
						<p class="text-sm text-muted-foreground">
							{statusLabel[item.status ?? 'draft'] ?? item.status}
						</p>
					</div>
				{:else}
					<p class="text-sm text-muted-foreground">No workspace content yet.</p>
				{/each}
			</Card.Content>
		</Card.Root>
	</div>

	<div class="space-y-6">
		<Card.Root>
			<Card.Header>
				<Card.Title>Team</Card.Title>
				<Card.Description>Members and pending invites for this organization.</Card.Description>
			</Card.Header>
			<Card.Content class="space-y-3">
				<p class="text-sm text-muted-foreground">
					{data.memberCount} active member{data.memberCount === 1 ? '' : 's'}.
				</p>
				<p class="text-sm text-muted-foreground">
					{data.inviteCount} pending invite{data.inviteCount === 1 ? '' : 's'}.
				</p>
				{#if data.can.team}
					<Button href={`/orgs/${data.organization.slug}/team`} variant="outline"
						>Open team settings</Button
					>
				{/if}
			</Card.Content>
		</Card.Root>

		{#if data.can.settings}
			<Card.Root>
				<Card.Header>
					<Card.Title>Organization settings</Card.Title>
					<Card.Description
						>Update your public profile, contact details, and description.</Card.Description
					>
				</Card.Header>
				<Card.Content>
					<Button href={`/orgs/${data.organization.slug}/settings`} variant="outline"
						>Edit organization</Button
					>
				</Card.Content>
			</Card.Root>
		{/if}
	</div>
</div>
