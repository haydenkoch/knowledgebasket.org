<script lang="ts">
	import * as Card from '$lib/components/ui/card/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import StatusBadge from '$lib/components/organisms/admin/StatusBadge.svelte';
	import { Eye, ExternalLink, Save, Sparkles } from '@lucide/svelte';
	import type { EditorChangeLine } from './editor-support';

	interface Props {
		previewHref?: string | null;
		liveHref?: string | null;
		liveLabel?: string;
		status?: string | null;
		missingFields?: string[];
		hasUnsavedChanges?: boolean;
		validationIssues?: string[];
		changedFields?: EditorChangeLine[];
		submitLabel?: string;
		submitting?: boolean;
		publishedAt?: string | null;
		updatedAt?: string | null;
	}

	let {
		previewHref = null,
		liveHref = null,
		liveLabel = 'View live',
		status = 'draft',
		missingFields = [],
		hasUnsavedChanges = false,
		validationIssues = [],
		changedFields = [],
		submitLabel = 'Save changes',
		submitting = false,
		publishedAt = null,
		updatedAt = null
	}: Props = $props();
</script>

<Card.Root>
	<Card.Header class="gap-3">
		<div class="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
			<div>
				<Card.Title>Publishing</Card.Title>
			</div>
			<div class="flex flex-wrap gap-2">
				{#if previewHref}
					<Button href={previewHref} target="_blank" rel="noreferrer" variant="outline" size="sm">
						<Eye class="mr-2 h-4 w-4" />
						Open preview
					</Button>
				{/if}
				{#if liveHref}
					<Button href={liveHref} target="_blank" rel="noreferrer" variant="outline" size="sm">
						<ExternalLink class="mr-2 h-4 w-4" />
						{liveLabel}
					</Button>
				{/if}
			</div>
		</div>
	</Card.Header>
	<Card.Content class="space-y-4">
		<div class="grid gap-3">
			<div
				class="rounded-xl border border-[color:var(--rule)] bg-[var(--color-alpine-snow-100)]/55 p-4"
			>
				<div
					class="flex items-center gap-2 text-[11px] font-semibold tracking-[0.08em] text-[var(--mid)] uppercase"
				>
					<Sparkles class="h-4 w-4" />
					Current status
				</div>
				<div class="mt-2 flex flex-wrap items-center gap-2">
					<StatusBadge status={status ?? 'draft'} />
				</div>
				{#if publishedAt || updatedAt}
					<p class="mt-2 text-sm text-[var(--mid)]">
						{#if publishedAt}
							Published {new Date(publishedAt).toLocaleString()}
						{:else if updatedAt}
							Last updated {new Date(updatedAt).toLocaleString()}
						{/if}
					</p>
				{/if}
			</div>

			<div
				class="rounded-xl border border-[color:var(--rule)] bg-[var(--color-alpine-snow-100)]/55 p-4"
			>
				<div
					class="flex items-center gap-2 text-[11px] font-semibold tracking-[0.08em] text-[var(--mid)] uppercase"
				>
					<Save class="h-4 w-4" />
					Unsaved changes
				</div>
				<p class="mt-2 text-sm font-medium text-[var(--dark)]">
					{hasUnsavedChanges ? 'You have unsaved edits' : 'All changes are saved'}
				</p>
			</div>
		</div>

		{#if missingFields.length > 0}
			<p class="text-sm text-[var(--mid)]">
				Still needed for publication: {missingFields.join(', ')}.
			</p>
		{/if}

		{#if validationIssues.length > 0}
			<div
				class="rounded-xl border border-[color:color-mix(in_srgb,var(--color-flicker-300)_50%,transparent)] bg-[color:color-mix(in_srgb,var(--color-flicker-50)_72%,white)] p-4"
			>
				<p class="text-sm font-semibold text-[var(--color-flicker-950)]">Fix before saving</p>
				<ul class="mt-2 space-y-1 text-sm text-[var(--color-flicker-950)]">
					{#each new Set(validationIssues) as issue (issue)}
						<li>{issue}</li>
					{/each}
				</ul>
			</div>
		{/if}

		{#if hasUnsavedChanges && changedFields.length > 0}
			<div class="space-y-3">
				<p class="text-sm font-semibold text-[var(--dark)]">Changes</p>
				<div class="space-y-2">
					{#each changedFields as change (change)}
						<div class="rounded-xl border border-[color:var(--rule)] p-4">
							<p class="text-sm font-semibold text-[var(--dark)]">{change.label}</p>
							<div class="mt-2 grid gap-3 md:grid-cols-2">
								<div>
									<p
										class="text-[11px] font-semibold tracking-[0.08em] text-[var(--mid)] uppercase"
									>
										Before
									</p>
									<p class="mt-1 text-sm text-[var(--mid)]">{change.before}</p>
								</div>
								<div>
									<p
										class="text-[11px] font-semibold tracking-[0.08em] text-[var(--mid)] uppercase"
									>
										After
									</p>
									<p class="mt-1 text-sm text-[var(--dark)]">{change.after}</p>
								</div>
							</div>
						</div>
					{/each}
				</div>
			</div>
		{/if}

		<div class="hidden xl:block">
			<Button type="submit" class="w-full" disabled={submitting}>
				{submitting ? 'Saving…' : submitLabel}
			</Button>
		</div>
	</Card.Content>
</Card.Root>
