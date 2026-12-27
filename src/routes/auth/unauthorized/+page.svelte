<script lang="ts">
	import * as Card from '$lib/components/ui/card/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
</script>

<svelte:head>
	<title>Access denied | Knowledge Basket</title>
	<meta
		name="description"
		content="This part of Knowledge Basket is for staff and administrators."
	/>
</svelte:head>

<Card.Root class="auth-card">
	<Card.Header class="auth-card__header">
		<h1 class="auth-card__title">Access denied</h1>
	</Card.Header>

	<Card.Content class="auth-card__content">
		<p class="auth-body">
			This page is only for staff and administrators. If you should have access, sign in with a
			different account or <a href="/support" class="auth-link">contact support</a>.
		</p>
		<div class="auth-actions">
			<Button href="/" class="auth-submit">Go to homepage</Button>
			<!-- Signs out first: the sign-in page sends someone who is signed in to the homepage. -->
			<form method="post" action="/auth/logout">
				<Button type="submit" variant="outline" class="auth-secondary">
					Sign in with a different account
				</Button>
			</form>
		</div>
	</Card.Content>
</Card.Root>
