<script lang="ts">
	import { trackSearchResultClicked } from '$lib/insights/events';
	import * as Command from '$lib/components/ui/command/index.js';
	import type { SearchGroup } from '$lib/server/search-contracts';

	let {
		groups,
		onNavigate,
		searchAllHref,
		searchAllLabel,
		emptyLabel,
		surface = undefined,
		query = '',
		selectedScope = 'all'
	}: {
		groups: SearchGroup[];
		onNavigate: (href: string) => void | Promise<void>;
		searchAllHref?: string;
		searchAllLabel?: string;
		emptyLabel: string;
		surface?: 'global' | 'autocomplete';
		query?: string;
		selectedScope?: 'all' | 'events' | 'funding' | 'redpages' | 'jobs' | 'toolbox';
	} = $props();

	function trackResultClick(result: SearchGroup['results'][number], position: number) {
		if (!surface) return;

		trackSearchResultClicked({
			surface,
			query,
			scope: selectedScope,
			resultScope: result.scope,
			resultKind: result.kind,
			resultSlug: result.slug ?? result.id,
			href: result.href,
			position
		});
	}
</script>

{#if groups.length === 0}
	<div class="space-y-4 px-4 py-6">
		<div class="text-sm text-[var(--mid)]">{emptyLabel}</div>
		{#if searchAllHref && searchAllLabel}
			<button
				type="button"
				class="inline-flex items-center gap-2 rounded-md border border-[color:var(--rule)] bg-white px-4 py-2 font-sans text-sm font-semibold text-[var(--dark)] transition-colors hover:bg-[var(--color-alpine-100,var(--bone))]"
				onclick={() => void onNavigate(searchAllHref)}
			>
				{searchAllLabel}
			</button>
		{/if}
	</div>
{:else}
	{#each groups as group (group.key)}
		<Command.Group heading={group.label}>
			{#each group.results as result, index (`${result.scope}:${result.id}`)}
				<Command.Item
					value={`${result.scope}:${result.id}`}
					onSelect={() => {
						trackResultClick(result, index + 1);
						void onNavigate(result.href);
					}}
					class="rounded-md px-3 py-2.5 aria-selected:bg-[color-mix(in_srgb,var(--color-lakebed-950)_10%,white)] aria-selected:text-[var(--dark)]"
				>
					<div class="flex min-w-0 flex-1 items-center gap-3">
						<div class="min-w-0 flex-1">
							<div class="truncate text-base font-semibold text-[var(--dark)]">
								{result.title}
							</div>
							<div class="truncate text-sm text-[var(--mid)]">
								{result.presentation.subtitle}
							</div>
						</div>
					</div>
				</Command.Item>
			{/each}
		</Command.Group>
	{/each}

	{#if searchAllHref && searchAllLabel}
		<button
			type="button"
			class="flex w-full items-center justify-between gap-3 border-t border-[color:var(--rule)] px-4 py-3 text-left text-sm font-semibold text-[var(--dark)] transition-colors hover:bg-[var(--color-alpine-100,var(--bone))]"
			onclick={() => void onNavigate(searchAllHref)}
		>
			<span>{searchAllLabel}</span>
		</button>
	{/if}
{/if}
