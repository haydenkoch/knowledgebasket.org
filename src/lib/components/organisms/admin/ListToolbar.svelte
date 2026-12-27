<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import { afterNavigate, beforeNavigate } from '$app/navigation';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import { buttonVariants } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Search from '@lucide/svelte/icons/search';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import X from '@lucide/svelte/icons/x';
	import { keepFocus, type ToolLink } from './editor-support';

	/** The one header for every list: title and count, search, filters, more tools, primary action. */
	let {
		title,
		count,
		description,
		search,
		searchLabel,
		keep = {},
		shortcut,
		filters,
		filtersLabel = 'Filters and sort',
		filtersOpen = $bindable(false),
		chips = [],
		clearHref,
		tools,
		actions
	}: {
		title: string;
		count?: number;
		/** Read by screen readers only. */
		description?: string;
		/** Current search text. Leave out for a list with no search. */
		search?: string;
		searchLabel?: string;
		/** Other query values the search form must keep. */
		keep?: Record<string, string>;
		/** The one view staff open most, such as listings waiting for review. */
		shortcut?: Snippet;
		filters?: Snippet;
		filtersLabel?: string;
		filtersOpen?: boolean;
		/** Filters in effect beside the search, each with a link that removes it. */
		chips?: { text: string; href: string; label: string }[];
		clearHref?: string;
		tools?: ToolLink[];
		actions?: Snippet;
	} = $props();

	const filtered = $derived(chips.length > 0);

	// Choosing or removing a filter loads the list again, which would drop the keyboard to the top.
	let trigger = $state<HTMLElement | null>(null);
	let applied = $state<HTMLElement>();
	let filtering = false;
	beforeNavigate(() => {
		filtering =
			trigger?.ariaExpanded === 'true' ||
			[trigger, applied].some((place) => place?.contains(document.activeElement));
	});
	afterNavigate(() => {
		if (filtering) void keepFocus(() => trigger);
		filtering = false;
	});

	/** Emptying the box with its own × shows the whole list again. */
	const clearing = (box: HTMLInputElement) => {
		const clear = () => search && !box.value && box.form?.requestSubmit();
		box.addEventListener('search', clear);
		return () => box.removeEventListener('search', clear);
	};

	// Say how many are left after a search or filter, but not when the page first opens.
	const asked = $derived([search ?? '', ...chips.map(({ text }) => text)].join('\n'));
	let before = untrack(() => asked);
	let found = $state('');
	$effect(() => {
		if (asked === before) return;
		before = asked;
		found = untrack(() =>
			[
				`${count || 'No'} ${count === 1 ? 'result' : 'results'}`,
				...chips.map(({ text }) => text)
			].join(', ')
		);
	});
</script>

<header class="@container">
	<div class="flex flex-wrap items-center gap-2 pt-3">
		<h1 class="mr-auto py-0.5 text-xl leading-7 font-semibold">
			{title}
			{#if count !== undefined}<span class="text-sm font-normal text-[var(--mid)] tabular-nums"
					>{count}</span
				>{/if}
		</h1>
		{#if description}<p class="sr-only">{description}</p>{/if}
		{#if search !== undefined}
			<form
				method="GET"
				role="search"
				data-sveltekit-keepfocus
				class="relative order-last min-w-0 flex-1 @2xl:order-none @2xl:max-w-64 @2xl:basis-40 {shortcut
					? 'basis-3/5'
					: 'basis-full'}"
			>
				{#each Object.entries(keep) as [name, value] (name)}<input
						type="hidden"
						{name}
						{value}
					/>{/each}
				<Search
					aria-hidden="true"
					class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-[var(--mid)]"
				/>
				<Input
					type="search"
					name="search"
					aria-label={searchLabel ?? 'Search ' + title.toLowerCase()}
					placeholder={(searchLabel ?? 'Search ' + title.toLowerCase()).replace(/…?$/, '…')}
					value={search}
					class="h-9 pl-8 shadow-none sm:h-8"
					{@attach clearing}
				/>
			</form>
		{/if}
		{#if shortcut}<div class="order-last @2xl:order-none">{@render shortcut()}</div>{/if}
		{#if filters}
			<Popover.Root bind:open={filtersOpen}>
				<Popover.Trigger
					bind:ref={trigger}
					class="inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-sm font-medium hover:bg-accent"
					aria-label={filtersLabel + (filtered ? ', on' : '')}
				>
					<SlidersHorizontal class="size-4" /><span class="hidden sm:inline"
						>{filtersLabel.split(' ')[0]}</span
					>
					{#if filtered}<span class="size-1.5 rounded-full bg-primary"></span>{/if}
				</Popover.Trigger>
				<Popover.Content align="end" aria-label={filtersLabel} class="w-64 p-2"
					>{@render filters()}</Popover.Content
				>
			</Popover.Root>
		{/if}
		{#if tools}
			<DropdownMenu.Root>
				<DropdownMenu.Trigger
					aria-label="More {title.toLowerCase()} tools"
					title="More tools"
					class={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}
					><Ellipsis class="size-4" /></DropdownMenu.Trigger
				>
				<DropdownMenu.Content align="end" class="w-52">
					{#each tools as { href, label, download } (href)}
						<DropdownMenu.Item
							>{#snippet child({ props })}<a {...props} {href} {download}>{label}</a
								>{/snippet}</DropdownMenu.Item
						>
					{/each}
				</DropdownMenu.Content>
			</DropdownMenu.Root>
		{/if}
		{@render actions?.()}
	</div>
</header>
<p class="sr-only" role="status">{found}</p>
{#if chips.length}
	<!-- Stays readable while the selection bar covers the rest. -->
	<div bind:this={applied} class="visible flex flex-wrap items-center gap-2 text-sm">
		{#each chips as chip (chip.label)}
			<a
				href={chip.href}
				aria-label={chip.label}
				class="inline-flex h-7 max-w-full items-center gap-1.5 rounded-md bg-muted px-2 text-[0.8125rem] hover:bg-[var(--color-lakebed-100)] pointer-coarse:h-8"
				><span class="truncate">{chip.text}</span><X class="size-3 shrink-0" /></a
			>
		{/each}
		{#if clearHref && (chips.length > 1 || search)}<a
				class="text-[0.8125rem] font-medium text-link hover:text-primary"
				href={clearHref}>Clear all</a
			>{/if}
	</div>
{/if}
