<script lang="ts">
	import { enhance } from '$app/forms';
	import { afterNavigate, goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { trackAuthPageViewed, trackAuthSubmitted } from '$lib/insights/events';
	import * as Card from '$lib/components/ui/card/index.js';
	import * as Alert from '$lib/components/ui/alert/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import Loader2 from '@lucide/svelte/icons/loader-2';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	let submitting = $state(false);

	// Back to a page that needs signing in shows this one under that page's address, where the
	// form has nothing to post to. Loading the address again comes here properly, and returns there.
	afterNavigate(() => {
		if (location.pathname !== '/auth/login') location.reload();
	});

	onMount(() => {
		trackAuthPageViewed('login', Boolean(data.redirect));
	});
</script>

<svelte:head>
	<title>Sign in | Knowledge Basket</title>
	<meta name="description" content="Sign in to your Knowledge Basket account." />
</svelte:head>

<Card.Root class="auth-card">
	<Card.Header class="auth-card__header">
		<h1 class="auth-card__title">Sign in</h1>
	</Card.Header>

	<Card.Content class="auth-card__content">
		{#if data.message === 'password-reset'}
			<Alert.Root class="mb-5">
				<CircleCheck />
				<Alert.Title>Password updated</Alert.Title>
				<Alert.Description>Your password has been reset. Sign in below.</Alert.Description>
			</Alert.Root>
		{:else if data.message === 'verified'}
			<Alert.Root class="mb-5">
				<CircleCheck />
				<Alert.Title>Email verified</Alert.Title>
				<Alert.Description>Your account is active. You can now sign in.</Alert.Description>
			</Alert.Root>
		{:else if data.message === 'link-failed' && !form?.message}
			<Alert.Root variant="destructive" class="mb-5">
				<TriangleAlert />
				<Alert.Title>This link no longer works</Alert.Title>
				<Alert.Description>
					It may have expired. Sign in, and if your email still needs confirming, you can send a new
					link.
				</Alert.Description>
			</Alert.Root>
		{/if}

		{#if data.googleError}
			<Alert.Root variant="destructive" class="mb-5">
				<TriangleAlert />
				<Alert.Title>Google sign-in failed</Alert.Title>
				<Alert.Description>{data.googleError}</Alert.Description>
			</Alert.Root>
		{/if}

		{#if form?.message}
			<Alert.Root variant="destructive" class="mb-5">
				<TriangleAlert />
				<Alert.Title>Sign in failed</Alert.Title>
				<Alert.Description>
					{form.message}
					{#if 'unverified' in form && form.email}
						<a
							class="font-semibold text-link hover:text-primary"
							href="/auth/verify-email?email={encodeURIComponent(form.email)}"
							>Send the link again</a
						>
					{/if}
				</Alert.Description>
			</Alert.Root>
		{/if}

		{#if data.googleEnabled}
			<form
				method="post"
				action="?/signInGoogle"
				class="auth-google-form"
				onsubmit={() => trackAuthSubmitted('login', 'google')}
			>
				{#if data.redirect}
					<input type="hidden" name="redirect" value={data.redirect} />
				{/if}

				<Button type="submit" variant="outline" class="auth-google-button">
					<span class="auth-google-mark" aria-hidden="true">
						<svg viewBox="0 0 24 24" focusable="false">
							<path
								fill="#4285F4"
								d="M21.64 12.2045c0-.6382-.0573-1.2518-.1636-1.8409H12v3.4818h5.4109c-.2327 1.2527-.9391 2.3136-2.0027 3.0227v2.5091h3.24c1.8963-1.7455 2.9918-4.3182 2.9918-7.1727Z"
							/>
							<path
								fill="#34A853"
								d="M12 22c2.7 0 4.9636-.8955 6.6182-2.4227l-3.24-2.5091c-.8955.6-2.0409.9545-3.3782.9545-2.5954 0-4.7909-1.7545-5.5727-4.1136H3.0782v2.5909C4.7236 19.7691 8.0727 22 12 22Z"
							/>
							<path
								fill="#FBBC05"
								d="M6.4273 13.9091A5.9966 5.9966 0 0 1 6.1182 12c0-.6636.1136-1.3091.3091-1.9091V7.5H3.0782A9.996 9.996 0 0 0 2 12c0 1.6091.3864 3.1318 1.0782 4.5l3.3491-2.5909Z"
							/>
							<path
								fill="#EA4335"
								d="M12 5.9773c1.4682 0 2.7864.5045 3.8227 1.4954l2.8682-2.8682C16.9591 2.9954 14.6955 2 12 2 8.0727 2 4.7236 4.2309 3.0782 7.5l3.3491 2.5909C7.2091 7.7318 9.4045 5.9773 12 5.9773Z"
							/>
						</svg>
					</span>
					Continue with Google
				</Button>
			</form>

			<div class="auth-divider" role="presentation">
				<span>Or use your email</span>
			</div>
		{/if}

		<form
			method="post"
			action="?/signIn"
			use:enhance={() => {
				trackAuthSubmitted('login', 'password');
				submitting = true;
				return async ({ result, update }) => {
					submitting = false;
					// Back must not return here: this page would show the next one under its own address.
					if (result.type === 'redirect')
						return goto(result.location, { replaceState: true, invalidateAll: true });
					await update();
				};
			}}
			class="auth-form"
		>
			{#if data.redirect}
				<input type="hidden" name="redirect" value={data.redirect} />
			{/if}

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
					class="auth-input"
				/>
			</div>

			<div class="auth-field">
				<div class="auth-field__row">
					<Label for="password">Password</Label>
					<a href="/auth/forgot-password" class="auth-link">Forgot password?</a>
				</div>
				<Input
					id="password"
					name="password"
					type="password"
					autocomplete="current-password"
					required
					disabled={submitting}
					class="auth-input"
				/>
			</div>

			<Button type="submit" disabled={submitting} class="auth-submit">
				{#if submitting}
					<Loader2 class="animate-spin" />
					Signing in…
				{:else}
					Sign in
				{/if}
			</Button>
		</form>
	</Card.Content>

	<Card.Footer class="auth-card__footer">
		<p class="auth-footer-text">
			Don't have an account?
			<a href="/auth/register" class="auth-link">Create one</a>
		</p>
	</Card.Footer>
</Card.Root>
