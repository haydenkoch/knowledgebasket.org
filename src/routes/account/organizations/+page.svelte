<script lang="ts">
	import * as Card from '$lib/components/ui/card/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import type { BadgeVariant } from '$lib/components/ui/badge/index.js';

	let { data } = $props();

	function statusVariant(status: string): BadgeVariant {
		switch (status) {
			case 'approved':
				return 'default';
			case 'rejected':
				return 'destructive';
			default:
				return 'secondary';
		}
	}
</script>

<Card.Root>
	<Card.Header>
		<Card.Title role="heading" aria-level={2}>Managed organizations</Card.Title>
		<Card.Description>Organizations whose page you can edit.</Card.Description>
	</Card.Header>
	<Card.Content>
		{#if data.organizations.length === 0}
			<p class="text-base text-[var(--mid)]">
				No active organization memberships yet. Claim one from its public organization page to get
				started.
			</p>
		{:else}
			<ul class="divide-y divide-[var(--rule)]">
				{#each data.organizations as membership}
					<li class="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
						<div class="min-w-0">
							<p class="truncate font-medium">{membership.organization.name}</p>
							<p class="mt-1">
								<Badge
									variant="secondary"
									class="inline-block shrink-0 text-sm first-letter:uppercase"
								>
									{membership.role}
								</Badge>
							</p>
						</div>
						<Button href={`/orgs/${membership.organization.slug}`} size="sm" variant="outline">
							Manage
						</Button>
					</li>
				{/each}
			</ul>
		{/if}
	</Card.Content>
</Card.Root>

<Card.Root>
	<Card.Header>
		<Card.Title role="heading" aria-level={2}>Claim requests</Card.Title>
		<Card.Description>Requests to manage an organization that staff review.</Card.Description>
	</Card.Header>
	<Card.Content>
		{#if data.claims.length === 0}
			<p class="text-base text-[var(--mid)]">You haven't submitted any organization claims yet.</p>
		{:else}
			<ul class="divide-y divide-[var(--rule)]">
				{#each data.claims as claim}
					<li class="py-4 first:pt-0 last:pb-0">
						<div class="flex items-start justify-between gap-3">
							<div class="min-w-0">
								<p class="truncate font-medium">{claim.organization.name}</p>
								{#if claim.emailDomain}
									<p class="mt-0.5 text-sm text-[var(--mid)]">Email domain {claim.emailDomain}</p>
								{/if}
							</div>
							<Badge
								variant={statusVariant(claim.status)}
								class="inline-block shrink-0 text-sm first-letter:uppercase"
							>
								{claim.status}
							</Badge>
						</div>
						{#if claim.reviewNotes}
							<p class="mt-3 text-sm leading-6 text-muted-foreground">{claim.reviewNotes}</p>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</Card.Content>
</Card.Root>
