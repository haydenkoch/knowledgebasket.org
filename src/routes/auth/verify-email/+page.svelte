<script lang="ts">
	import { enhance } from '$app/forms';
	import * as Card from '$lib/components/ui/card/index.js';
	import * as Alert from '$lib/components/ui/alert/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import Loader2 from '@lucide/svelte/icons/loader-2';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let resending = $state(false);
</script>

<svelte:head>
	<title>Verify your email | Knowledge Basket</title>
	<meta
		name="description"
		content="Check your email for the link that verifies your Knowledge Basket account, or send a new one."
	/>
</svelte:head>

<Card.Root class="auth-card">
	<Card.Header class="auth-card__header">
		<h1 class="auth-card__title">Check your email</h1>
		<Card.Description class="auth-card__description">
			{#if data.email}
				We sent a verification link to <strong>{data.email}</strong>
			{:else}
				We sent you a verification link
			{/if}
		</Card.Description>
	</Card.Header>

	<Card.Content class="auth-card__content">
		{#if form?.resent}
			<Alert.Root class="mb-5">
				<CircleCheck />
				<Alert.Title>Email resent</Alert.Title>
				<Alert.Description
					>If this address still needs verifying, a new link is on its way. Check your inbox.</Alert.Description
				>
			</Alert.Root>
		{/if}

		{#if form?.message}
			<Alert.Root variant="destructive" class="mb-5">
				<TriangleAlert />
				<Alert.Title>Error</Alert.Title>
				<Alert.Description>{form.message}</Alert.Description>
			</Alert.Root>
		{/if}

		<p class="auth-body">
			Click the link in the email to verify your account and get started. If you don't see it, check
			your spam folder, or send a new link below if nothing arrives in a few minutes.
		</p>

		<form
			method="post"
			action="?/resend"
			use:enhance={() => {
				resending = true;
				return async ({ update }) => {
					resending = false;
					await update();
				};
			}}
		>
			{#if data.email}
				<input type="hidden" name="email" value={data.email} />
			{/if}
			<Button
				variant="outline"
				type="submit"
				disabled={resending || !!form?.resent}
				class="auth-resend"
			>
				{#if resending}
					<Loader2 class="animate-spin" />
					Resending…
				{:else}
					Resend verification email
				{/if}
			</Button>
		</form>
	</Card.Content>

	<Card.Footer class="auth-card__footer">
		<a href="/auth/login" class="auth-link">Back to sign in</a>
	</Card.Footer>
</Card.Root>
