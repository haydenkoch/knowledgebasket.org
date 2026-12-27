<script lang="ts">
	import { resolve } from '$app/paths';
	import 'temporal-polyfill/global';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import type { CalendarApp } from '@schedule-x/calendar';
	import { ScheduleXCalendar } from '@schedule-x/svelte';
	import type { EventsPageItem } from '$lib/server/listing-cards';
	import {
		CALENDAR_TZ,
		eventToSx,
		isCalendarAllDay,
		type CalendarDateRange
	} from '$lib/calendar/event-to-sx';
	import * as Dialog from '$lib/components/ui/dialog';
	import { formatEventDateRange, formatEventTimeRange } from '$lib/utils/format';

	let {
		events,
		onRangeChange
	}: {
		events: EventsPageItem[];
		onRangeChange?: (range: CalendarDateRange) => void;
	} = $props();
	let scheduleXApp = $state.raw<CalendarApp | null>(null);
	let loadFailed = $state(false);
	let selectedId = $state<string | null>(null);
	const selected = $derived(events.find((event) => (event.slug ?? event.id) === selectedId));

	/** A month with nothing in it is a poor place to open, so start where the next event is. */
	function firstMonthWithEvents(): string | null {
		const now = Temporal.Now.plainDateISO(CALENDAR_TZ);
		const month = now.with({ day: 1 }).toString();
		const next = calendarEvents
			.map((event) =>
				(event.start instanceof Temporal.PlainDate
					? event.start
					: event.start.toPlainDate()
				).toString()
			)
			.filter((start) => start >= month)
			.sort()[0];
		return next && next.slice(0, 7) !== month.slice(0, 7) ? next : null;
	}

	onMount(() => {
		let disposed = false;
		const params = page.url.searchParams;
		const date = params.get('date');
		const valid =
			date &&
			/^\d{4}-\d{2}-\d{2}$/.test(date) &&
			Number.isFinite(Date.parse(date)) &&
			new Date(date).toISOString().startsWith(date);
		import('$lib/calendar/calendar-loader')
			.then(({ createScheduleXAppFromEvents }) => {
				if (!disposed) {
					scheduleXApp = createScheduleXAppFromEvents(
						params.get('mode'),
						valid ? date : firstMonthWithEvents(),
						(id) => (selectedId = id),
						(range) => onRangeChange?.(range)
					);
				}
			})
			.catch(() => {
				loadFailed = true;
			});
		return () => {
			disposed = true;
			scheduleXApp?.destroy();
		};
	});

	const calendarEvents = $derived(events.map(eventToSx).filter((event) => event !== null));
	$effect(() => {
		scheduleXApp?.events.set(calendarEvents);
	});
</script>

