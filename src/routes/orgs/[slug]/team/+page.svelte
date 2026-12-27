<script lang="ts">
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import * as Card from '$lib/components/ui/card/index.js';
	import * as Field from '$lib/components/ui/field/index.js';
	import * as NativeSelect from '$lib/components/ui/native-select/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { formatDisplayDate } from '$lib/utils/display';

	let { data, form } = $props();
	let removing = $state.raw<{ id: string; name: string } | null>(null);
	let ending = $state.raw<{ id: string; email: string; action: 'cancel' | 'renew' } | null>(null);
	const claims = $derived(data.claims.filter((claim) => claim.status === 'pending'));
	const day = (date: Date) => formatDisplayDate(date, { month: 'short', day: 'numeric' });
</script>

<AlertDialog.Root open={!!ending} onOpenChange={(open) => !open && (ending = null)}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title
				>{ending?.action === 'renew'
					? `Make a new link for ${ending.email}?`
					: `Cancel the invite to ${ending?.email}?`}</AlertDialog.Title
			>
			<AlertDialog.Description>
				{ending?.action === 'renew'
					? 'The old link stops working right away. Send them the new one.'
					: 'Its link stops working right away. You can invite them again later.'}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel
				>{ending?.action === 'renew' ? 'Keep current link' : 'Keep invite'}</AlertDialog.Cancel
			>
			<AlertDialog.Action type="submit" form="{ending?.action}-{ending?.id}"
				>{ending?.action === 'renew' ? 'Make new link' : 'Cancel invite'}</AlertDialog.Action
			>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root open={!!removing} onOpenChange={(open) => !open && (removing = null)}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Remove {removing?.name} from this team?</AlertDialog.Title>
			<AlertDialog.Description>
				They lose access to this organization's workspace straight away. You can invite them again
				later.
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Keep on team</AlertDialog.Cancel>
			<AlertDialog.Action type="submit" form="remove-{removing?.id}">Remove</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<div class="grid gap-6 lg:grid-cols-[0.95fr_1.05fr]">
	<Card.Root>
		<Card.Header>
			<Card.Title>Invite teammates</Card.Title>
			<Card.Description
				>Owners can invite other people into this organization workspace.</Card.Description
			>
		</Card.Header>
		<Card.Content class="space-y-4">
			<form method="POST" action="?/invite" class="space-y-4">
				<Field.Field>
					<Field.Label for="email">Email</Field.Label>
					<Field.Content><Input id="email" name="email" type="email" required /></Field.Content>
				</Field.Field>
				<Field.Field>
					<Field.Label for="role">Role</Field.Label>
					<Field.Content>
						<NativeSelect.Root id="role" name="role" class="w-full">
							<NativeSelect.Option value="editor">Editor</NativeSelect.Option>
							<NativeSelect.Option value="admin">Admin</NativeSelect.Option>
							<NativeSelect.Option value="owner">Owner</NativeSelect.Option>
						</NativeSelect.Root>
					</Field.Content>
				</Field.Field>
				<Button type="submit">Create invite link</Button>
				<p class="text-sm text-muted-foreground">
					Share the link with the person you invite. No email is sent.
				</p>
			</form>
			{#if form?.inviteLink}
				<div class="border-t border-border pt-4">
					<p class="text-sm font-medium" role="status">Invite link for {form.inviteEmail}</p>
					<p class="mt-2 text-sm break-all text-muted-foreground">{form.inviteLink}</p>
				</div>
			{/if}
			{#if form?.inviteCancelled}
				<p class="text-sm" role="status">Invite cancelled. Its link no longer works.</p>
			{/if}
			{#if form?.error}
				<p class="text-sm text-destructive" role="alert">{form.error}</p>
			{/if}
		</Card.Content>
	</Card.Root>

	<div class="space-y-6">
		<Card.Root>
			<Card.Header>
				<Card.Title>Active members</Card.Title>
			</Card.Header>
			<Card.Content class="divide-y divide-border">
				{#each data.members as member (member.userId)}
					<div class="py-3 first:pt-0 last:pb-0">
						<div class="flex items-center justify-between gap-3">
							<div class="min-w-0">
								<p class="font-medium">{member.userName}</p>
								<p class="text-sm break-words text-muted-foreground">{member.userEmail}</p>
								<p class="text-sm text-muted-foreground capitalize">{member.role}</p>
							</div>
							{#if member.userId !== data.membership.userId}
								<form method="POST" action="?/revoke" id="remove-{member.userId}">
									<input type="hidden" name="memberUserId" value={member.userId} />
									<Button
										type="button"
										size="sm"
										variant="outline"
										onclick={() => (removing = { id: member.userId, name: member.userName })}
									>
										Remove
									</Button>
								</form>
							{/if}
						</div>
					</div>
				{:else}
					<p class="text-sm text-muted-foreground">No members found.</p>
				{/each}
			</Card.Content>
		</Card.Root>

		<Card.Root>
			<Card.Header>
				<Card.Title>Pending invites and claims</Card.Title>
			</Card.Header>
			<Card.Content class="divide-y divide-border">
				{#if data.invites.length === 0 && claims.length === 0}
					<p class="text-sm text-muted-foreground">No pending access activity.</p>
				{:else}
					{#each data.invites as invite (invite.id)}
						<div
							class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3 first:pt-0 last:pb-0"
						>
							<div class="min-w-0">
								<p class="font-medium break-words">{invite.email}</p>
								<p class="text-sm text-muted-foreground">
									Invited as {invite.role} ·
									{#if invite.expired}<span class="font-medium text-destructive">Expired</span
										>{:else}expires {day(invite.expiresAt)}{/if}
								</p>
							</div>
							<div class="flex gap-2">
								{#each ['renew', 'cancel'] as const as action (action)}
									<form method="POST" action="?/{action}Invite" id="{action}-{invite.id}">
										<input type="hidden" name="inviteId" value={invite.id} />
										<Button
											type={invite.expired && action === 'renew' ? 'submit' : 'button'}
											size="sm"
											variant="outline"
											aria-label="{action === 'renew'
												? 'New link'
												: 'Cancel invite'} for {invite.email}"
											onclick={invite.expired && action === 'renew'
												? undefined
												: () => (ending = { id: invite.id, email: invite.email, action })}
											>{action === 'renew' ? 'New link' : 'Cancel'}</Button
										>
									</form>
								{/each}
							</div>
						</div>
					{/each}
					{#each claims as claim (claim.id)}
						<div class="py-3 first:pt-0 last:pb-0">
							<p class="font-medium">{claim.requesterName}</p>
							<p class="text-sm text-muted-foreground">
								{claim.requesterEmail} asked to manage this organization
							</p>
						</div>
					{/each}
				{/if}
			</Card.Content>
		</Card.Root>
	</div>
</div>
