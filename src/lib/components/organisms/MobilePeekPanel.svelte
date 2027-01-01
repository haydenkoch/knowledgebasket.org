<script lang="ts">
	import { setContext, type Snippet } from 'svelte';
	import { IsMobile } from '$lib/hooks/is-mobile.svelte';

	interface Props {
		expanded?: boolean;
		peekHeight?: number;
		maxHeight?: string;
		class?: string;
		children?: Snippet;
	}

	let {
		expanded = $bindable(false),
		peekHeight = 136,
		maxHeight = 'min(82vh, 44rem)',
		class: className = '',
		children
	}: Props = $props();

	let handle: HTMLButtonElement;
	let panelHeight = $state(0);

	let dragging = $state(false);
	let dragStartY = 0;
	let dragStartTranslate = 0;
	let dragTranslate = $state(0);

	// KbSidebar reads this to show a compact summary while the panel is collapsed.
	const mobile = new IsMobile();
	setContext('kb-mobile-filters', {
		get expanded() {
			return expanded;
		},
		toggle() {
			expanded = !expanded;
		}
	});

	$effect(() => {
		if (!mobile.current) expanded = false;
	});

	// Whatever opened the panel (usually the Filters button) gets focus back on Escape.
	let opener: HTMLElement | null = null;
	$effect(() => {
		if (expanded)
			opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
	});

	// Lock body scroll when expanded or dragging
	$effect(() => {
		if (panelHeight && (expanded || dragging)) {
			const previous = document.body.style.overflow;
			document.body.style.overflow = 'hidden';
			return () => {
				document.body.style.overflow = previous;
			};
		}
	});

	const collapsedTranslate = $derived(Math.max(0, panelHeight - peekHeight));
	const restingTranslate = $derived(expanded ? 0 : collapsedTranslate);
	const translateY = $derived(
		dragging ? Math.max(0, Math.min(collapsedTranslate, dragTranslate)) : restingTranslate
	);

	function handlePointerDown(event: PointerEvent) {
		if (!event.isPrimary || event.button !== 0) return;
		dragMoved = false;
		if (!(event.currentTarget instanceof HTMLElement)) return;
		dragging = true;
		dragStartY = event.clientY;
		dragStartTranslate = restingTranslate;
		dragTranslate = restingTranslate;
		event.currentTarget.setPointerCapture(event.pointerId);
	}

	function handlePointerMove(event: PointerEvent) {
		if (!dragging) return;
		if (Math.abs(event.clientY - dragStartY) > 4) dragMoved = true;
		dragTranslate = dragStartTranslate + (event.clientY - dragStartY);
	}

	let dragMoved = false;

	function finishDrag(event: PointerEvent) {
		if (!dragging) return;
		if (
			event.currentTarget instanceof HTMLElement &&
			event.currentTarget.hasPointerCapture(event.pointerId)
		) {
			event.currentTarget.releasePointerCapture(event.pointerId);
		}
		dragging = false;
		if (dragMoved && event.type !== 'pointercancel')
			expanded = dragTranslate < collapsedTranslate / 2;
	}

	function handleKeydown(event: KeyboardEvent) {
		if (expanded && panelHeight && !event.defaultPrevented && event.key === 'Escape') {
			expanded = false;
			const target = opener?.isConnected && opener !== document.body ? opener : handle;
			target.focus({ preventScroll: true });
		}
	}
</script>

<svelte:window onkeydown={handleKeydown} />

<div
	class={`mobile-peek-panel ${className}`.trim()}
	bind:offsetHeight={panelHeight}
	style:--mobile-peek-height={`${peekHeight}px`}
	style:--mobile-peek-max-height={maxHeight}
	style:transform={dragging
		? `translateY(${translateY}px)`
		: expanded
			? 'translateY(0)'
			: 'translateY(calc(100% - var(--mobile-peek-height)))'}
	style:transition={dragging ? 'none' : undefined}
>
	<button
		type="button"
		class="mobile-peek-panel__drag-zone"
		disabled={!panelHeight}
		onpointerdown={handlePointerDown}
		onpointermove={handlePointerMove}
		onpointerup={finishDrag}
		onpointercancel={finishDrag}
		{@attach (button) => {
			handle = button;
		}}
		onclick={(event) => {
			if (!dragMoved || event.detail === 0) expanded = !expanded;
		}}
		aria-expanded={expanded}
		aria-label={expanded ? 'Collapse filter panel' : 'Expand filter panel'}
	>
		<div class="mobile-peek-panel__handle" aria-hidden="true"></div>
	</button>
	<!-- The expanded scroll region needs a tab stop for Page Up and Page Down. -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
	<div
		class="mobile-peek-panel__content"
		{@attach (content) => {
			if (!expanded) content.scrollTop = 0;
		}}
		role="region"
		aria-label="Listing filters"
		tabindex={expanded ? 0 : undefined}
		style:overflow-y={expanded ? 'auto' : 'hidden'}
		onfocusin={({ target }) => {
			if (
				target instanceof HTMLElement &&
				target.getBoundingClientRect().bottom > window.innerHeight
			)
				expanded = true;
		}}
	>
		{@render children?.()}
	</div>
</div>

<style>
	.mobile-peek-panel {
		position: fixed;
		right: 0;
		bottom: var(--kb-consent-banner-offset, 0px);
		left: 0;
		z-index: 45;
		display: flex;
		flex-direction: column;
		max-height: min(
			var(--mobile-peek-max-height),
			calc(100dvh - 4rem - var(--kb-consent-banner-offset, 0px))
		);
		padding-bottom: max(env(safe-area-inset-bottom), 0.75rem);
		border-top-left-radius: 1.5rem;
		border-top-right-radius: 1.5rem;
		background: var(--background);
		border: 1px solid var(--border);
		border-bottom: none;
		box-shadow: 0 -8px 24px rgba(15, 23, 42, 0.1);
		transition: transform 300ms cubic-bezier(0.22, 1, 0.36, 1);
		will-change: transform;
	}

	.mobile-peek-panel__drag-zone {
		display: flex;
		justify-content: center;
		padding: 0.5rem 0 0.5rem;
		touch-action: none;
		flex: 0 0 auto;
		cursor: grab;
		border: none;
		width: 100%;
		background: transparent;
	}

	.mobile-peek-panel__content {
		min-height: 0;
		padding: 0.25rem 1.25rem 0.5rem;
		overscroll-behavior: contain;
	}

	.mobile-peek-panel__handle {
		width: 2.5rem;
		height: 0.25rem;
		border-radius: 9999px;
		background: color-mix(in srgb, var(--muted-foreground) 42%, transparent);
		flex: 0 0 auto;
	}

	@media (prefers-reduced-motion: reduce) {
		.mobile-peek-panel {
			transition: none;
		}
	}

	@media (min-width: 768px) {
		.mobile-peek-panel {
			display: none;
		}
	}
</style>
