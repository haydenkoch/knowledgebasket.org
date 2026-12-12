<script lang="ts">
	import { resolve } from '$app/paths';
	import type { EventItem } from '$lib/data/kb';
	import { formatDisplayDate } from '$lib/utils/display';
	let { sidebarWeekUpcoming }: { sidebarWeekUpcoming: EventItem[] } = $props();
	const weekVisible = $derived(sidebarWeekUpcoming.slice(0, 8));
	const weekRemaining = $derived(sidebarWeekUpcoming.length - weekVisible.length);
</script>

<div class="kb-right-sidebar">
	<div class="kb-rsidebar-panel">
		<div class="kb-rsidebar-header">
			<h2 class="kb-rsidebar-title">Next 7 days</h2>
			<span class="kb-rsidebar-count">{sidebarWeekUpcoming.length}</span>
		</div>
		<ul class="kb-rsidebar-list">
			{#each weekVisible as event (event.id)}
				<li>
					<a
						href={resolve('/events/[slug]', { slug: event.slug ?? event.id })}
						class="kb-rsidebar-item"
					>
						<span class="kb-rsidebar-item-title">{event.title}</span>
						{#if event.startDate}
							<span class="kb-rsidebar-item-date"
								>{formatDisplayDate(
									event.startDate,
									{
										month: 'short',
										day: 'numeric'
									},
									''
								)}</span
							>
						{/if}
					</a>
				</li>
			{/each}
		</ul>
		{#if weekRemaining > 0}
			<p class="kb-rsidebar-more">+{weekRemaining} more</p>
		{/if}
	</div>
</div>

<style>
	.kb-right-sidebar {
		padding: 16px 14px;
	}
	.kb-rsidebar-panel {
		margin-bottom: 20px;
		background: var(--card);
		border: 1px solid var(--border);
		border-radius: 8px;
		padding: 12px 12px 10px;
	}
	.kb-rsidebar-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		margin-bottom: 8px;
		padding-bottom: 8px;
		border-bottom: 1px solid var(--border);
	}
	.kb-rsidebar-title {
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.08em;
		text-transform: uppercase;
		color: var(--muted-foreground);
		margin: 0;
	}
	.kb-rsidebar-count {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 22px;
		height: 18px;
		padding: 0 6px;
		border-radius: 4px;
		background: var(--muted);
		color: var(--muted-foreground);
		font-size: 10px;
		font-weight: 700;
		letter-spacing: 0.04em;
	}
	.kb-rsidebar-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 1px;
	}
	.kb-rsidebar-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 7px 8px;
		border-radius: 5px;
		text-decoration: none;
		color: var(--foreground);
		gap: 8px;
		transition:
			background-color 0.12s ease,
			color 0.12s ease;
	}
	.kb-rsidebar-item:hover,
	.kb-rsidebar-item:focus-visible {
		background: color-mix(in srgb, var(--foreground) 6%, transparent);
		color: var(--foreground);
		text-decoration: none;
	}
	.kb-rsidebar-item:hover .kb-rsidebar-item-title,
	.kb-rsidebar-item:hover .kb-rsidebar-item-date {
		text-decoration: none;
	}
	.kb-rsidebar-item-title {
		font-size: 13px;
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.kb-rsidebar-item-date {
		font-size: 11px;
		color: var(--muted-foreground);
		flex-shrink: 0;
	}
	.kb-rsidebar-more {
		margin: 8px 0 0;
		padding-top: 8px;
		border-top: 1px dashed var(--border);
		font-size: 11px;
		font-weight: 600;
		letter-spacing: 0.02em;
		color: var(--muted-foreground);
		text-align: center;
	}
</style>
