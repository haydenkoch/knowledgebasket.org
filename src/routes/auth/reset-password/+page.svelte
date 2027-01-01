<script lang="ts">
	import { enhance } from '$app/forms';
	import * as Card from '$lib/components/ui/card/index.js';
	import * as Alert from '$lib/components/ui/alert/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import Loader2 from '@lucide/svelte/icons/loader-2';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let submitting = $state(false);

	// Narrow the form type for fields not present on all fail() union members
	const formToken = $derived(
		form && 'token' in form ? (form as { token: string }).token : undefined
	);
	const formExpired = $derived(
		form && 'expired' in form ? (form as { expired: boolean }).expired : false
	);
	const token = $derived(formToken ?? data.token);
</script>

<svelte:head>
	<title>Set new password | Knowledge Basket</title>
	<meta name="description" content="Choose a new password for your Knowledge Basket account." />
</svelte:head>

<Card.Root class="auth-card">
	<Card.Header class="auth-card__header">
		<h1 class="auth-card__title">Set a new password</h1>
	</Card.Header>

	<Card.Content class="auth-card__content">
		{#if form?.message}
			<Alert.Root variant="destructive" class="mb-5">
				<TriangleAlert />
				<Alert.Title>{formExpired ? 'Link expired' : 'Error'}</Alert.Title>
				<Alert.Description>
					{form.message}
					{#if formExpired}
						<br />
						<a href="/auth/forgot-password" class="auth-link">Request a new reset link</a>
					{/if}
				</Alert.Description>
			</Alert.Root>
		{/if}

		<form
			method="post"
			action="?/resetPassword"
			use:enhance={() => {
				submitting = true;
				return async ({ update }) => {
					submitting = false;
					await update();
				};
			}}
			class="auth-form"
		>
			<input type="hidden" name="token" value={token} />

			<div class="auth-field">
				<Label for="newPassword">New password</Label>
				<Input
					id="newPassword"
					name="newPassword"
					type="password"
					autocomplete="new-password"
					required
					minlength={8}
					disabled={submitting}
					aria-describedby="password-hint"
				/>
				<p id="password-hint" class="auth-field-hint">At least 8 characters</p>
			</div>

			<div class="auth-field">
				<Label for="confirmPassword">Confirm new password</Label>
				<Input
					id="confirmPassword"
					name="confirmPassword"
					type="password"
					autocomplete="new-password"
					required
					disabled={submitting}
				/>
			</div>

			<Button type="submit" disabled={submitting} class="auth-submit">
				{#if submitting}
					<Loader2 class="animate-spin" />
					Saving…
				{:else}
					Set new password
				{/if}
			</Button>
		</form>
	</Card.Content>

	<Card.Footer class="auth-card__footer">
		<a href="/auth/login" class="auth-link">Back to sign in</a>
	</Card.Footer>
</Card.Root>
