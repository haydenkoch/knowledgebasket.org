<script lang="ts">
	import { applyAction, enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { trackSaveClicked } from '$lib/insights/events';
	import type { Snippet } from 'svelte';
	import Heart from '@lucide/svelte/icons/heart';

	/**
	 * Bar directly under a detail page's hero: key facts on the left, then save, secondary
	 * actions and the main action. Below 720px it stacks and the main action fills the row.
	 */
	let {
		isAuthed = false,
		isBookmarked = false,
		loginHref = '',
		contentType = undefined,
		contentSlug = undefined,
		saveLabel = '',
		accent = 'var(--teal)',
		meta,
		actions,
		primary
	}: {
		isAuthed?: boolean;
		isBookmarked?: boolean;
		loginHref?: string;
		contentType?: 'event' | 'funding' | 'redpage' | 'job' | 'toolbox';
		contentSlug?: string;
		/** Short label for the save action, used in aria-label (e.g. "event", "job"). */
		saveLabel?: string;
		/** CSS color for the filled heart state; defaults to teal. */
		accent?: string;
		meta?: Snippet;
		actions?: Snippet;
		primary?: Snippet;
	} = $props();
</script>

<div class="coil-rail" style="--coil-accent: {accent}">
	<div class="coil-rail-inner">
		{#if meta}
			<div class="coil-rail-meta">{@render meta()}</div>
		{/if}

		<div class="coil-rail-tail">
			{#if saveLabel}
				{#if isAuthed}
					<form
						method="POST"
						action="?/toggleBookmark"
						class="coil-rail-heart-form"
						onsubmit={() =>
							contentType &&
							trackSaveClicked({
								contentType,
								slug: contentSlug,
								signedIn: isAuthed,
								isBookmarked
							})}
						use:enhance={() =>
							async ({ result }) => {
								// A refused save also redraws: the page then shows sign-in, or that the listing is gone.
								if (result.type === 'success' || result.type === 'failure') await invalidateAll();
								else await applyAction(result);
							}}
					>
						<button
							type="submit"
							class="coil-rail-heart"
							class:is-saved={isBookmarked}
							aria-label={isBookmarked ? `Remove ${saveLabel} from saved` : `Save ${saveLabel}`}
							aria-pressed={isBookmarked}
						>
							<Heart class="size-4" />
						</button>
					</form>
				{:else if loginHref}
					<a
						href={loginHref}
						class="coil-rail-heart"
						aria-label={`Sign in to save this ${saveLabel}`}
						onclick={() =>
							contentType &&
							trackSaveClicked({
								contentType,
								slug: contentSlug,
								signedIn: false,
								isBookmarked,
								requiresAuth: true
							})}
					>
						<Heart class="size-4" />
					</a>
				{/if}
			{/if}

			{#if actions}
				<div class="coil-rail-actions">
					{@render actions()}
				</div>
			{/if}

			{#if primary}
				<div class="coil-rail-primary">
					{@render primary()}
				</div>
			{/if}
		</div>
	</div>
</div>

<style>
	.coil-rail {
		border-bottom: 1px solid var(--rule);
		background: var(--background);
	}
	.coil-rail-inner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem 1.5rem;
		padding-block: 0.75rem;
	}

	/* Facts are separated by space and wrap as whole items. */
	.coil-rail-meta {
		display: flex;
		flex: 1 1 auto;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.125rem 1.25rem;
		min-width: 0;
		color: var(--muted-foreground);
		font-size: 1rem;
		line-height: 1.5;
		font-variant-numeric: tabular-nums;
	}
	.coil-rail-meta :global(strong) {
		color: var(--navy);
		font-weight: 600;
	}

	.coil-rail-tail {
		display: flex;
		flex: none;
		align-items: center;
		gap: 0.5rem;
		margin-left: auto;
	}
	.coil-rail-actions {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.coil-rail-heart-form {
		display: inline-flex;
	}
	/* Icon-only actions share one 2.25rem square, the height of the main button. */
	.coil-rail-heart,
	.coil-rail-actions :global(:is(a, button)),
	.coil-rail-primary :global(:is(a, button)) {
		height: 2.25rem;
	}
	.coil-rail-heart,
	.coil-rail-actions :global(a[aria-label]),
	.coil-rail-actions :global(button[aria-label]) {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		width: 2.25rem;
		border: 1px solid var(--rule);
		border-radius: var(--radius-md);
		background: var(--card);
		color: var(--navy);
		cursor: pointer;
		transition: background-color 150ms ease;
	}
	.coil-rail-heart:hover {
		background: var(--sand);
	}
	.coil-rail-heart:focus-visible {
		outline: 3px solid var(--navy);
		outline-offset: 2px;
	}
	.coil-rail-heart.is-saved {
		border-color: var(--coil-accent);
		color: var(--coil-accent);
	}
	.coil-rail-heart.is-saved :global(svg) {
		fill: currentColor;
	}

	@media (max-width: 720px) {
		.coil-rail-inner {
			flex-direction: column;
			align-items: stretch;
		}
		.coil-rail-tail {
			flex-wrap: wrap;
			margin-left: 0;
		}
		.coil-rail-primary {
			flex: 1 1 auto;
		}
		.coil-rail-primary :global(:is(a, button)) {
			width: 100%;
		}
	}
</style>
