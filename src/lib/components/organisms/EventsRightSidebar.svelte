<script lang="ts">
	import { resolve } from '$app/paths';
	import type { EventsPageItem } from '$lib/server/listing-cards';
	import { formatDisplayDate } from '$lib/utils/display';
	let {
		sidebarWeekUpcoming,
		sidebarCalendarInView = [],
		eventView = 'list'
	}: {
		sidebarWeekUpcoming: EventsPageItem[];
		sidebarCalendarInView?: EventsPageItem[];
		eventView?: 'cards' | 'list' | 'calendar';
	} = $props();
	const activeItems = $derived(
		eventView === 'calendar' ? sidebarCalendarInView : sidebarWeekUpcoming
	);
	const panelTitle = $derived(eventView === 'calendar' ? 'In view' : 'Next 7 days');
	const visibleItems = $derived(activeItems.slice(0, 8));
	const remainingCount = $derived(activeItems.length - visibleItems.length);
</script>

<div class="kb-right-sidebar">
	<div class="kb-rsidebar-panel">
		<div class="kb-rsidebar-header">
			<h2 class="kb-rsidebar-title">{panelTitle}</h2>
			<span class="kb-rsidebar-count">{activeItems.length}</span>
		</div>
		<ul class="kb-rsidebar-list">
			{#each visibleItems as event (event.id)}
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
		{#if remainingCount > 0}
			<p class="kb-rsidebar-more">+{remainingCount} more</p>
		{/if}
	</div>
</div>

<style>
	.kb-right-sidebar {
		padding: 20px 20px 0 0;
	}
	.kb-rsidebar-panel {
		margin-bottom: 20px;
		background: var(--card);
		border: 1px solid var(--border);
		border-radius: 12px;
		padding: 16px;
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
		font-size: 1.0625rem;
		font-weight: 600;
		line-height: 1.4;
		color: var(--navy);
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
		font-size: 13px;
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
		padding: 9px 0;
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
		font-size: 14px;
		flex: 1;
		min-width: 0;
		overflow: hidden;
		display: -webkit-box;
		line-clamp: 2;
		-webkit-line-clamp: 2;
		-webkit-box-orient: vertical;
		white-space: normal;
	}
	.kb-rsidebar-item-date {
		font-size: 13px;
		color: var(--muted-foreground);
		flex-shrink: 0;
	}
	.kb-rsidebar-more {
		margin: 8px 0 0;
		padding-top: 8px;
		border-top: 1px dashed var(--border);
		font-size: 13px;
		font-weight: 600;
		letter-spacing: 0.02em;
		color: var(--muted-foreground);
		text-align: center;
	}
</style>
