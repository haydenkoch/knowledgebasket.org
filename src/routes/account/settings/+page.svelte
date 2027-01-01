<script lang="ts">
	import * as Card from '$lib/components/ui/card/index.js';
	import * as Field from '$lib/components/ui/field/index.js';
	import { Alert, AlertDescription, AlertTitle } from '$lib/components/ui/alert/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Switch } from '$lib/components/ui/switch/index.js';

	let { data, form } = $props();
	let revokeOther = $state(false);
</script>

<svelte:head>
	<title>Account settings | Knowledge Basket</title>
</svelte:head>

<Card.Root>
	<Card.Header>
		<Card.Title role="heading" aria-level={2}>Email address</Card.Title>
		<Card.Description>
			Used for signing in and for all account notifications. Changes require confirmation from your
			current address.
		</Card.Description>
	</Card.Header>
	<Card.Content>
		<div class="mb-4 flex flex-wrap items-center gap-2 text-sm">
			<span class="text-muted-foreground">Current:</span>
			<span class="font-medium">{data.email}</span>
			<Badge variant={data.emailVerified ? 'default' : 'secondary'} class="text-xs">
				{data.emailVerified ? 'verified' : 'unverified'}
			</Badge>
		</div>

		<form method="POST" action="?/changeEmail" class="space-y-4">
			<Field.Field>
				<Field.Label for="new-email">New email</Field.Label>
				<Field.Content>
					<Input
						id="new-email"
						name="newEmail"
						type="email"
						required
						placeholder="you@example.com"
					/>
				</Field.Content>
				{#if !form?.emailSuccess}
					<Field.Description>You'll need access to both inboxes.</Field.Description>
				{/if}
			</Field.Field>
			{#if form?.emailError}
				<p class="text-sm text-destructive">{form.emailError}</p>
			{:else if form?.emailSuccess}
				<p class="text-sm text-[var(--forest)]">{form.emailSuccess}</p>
			{:else if data.emailLinkFailed}
				<p class="text-sm text-destructive">
					That link has expired or was already used. If the address above isn't the one you want,
					enter it here again.
				</p>
			{/if}
			<Button type="submit">Send confirmation</Button>
		</form>
	</Card.Content>
</Card.Root>

{#if data.googleEnabled || data.googleConnected || data.googleSuccess || data.googleError}
	<Card.Root>
		<Card.Header>
			<Card.Title role="heading" aria-level={2}>Google sign-in</Card.Title>
			<Card.Description>
				Connect Google as another way to sign in to this same Knowledge Basket account.
			</Card.Description>
		</Card.Header>
		<Card.Content class="space-y-4">
			<div class="flex flex-wrap items-center gap-2 text-sm">
				<span class="text-muted-foreground">Status:</span>
				<Badge variant={data.googleConnected ? 'default' : 'secondary'} class="text-xs">
					{data.googleConnected ? 'connected' : 'not linked'}
				</Badge>
			</div>

			{#if form?.googleError || data.googleError}
				<Alert variant="destructive">
					<AlertTitle>Couldn't link Google</AlertTitle>
					<AlertDescription>{form?.googleError ?? data.googleError}</AlertDescription>
				</Alert>
			{:else if form?.googleSuccess || data.googleSuccess}
				<Alert>
					<AlertTitle>Google connected</AlertTitle>
					<AlertDescription>{form?.googleSuccess ?? data.googleSuccess}</AlertDescription>
				</Alert>
			{/if}

			{#if data.googleConnected}
				<p class="text-sm text-[var(--mid)]">
					You can now use Google to sign in to this account without changing your existing email or
					password login.
				</p>
			{:else if data.googleEnabled}
				<form method="POST" action="?/linkGoogle">
					<Button type="submit" variant="outline">Link Google</Button>
				</form>
			{:else}
				<p class="text-sm text-[var(--mid)]">
					Google sign-in is not configured for this environment.
				</p>
			{/if}
		</Card.Content>
	</Card.Root>
{/if}

<Card.Root>
	<Card.Header>
		<Card.Title role="heading" aria-level={2}>Password</Card.Title>
		<Card.Description>
			Use at least 8 characters. A mix of letters, numbers, and symbols is recommended.
		</Card.Description>
	</Card.Header>
	<Card.Content>
		<form method="POST" action="?/changePassword" class="space-y-4">
			<Field.Field>
				<Field.Label for="current-password">Current password</Field.Label>
				<Field.Content>
					<Input
						id="current-password"
						name="currentPassword"
						type="password"
						required
						autocomplete="current-password"
					/>
				</Field.Content>
			</Field.Field>

			<div class="grid gap-4 sm:grid-cols-2">
				<Field.Field>
					<Field.Label for="new-password">New password</Field.Label>
					<Field.Content>
						<Input
							id="new-password"
							name="newPassword"
							type="password"
							required
							minlength={8}
							autocomplete="new-password"
						/>
					</Field.Content>
				</Field.Field>
				<Field.Field>
					<Field.Label for="confirm-password">Confirm new password</Field.Label>
					<Field.Content>
						<Input
							id="confirm-password"
							name="confirmPassword"
							type="password"
							required
							minlength={8}
							autocomplete="new-password"
						/>
					</Field.Content>
				</Field.Field>
			</div>

			<label
				class="flex items-start justify-between gap-4 border-y border-[var(--rule)] py-4"
				for="revoke-other-sessions"
			>
				<div class="min-w-0 flex-1">
					<p class="text-sm font-medium">Sign out of other sessions</p>
					<p class="mt-0.5 text-sm text-[var(--mid)]">
						Ends your active sessions on other devices. This one stays signed in.
					</p>
				</div>
				<Switch
					id="revoke-other-sessions"
					name="revokeOtherSessions"
					value="on"
					bind:checked={revokeOther}
				/>
			</label>

			{#if form?.passwordError}
				<p class="text-sm text-destructive">{form.passwordError}</p>
			{:else if form?.passwordSuccess}
				<p class="text-sm text-[var(--forest)]">{form.passwordSuccess}</p>
			{/if}

			<Button type="submit">Update password</Button>
		</form>
	</Card.Content>
</Card.Root>

<Card.Root>
	<Card.Header>
		<Card.Title role="heading" aria-level={2}>Active sessions</Card.Title>
		<Card.Description>
			Sign out of every other device where you're currently logged in.
		</Card.Description>
	</Card.Header>
	<Card.Content class="space-y-4">
		{#if form?.sessionsError}
			<Alert variant="destructive">
				<AlertTitle>Couldn't sign out other sessions</AlertTitle>
				<AlertDescription>{form.sessionsError}</AlertDescription>
			</Alert>
		{:else if form?.sessionsSuccess}
			<Alert>
				<AlertTitle>Done</AlertTitle>
				<AlertDescription>{form.sessionsSuccess}</AlertDescription>
			</Alert>
		{/if}
		<form method="POST" action="?/revokeOtherSessions">
			<Button type="submit" variant="outline">Sign out of other sessions</Button>
		</form>
	</Card.Content>
</Card.Root>