<div class="kb-calendar-view">
	{#if loadFailed}
		<p role="alert">The calendar could not load. Choose List or Cards to see events.</p>
	{:else if scheduleXApp}
		<ScheduleXCalendar calendarApp={scheduleXApp} />
	{:else}
		<div class="kb-calendar-loading" role="status" aria-live="polite">
			<div class="kb-calendar-spinner"></div>
			<p>Loading calendar…</p>
		</div>
	{/if}
	{#if selected}
		<Dialog.Root
			open
			onOpenChange={(open) => {
				if (!open) selectedId = null;
			}}
		>
			<Dialog.Content>
				<Dialog.Title>{selected.title}</Dialog.Title>
				<Dialog.Description>
					{@const timeRange = isCalendarAllDay(selected)
						? null
						: formatEventTimeRange(selected.startDate, selected.endDate)}
					{formatEventDateRange(selected.startDate, selected.endDate)}{#if timeRange}, {timeRange}{/if}
				</Dialog.Description>
				{#if selected.location}<p>{selected.location}</p>{/if}
				<a
					class="font-semibold text-link hover:text-primary"
					href={resolve('/events/[slug]', { slug: selected.slug ?? selected.id })}>View event</a
				>
			</Dialog.Content>
		</Dialog.Root>
	{/if}
</div>

<style>
	.kb-calendar-view {
		width: 100%;
		min-height: 400px;

		/* Map Schedule-X (Material) tokens onto KB brand palette so the
		   calendar inherits the same Lakebed/Alpine Snow/Obsidian look as
		   the rest of the site. Variables cascade into the Schedule-X tree. */
		--sx-color-primary: var(--color-lakebed-950);
		--sx-color-on-primary: var(--color-alpine-snow-50);
		--sx-color-primary-container: var(--color-lakebed-100);
		--sx-color-on-primary-container: var(--color-lakebed-950);
		--sx-color-secondary: var(--color-pinyon-700);
		--sx-color-on-secondary: var(--color-alpine-snow-50);
		--sx-color-secondary-container: var(--color-pinyon-100);
		--sx-color-on-secondary-container: var(--color-pinyon-950);
		--sx-color-tertiary: var(--color-flicker-800);
		--sx-color-on-tertiary: var(--color-alpine-snow-50);
		--sx-color-tertiary-container: var(--color-flicker-100);
		--sx-color-on-tertiary-container: var(--color-flicker-950);

		--sx-color-surface: var(--color-alpine-snow-50);
		--sx-color-surface-dim: var(--color-alpine-snow-200);
		--sx-color-surface-bright: var(--color-alpine-snow-50);
		--sx-color-on-surface: var(--color-obsidian-950);
		--sx-color-surface-container: var(--color-alpine-snow-100);
		--sx-color-surface-container-low: var(--color-alpine-snow-50);
		--sx-color-surface-container-high: var(--color-alpine-snow-200);
		--sx-color-background: var(--card);
		--sx-color-on-background: var(--color-obsidian-950);

		--sx-color-outline: var(--color-granite-400);
		--sx-color-outline-variant: var(--color-granite-200);
		--sx-color-neutral: var(--color-obsidian-700);
		--sx-color-neutral-variant: var(--color-granite-500);
		--sx-color-surface-tint: var(--color-lakebed-950);

		--sx-internal-color-text: var(--color-obsidian-950);
		--sx-internal-color-light-gray: var(--color-alpine-snow-100);
		--sx-internal-color-gray-ripple-background: var(--color-alpine-snow-200);

		--sx-border: 1px solid var(--color-granite-200);
		--sx-color-popup-border: var(--color-granite-200);

		/* Match shadcn radius scale (--radius is 6px in theme.css) */
		--sx-rounding-extra-small: 6px;
		--sx-rounding-small: 8px;
		--sx-rounding-extra-large: 12px;
		--sx-event-border-radius: 6px;

		font-family: var(--font-sans);
		color: var(--color-obsidian-950);
	}

	/* Fonts and weights: shadcn-svelte uses semibold headings + regular body.
	   Schedule-X defaults pump some areas too bold; tame them. */
	.kb-calendar-view :global(.sx__range-heading),
	.kb-calendar-view :global(.sx__calendar-header__week-number) {
		font-family: var(--font-sans);
		font-weight: 600;
		letter-spacing: -0.01em;
	}
	.kb-calendar-view :global(.sx__month-grid-day__header-day-name) {
		margin-bottom: 0.25rem;
		font-size: 0.875rem;
		text-transform: none;
	}
	.kb-calendar-view :global(.sx__month-grid-day__header-date) {
		width: 1.75rem;
		height: 1.75rem;
		font-size: 0.875rem;
	}
	.kb-calendar-view :global(.sx__calendar:not(.sx__is-calendar-small) .sx__month-grid-week) {
		min-height: 6.5rem;
	}
	.kb-calendar-view :global(.sx__week-grid__day-name),
	.kb-calendar-view :global(.sx__week-grid__date-number),
	.kb-calendar-view :global(.sx__month-grid-day__header-day-name) {
		font-family: var(--font-sans);
		font-weight: 500;
		color: var(--color-obsidian-700);
	}

	/* Event chips: clearer hover/affordance and tighter typography */
	.kb-calendar-view :global(.sx__month-grid-event),
	.kb-calendar-view :global(.sx__time-grid-event),
	.kb-calendar-view :global(.sx__date-grid-event),
	.kb-calendar-view :global(.sx__month-agenda-event) {
		cursor: pointer;
		font-family: var(--font-sans);
		font-size: 0.8125rem;
		font-weight: 600;
		transition:
			background-color 120ms ease,
			box-shadow 120ms ease;
	}
	.kb-calendar-view :global(.sx__month-grid-event:hover),
	.kb-calendar-view :global(.sx__time-grid-event:hover),
	.kb-calendar-view :global(.sx__date-grid-event:hover),
	.kb-calendar-view :global(.sx__month-agenda-event:hover) {
		box-shadow: var(--sh);
	}

	/* Keep Schedule-X datepicker label accessible to screen readers (theme-shadcn sets display:none) */
	.kb-calendar-view :global(.sx__view-selection-label),
	.kb-calendar-view :global(.is-shadcn .sx__date-input-label) {
		display: block;
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}

	/* Keep prev/next month navigation buttons usable on narrow mobile viewports */
	.kb-calendar-view :global(.sx__is-calendar-small .sx__forward-backward-navigation) {
		display: flex;
	}

	/* "Today" highlight: use lakebed tint instead of default purple */
	.kb-calendar-view :global(.sx__date-picker__day--today) {
		background-color: var(--color-lakebed-100);
		color: var(--color-lakebed-950);
	}

	/* Dark mode: when .dark is on a parent (site theme) OR Schedule-X
	   itself flips to .is-dark, swap the palette tokens. */
	:global(.dark) .kb-calendar-view,
	.kb-calendar-view :global(.is-dark) {
		--sx-color-primary: var(--color-lakebed-300);
		--sx-color-on-primary: var(--color-lakebed-950);
		--sx-color-primary-container: var(--color-lakebed-800);
		--sx-color-on-primary-container: var(--color-lakebed-100);
		--sx-color-secondary: var(--color-pinyon-300);
		--sx-color-on-secondary: var(--color-pinyon-950);
		--sx-color-secondary-container: var(--color-pinyon-800);
		--sx-color-on-secondary-container: var(--color-pinyon-100);
		--sx-color-tertiary: var(--color-flicker-300);
		--sx-color-on-tertiary: var(--color-flicker-950);
		--sx-color-tertiary-container: var(--color-flicker-800);
		--sx-color-on-tertiary-container: var(--color-flicker-100);

		--sx-color-surface: var(--color-obsidian-950);
		--sx-color-surface-dim: var(--color-obsidian-950);
		--sx-color-surface-bright: var(--color-obsidian-800);
		--sx-color-on-surface: var(--color-alpine-snow-100);
		--sx-color-surface-container: var(--color-obsidian-900);
		--sx-color-surface-container-low: var(--color-obsidian-950);
		--sx-color-surface-container-high: var(--color-obsidian-800);
		--sx-color-background: var(--color-lakebed-950);
		--sx-color-on-background: var(--color-alpine-snow-100);

		--sx-color-outline: var(--color-granite-600);
		--sx-color-outline-variant: var(--color-granite-800);
		--sx-color-neutral: var(--color-granite-300);
		--sx-color-neutral-variant: var(--color-granite-500);
		--sx-color-surface-tint: var(--color-lakebed-300);

		--sx-internal-color-text: var(--color-alpine-snow-100);
		--sx-internal-color-light-gray: var(--color-obsidian-900);
		--sx-internal-color-gray-ripple-background: var(--color-obsidian-800);

		--sx-border: 1px solid var(--color-granite-800);
	}
	.kb-calendar-loading {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 12px;
		padding: 60px 20px;
		color: var(--muted-foreground);
		font-size: 14px;
	}
	.kb-calendar-spinner {
		width: 28px;
		height: 28px;
		border: 3px solid var(--border);
		border-top-color: var(--primary);
		border-radius: 50%;
		animation: spin 0.7s linear infinite;
	}
	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
