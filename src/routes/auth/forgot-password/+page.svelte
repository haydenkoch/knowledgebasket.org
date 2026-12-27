<script lang="ts">
	import { enhance } from '$app/forms';
	import * as Card from '$lib/components/ui/card/index.js';
	import * as Alert from '$lib/components/ui/alert/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import Loader2 from '@lucide/svelte/icons/loader-2';
	import type { ActionData } from './$types';

	let { form }: { form: ActionData } = $props();
	let submitting = $state(false);
</script>

<svelte:head>
	<title>Reset password | Knowledge Basket</title>
	<meta
		name="description"
		content="Enter your email and we will send you a link to reset your Knowledge Basket password."
	/>
</svelte:head>

<Card.Root class="auth-card">
	<Card.Header class="auth-card__header">
		<h1 class="auth-card__title">Reset your password</h1>
		{#if !form?.sent}<Card.Description class="auth-card__description"
				>Enter your email address and we will send you a link to choose a new one.</Card.Description
			>{/if}
	</Card.Header>

	<Card.Content class="auth-card__content">
		{#if form?.sent}
			<Alert.Root>
				<CircleCheck />
				<Alert.Title>Check your inbox</Alert.Title>
				<Alert.Description>
					If an account exists for <strong>{form.email}</strong>, we've sent a password reset link.
					Check your spam folder if you don't see it. If nothing arrives in a few minutes, request
					another link.
				</Alert.Description>
			</Alert.Root>
		{:else}
			{#if form?.error}
				<Alert.Root variant="destructive" class="mb-5">
					<TriangleAlert />
					<Alert.Title>Error</Alert.Title>
					<Alert.Description>{form.error}</Alert.Description>
				</Alert.Root>
			{/if}

			<form
				method="post"
				action="?/requestReset"
				use:enhance={() => {
					submitting = true;
					return async ({ update }) => {
						submitting = false;
						await update();
					};
				}}
				class="auth-form"
			>
				<div class="auth-field">
					<Label for="email">Email address</Label>
					<Input
						id="email"
						name="email"
						type="email"
						autocomplete="email"
						value={form?.email ?? ''}
						required
						disabled={submitting}
					/>
				</div>

				<Button type="submit" disabled={submitting} class="auth-submit">
					{#if submitting}
						<Loader2 class="animate-spin" />
						Sending…
					{:else}
						Send reset link
					{/if}
				</Button>
			</form>
		{/if}
	</Card.Content>

	<Card.Footer class="auth-card__footer">
		<a href="/auth/login" class="auth-link">Back to sign in</a>
	</Card.Footer>
</Card.Root>
