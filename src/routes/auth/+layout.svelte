<script lang="ts">
	import logoFallback from '$lib/assets/logo.png';

	let { data, children } = $props();
</script>

<svelte:head>
	<meta name="robots" content="noindex,nofollow" />
</svelte:head>

<div class="auth-shell">
	<header class="auth-shell__brand">
		<a href="/" class="auth-shell__brand-link">
			<img src={data.brandLogoUrl ?? logoFallback} alt="" class="auth-shell__logo" />
			<span class="auth-shell__name">
				Knowledge Basket
				<span class="auth-shell__org">Indigenous Futures Society</span>
			</span>
		</a>
	</header>

	<main class="auth-shell__content">
		{@render children()}
	</main>

	<footer class="auth-shell__footer">
		<p>© {new Date().getFullYear()} Indigenous Futures Society</p>
	</footer>
</div>

<style>
	.auth-shell {
		min-height: 100dvh;
		display: flex;
		flex-direction: column;
		align-items: center;
		background: var(--background);
		padding: 1.5rem 1rem 2rem;
	}

	.auth-shell__brand,
	.auth-shell__content {
		width: 100%;
		max-width: 27rem;
	}

	.auth-shell__brand {
		margin-top: clamp(0rem, 8vh - 1.5rem, 5rem);
		margin-bottom: 1.5rem;
	}

	.auth-shell__brand-link {
		display: inline-flex;
		align-items: center;
		gap: 0.75rem;
		min-height: 2.75rem;
		color: var(--color-lakebed-950);
		text-decoration: none;
	}

	.auth-shell__brand-link:focus-visible {
		outline: 2px solid var(--color-lakebed-950);
		outline-offset: 4px;
	}

	.auth-shell__logo {
		width: 2.5rem;
		height: 2.5rem;
		border-radius: 50%;
		object-fit: cover;
		flex-shrink: 0;
	}

	.auth-shell__name {
		font-size: 1.0625rem;
		font-weight: 700;
		line-height: 1.25;
	}

	.auth-shell__org {
		display: block;
		font-size: 0.875rem;
		font-weight: 400;
		color: var(--mid);
	}

	.auth-shell__content {
		flex: 1;
	}

	.auth-shell__footer {
		margin-top: 2rem;
		font-size: 0.875rem;
		color: var(--mid);
	}

	/* Shared by every page in this section. */
	.auth-shell :global(.auth-card) {
		gap: 1.5rem;
		padding: 2rem;
		border-radius: 6px;
		box-shadow: none;
	}

	.auth-shell :global(.auth-card > *) {
		padding: 0;
	}

	.auth-shell :global(.auth-card__header) {
		gap: 0.5rem;
	}

	.auth-shell :global(.auth-card__title) {
		margin: 0;
		font-family: var(--font-serif);
		font-size: 1.75rem;
		font-weight: 600;
		line-height: 1.2;
		color: var(--color-lakebed-950);
	}

	.auth-shell :global(.auth-card__description),
	.auth-shell :global(.auth-body) {
		margin: 0;
		font-size: 1rem;
		line-height: 1.5;
		color: var(--mid);
		overflow-wrap: anywhere;
	}

	.auth-shell :global(.auth-body + *) {
		margin-top: 1.5rem;
	}

	.auth-shell :global(.auth-form) {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.auth-shell :global(.auth-field) {
		display: flex;
		flex-direction: column;
		gap: 0.375rem;
	}

	.auth-shell :global(.auth-field label) {
		font-size: 0.875rem;
		font-weight: 600;
		line-height: 1.375;
	}

	.auth-shell :global(.auth-field input),
	.auth-shell :global(.auth-card button),
	.auth-shell :global(.auth-actions a),
	.auth-shell :global(.auth-actions button) {
		width: 100%;
	}

	.auth-shell :global(.auth-actions) {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.auth-shell :global(.auth-field__row) {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}

	.auth-shell :global(.auth-field-hint),
	.auth-shell :global(.auth-field-error) {
		margin: 0;
		font-size: 0.875rem;
		line-height: 1.4;
		color: var(--mid);
	}

	.auth-shell :global(.auth-field-error) {
		color: var(--destructive);
	}

	.auth-shell :global(.auth-google-mark) {
		width: 1.125rem;
		height: 1.125rem;
	}

	.auth-shell :global(.auth-divider) {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		margin: 1.25rem 0;
		font-size: 0.875rem;
		color: var(--mid);
	}

	.auth-shell :global(.auth-divider::before),
	.auth-shell :global(.auth-divider::after) {
		content: '';
		flex: 1;
		border-top: 1px solid var(--rule);
	}

	.auth-shell :global(.auth-card__footer) {
		padding-top: 1.25rem;
		border-top: 1px solid var(--rule);
		font-size: 0.875rem;
	}

	.auth-shell :global(.auth-card__footer p) {
		margin: 0;
	}

	.auth-shell :global(.auth-link) {
		font-size: 0.875rem;
		font-weight: 600;
		color: var(--link);
		transition: color 150ms ease;
	}

	.auth-shell :global(.auth-link:hover) {
		color: var(--navy);
	}

	@media (max-width: 480px) {
		.auth-shell :global(.auth-card) {
			padding: 1.5rem 1.25rem;
		}
	}
</style>
