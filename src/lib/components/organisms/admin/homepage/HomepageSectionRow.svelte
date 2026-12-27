<script lang="ts">
	import { tick } from 'svelte';
	import { flip } from 'svelte/animate';
	import { dragHandleZone, dragHandle, type DndEvent } from 'svelte-dnd-action';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Columns2 from '@lucide/svelte/icons/columns-2';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import FileText from '@lucide/svelte/icons/file-text';
	import GripVertical from '@lucide/svelte/icons/grip-vertical';
	import Image from '@lucide/svelte/icons/image';
	import Plus from '@lucide/svelte/icons/plus';
	import Star from '@lucide/svelte/icons/star';
	import X from '@lucide/svelte/icons/x';
	import { toast } from 'svelte-sonner';
	import RichTextEditor from '$lib/components/molecules/RichTextEditor.svelte';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
	import { Button, buttonVariants } from '$lib/components/ui/button/index.js';
	import { Input } from '$lib/components/ui/input/index.js';
	import { Label } from '$lib/components/ui/label/index.js';
	import { Switch } from '$lib/components/ui/switch/index.js';
	import { Textarea } from '$lib/components/ui/textarea/index.js';
	import {
		CONTAINER_CHILD_SOURCES,
		DEFAULT_HEADINGS,
		HOMEPAGE_LAYOUT_LABELS,
		IMAGE_HEIGHT_LABELS,
		SOURCE_HAS_DATE_FILTER,
		SOURCE_LAYOUT_PRESETS,
		SOURCE_SORT_OPTIONS,
		createSection,
		homepageSectionShows,
		resolveSectionLayoutPreset,
		type HomepageFeaturedRef,
		type HomepageSectionConfig,
		type SortDir,
		type SortField
	} from '$lib/data/homepage';
	import { coilLabels, type CoilKey } from '$lib/data/kb';
	import { webAddress } from '../editor-support';
	import ChoiceRow from '../ChoiceRow.svelte';
	import Disclosure from '../Disclosure.svelte';
	import ListingImage from '../ListingImage.svelte';
	import OptionField from '../OptionField.svelte';
	import HomepageFeaturedSearch from './HomepageFeaturedSearch.svelte';
	import HomepageSectionRow from './HomepageSectionRow.svelte';
	import {
		SOURCE_LABELS,
		focusSection,
		sectionName,
		type SectionPreviews
	} from './homepage-support';

	/** One homepage section: what it shows, where it sits, and its settings when opened. */
	let {
		section,
		previews,
		pictures,
		opened,
		position,
		count,
		onupdate,
		onpicture,
		onmove,
		onremove
	}: {
		section: HomepageSectionConfig;
		previews: SectionPreviews;
		/** Pictures by listing. */
		pictures: Record<string, string>;
		/** Which sections are open, shared with the page. */
		opened: Record<string, boolean>;
		position: number;
		count: number;
		onupdate: (section: HomepageSectionConfig) => void;
		/** The picture of a listing just picked, for this page only. */
		onpicture: (itemId: string, imageUrl: string) => void;
		onmove: (to: number) => void;
		onremove: () => void;
	} = $props();

	const icons = {
		featured: Star,
		richtext: FileText,
		container: Columns2,
		image: Image
	};
	const orderWords: Record<SortField, Record<SortDir, string>> = {
		date: { asc: 'soonest first', desc: 'latest first' },
		deadline: { asc: 'soonest first', desc: 'latest first' },
		published: { asc: 'oldest first', desc: 'newest first' },
		created: { asc: 'oldest first', desc: 'newest first' },
		title: { asc: 'A to Z', desc: 'Z to A' },
		name: { asc: 'A to Z', desc: 'Z to A' }
	};

	const orders = $derived(
		SOURCE_SORT_OPTIONS[section.source].flatMap(({ value, label }) => {
			const newestFirst = value === 'published' || value === 'created';
			const directions: SortDir[] = newestFirst ? ['desc', 'asc'] : ['asc', 'desc'];
			return directions.map((dir) => ({
				value: `${value} ${dir}`,
				label: `${label}, ${orderWords[value][dir]}`
			}));
		})
	);
	const imageFields = [
		{ key: 'imageUrl', label: 'Picture link', hint: '' },
		{ key: 'imageAlt', label: 'Description for screen readers', hint: '' },
		{
			key: 'imageHref',
			label: 'Page it opens',
			hint: 'A page here such as /events, or a web address'
		}
	] as const;
	const imageHeights = (['sm', 'md', 'lg', 'xl'] as const).map((value) => ({
		value,
		label: IMAGE_HEIGHT_LABELS[value]
	}));

	const name = $derived(sectionName(section));
	const open = $derived(opened[section.id] ?? false);
	const feed = $derived(SOURCE_SORT_OPTIONS[section.source].length > 0);
	const candidates = $derived(previews[section.id] ?? []);
	const shown = $derived(
		section.source === 'featured'
			? (section.items ?? []).map((item) => ({
					id: item.itemId,
					title: item.title,
					coil: item.coil
				}))
			: candidates.filter((item) => !item.skipped).slice(0, section.limit)
	);
	const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
	const plainText = (html = '') =>
		html
			.replace(/<\/?(?:p|h[1-6]|li|ul|ol|br|hr|div|table|tr|td|th|blockquote)\b[^>]*>/gi, ' ')
			.replace(/<[^>]+>/g, '')
			.replace(/&nbsp;/g, ' ')
			.replace(/&amp;/g, '&')
			.replace(/\s+/g, ' ')
			.trim();
	/** The listings each column would show now. */
	const filled = $derived(
		Object.fromEntries(
			(section.children ?? []).map((child) => [
				child.id,
				child.source === 'featured'
					? (child.items ?? [])
					: (previews[child.id] ?? []).filter((item) => !item.skipped)
			])
		)
	);
	const detail = $derived(
		section.source === 'container'
			? section.children?.length
				? !homepageSectionShows({ ...section, visible: true }, filled)
					? 'Not shown until you fill a section'
					: `${section.columns ?? 2} columns, ${plural(section.children.length, 'section')}`
				: 'Not shown until you add a section'
			: section.source === 'image'
				? section.imageUrl
					? section.imageAlt?.trim() || (name === 'Picture' ? '' : 'Picture')
					: 'Not shown until you add a picture'
				: section.source === 'richtext'
					? plainText(section.content) || 'Not shown until you write something'
					: shown.length
						? shown.map((item) => item.title).join(', ')
						: section.source === 'featured'
							? 'Not shown until you add a listing'
							: 'Not shown, no listing matches now'
	);

	const patch = (changes: Partial<HomepageSectionConfig>) => onupdate({ ...section, ...changes });

	/* Picks, in an order staff can drag. */
	let picks = $derived((section.items ?? []).map((item) => ({ ...item, id: item.itemId })));
	const savePicks = (items: (HomepageFeaturedRef & { id: string })[]) => {
		picks = items;
		patch({ items: items.map(({ coil, itemId, title }) => ({ coil, itemId, title })) });
	};
	/** The next pick takes the keyboard, or the search box after the last one. */
	async function removePick(id: string, list: HTMLElement | null) {
		const at = picks.findIndex((entry) => entry.id === id);
		savePicks(picks.filter((entry) => entry.id !== id));
		await tick();
		const left = list?.querySelectorAll<HTMLElement>('[data-remove]');
		const next = left?.[Math.min(at, left.length - 1)];
		(next ?? list?.parentElement?.querySelector('input'))?.focus();
	}
	function addPick(item: HomepageFeaturedRef, imageUrl?: string) {
		if ((section.items ?? []).length >= 8) {
			toast.error('A section holds up to 8 picks. Remove one first.');
			return;
		}
		if (imageUrl) onpicture(item.itemId, imageUrl);
		patch({ items: [...(section.items ?? []), item] });
	}

	function toggleSkipped(id: string, skipped: boolean) {
		const excluded = (section.excludedIds ?? []).filter((entry) => entry !== id);
		patch({ excludedIds: skipped ? [...excluded, id] : excluded });
	}

	const children = $derived(section.children ?? []);
	function moveChild(from: number, to: number) {
		const next = [...children];
		next.splice(to, 0, ...next.splice(from, 1));
		patch({ children: next });
	}
	function removeChild(index: number) {
		const child = children[index];
		patch({ children: children.filter((entry) => entry.id !== child.id) });
		focusSection(children[index + 1] ?? children[index - 1] ?? section);
		toast(`${sectionName(child)} removed`, {
			action: {
				label: 'Undo',
				onClick: () => {
					if (!children.some((entry) => entry.id === child.id))
						patch({ children: children.toSpliced(index, 0, child) });
					focusSection(child);
				}
			}
		});
	}
</script>

<!-- Not a <button>: svelte-dnd-action ignores presses on elements that have a value. -->
{#snippet grip(label: string)}
	<div
		use:dragHandle
		role="button"
		tabindex="0"
		aria-label="Move {label}. Press space, then the arrow keys."
		class="grid h-8 w-6 shrink-0 place-items-center rounded text-[var(--mid)] hover:text-foreground"
	>
		<GripVertical class="size-4" />
	</div>
{/snippet}

{#snippet picture(item: { id: string; imageUrl?: string; coil?: CoilKey })}
	<ListingImage
		item={{ imageUrl: item.imageUrl ?? pictures[item.id], status: 'published' }}
		kind={item.coil ?? (section.source as CoilKey)}
	/>
{/snippet}

<div class="flex min-h-14 items-center gap-2 py-1">
	{@render grip(name)}
	<button
		type="button"
		data-section={section.id}
		aria-expanded={open}
		class="flex min-w-0 flex-1 items-center gap-3 rounded-md py-0.5 text-left"
		onclick={() => (opened[section.id] = !open)}
	>
		<!-- One width for every row, so the names line up. -->
		<span
			class="flex shrink-0 gap-1 md:w-38 {section.visible
				? ''
				: 'opacity-50'} [&>:only-child]:md:w-full"
		>
			{#if section.source === 'image' && section.imageUrl}
				<ListingImage item={{ imageUrl: section.imageUrl, status: 'published' }} fallback={name} />
			{:else if shown.length}
				{#each shown.slice(0, 3) as item, i (item.id)}
					<span class={i ? 'max-md:hidden' : ''}>{@render picture(item)}</span>
				{/each}
			{:else if section.source in coilLabels}
				<ListingImage item={{ status: 'published' }} kind={section.source as CoilKey} />
			{:else}
				{@const Icon = icons[section.source as keyof typeof icons]}
				<span class="grid h-9 w-12 place-items-center rounded-md bg-muted text-[var(--mid)]"
					><Icon aria-hidden="true" class="size-4" /></span
				>
			{/if}
		</span>
		<span class="min-w-0 flex-1">
			<span class="block truncate text-sm font-medium text-[var(--dark)]">{name}</span>
			<span class="block truncate text-[0.8125rem] text-[var(--mid)]">{detail}</span>
		</span>
		{#if !section.visible}
			<span class="flex shrink-0 items-center gap-1.5 text-[0.8125rem] text-[var(--mid)]"
				><EyeOff aria-hidden="true" class="size-4" />Hidden</span
			>
		{/if}
		<ChevronDown
			aria-hidden="true"
			class="size-4 shrink-0 text-[var(--mid)] transition-transform motion-reduce:transition-none {open
				? 'rotate-180'
				: ''}"
		/>
	</button>
	<DropdownMenu.Root>
		<DropdownMenu.Trigger
			aria-label="More actions for {name}"
			class={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}
			><Ellipsis class="size-4" /></DropdownMenu.Trigger
		>
		<DropdownMenu.Content align="end" class="w-44">
			<DropdownMenu.Item disabled={position === 0} onSelect={() => onmove(position - 1)}
				>Move up</DropdownMenu.Item
			>
			<DropdownMenu.Item disabled={position === count - 1} onSelect={() => onmove(position + 1)}
				>Move down</DropdownMenu.Item
			>
			{#if count > 2}
				<DropdownMenu.Item disabled={position === 0} onSelect={() => onmove(0)}
					>Move to top</DropdownMenu.Item
				>
			{/if}
			<DropdownMenu.Item onSelect={() => patch({ visible: !section.visible })}
				>{section.visible ? 'Hide' : 'Show'}</DropdownMenu.Item
			>
			<DropdownMenu.Separator />
			<DropdownMenu.Item onSelect={onremove}>Remove</DropdownMenu.Item>
		</DropdownMenu.Content>
	</DropdownMenu.Root>
</div>

{#if open}
	<div class="grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 pt-1 pb-5 sm:pl-8">
		{#if section.source !== 'container' && section.source !== 'image'}
			<div class="space-y-1">
				<Label for="heading-{section.id}">Heading</Label>
				<Input
					id="heading-{section.id}"
					value={section.heading}
					placeholder={section.source === 'richtext' ? 'None' : DEFAULT_HEADINGS[section.source]}
					oninput={(event) => patch({ heading: event.currentTarget.value })}
				/>
			</div>
			<ChoiceRow
				name="layout-{section.id}"
				label="Layout"
				value={section.source === 'richtext'
					? resolveSectionLayoutPreset(section)
					: (section.layoutPreset ?? 'auto')}
				options={SOURCE_LAYOUT_PRESETS[section.source]
					// An announcement on Auto is a banner, so there is nothing to choose between.
					.filter((value) => section.source !== 'richtext' || value !== 'auto')
					.map((value) => ({
						value,
						label: HOMEPAGE_LAYOUT_LABELS[value]
					}))}
				onchange={(value) =>
					patch({ layoutPreset: value as HomepageSectionConfig['layoutPreset'] })}
			/>
		{/if}

		{#if section.source === 'featured'}
			<div class="space-y-2">
				<HomepageFeaturedSearch
					onadd={addPick}
					existingIds={(section.items ?? []).map((item) => item.itemId)}
				/>
				<ul
					aria-label="Picks in {name}"
					use:dragHandleZone={{
						items: picks,
						flipDurationMs: 200,
						type: 'picks-' + section.id,
						zoneTabIndex: -1,
						dropTargetStyle: {}
					}}
					onconsider={(event: CustomEvent<DndEvent<(typeof picks)[number]>>) =>
						(picks = event.detail.items)}
					onfinalize={(event: CustomEvent<DndEvent<(typeof picks)[number]>>) =>
						savePicks(event.detail.items)}
				>
					{#each picks as item (item.id)}
						<li
							aria-label={item.title}
							animate:flip={{ duration: 200 }}
							class="flex min-h-11 items-center gap-2 bg-white py-1 text-sm"
						>
							{@render grip(item.title)}
							{@render picture({ id: item.itemId, coil: item.coil })}
							<span class="min-w-0 flex-1 truncate font-medium">{item.title}</span>
							<span class="shrink-0 text-[0.8125rem] text-[var(--mid)] max-sm:hidden"
								>{coilLabels[item.coil]}</span
							>
							<Button
								type="button"
								variant="ghost"
								size="icon-sm"
								data-remove
								aria-label="Remove {item.title}"
								onclick={(event) => removePick(item.id, event.currentTarget.closest('ul'))}
								><X /></Button
							>
						</li>
					{/each}
				</ul>
				{#if !picks.length}
					<p class="text-sm text-[var(--mid)]">Search above to choose up to 8 listings.</p>
				{/if}
			</div>
		{:else if section.source === 'richtext'}
			<div class="space-y-1" style:--format-top="7.7rem">
				<Label for="content-{section.id}">Text</Label>
				<RichTextEditor
					name="content-{section.id}"
					bind:value={() => section.content ?? '', (content) => patch({ content })}
					mode="staff"
					minHeight="7rem"
					placeholder="Write the announcement"
				/>
			</div>
		{:else if section.source === 'container'}
			<ChoiceRow
				name="columns-{section.id}"
				label="Columns"
				value={String(section.columns ?? 2)}
				options={[
					{ value: '2', label: 'Two' },
					{ value: '3', label: 'Three' }
				]}
				onchange={(value) => patch({ columns: value === '3' ? 3 : 2 })}
			/>
			<div>
				<div
					role="list"
					aria-label="Sections in {name}"
					class="divide-y"
					use:dragHandleZone={{
						items: children,
						flipDurationMs: 200,
						type: 'columns-' + section.id,
						zoneTabIndex: -1,
						dropTargetStyle: {}
					}}
					onconsider={(event: CustomEvent<DndEvent<HomepageSectionConfig>>) =>
						patch({ children: event.detail.items })}
					onfinalize={(event: CustomEvent<DndEvent<HomepageSectionConfig>>) =>
						patch({ children: event.detail.items })}
				>
					{#each children as child, index (child.id)}
						<div role="listitem" class="bg-white" animate:flip={{ duration: 200 }}>
							<HomepageSectionRow
								section={child}
								{previews}
								{pictures}
								{opened}
								position={index}
								count={children.length}
								{onpicture}
								onupdate={(next) =>
									patch({
										children: children.map((entry) => (entry.id === child.id ? next : entry))
									})}
								onmove={(to) => moveChild(index, to)}
								onremove={() => removeChild(index)}
							/>
						</div>
					{/each}
				</div>
				<DropdownMenu.Root>
					<DropdownMenu.Trigger class="{buttonVariants({ variant: 'outline', size: 'sm' })} mt-2"
						><Plus class="size-4" />Add to columns</DropdownMenu.Trigger
					>
					<DropdownMenu.Content align="start" class="w-48">
						{#each CONTAINER_CHILD_SOURCES as source (source)}
							<DropdownMenu.Item
								onSelect={() => {
									const child = createSection(source);
									opened[child.id] = true;
									patch({ children: [...children, child] });
								}}>{SOURCE_LABELS[source]}</DropdownMenu.Item
							>
						{/each}
					</DropdownMenu.Content>
				</DropdownMenu.Root>
			</div>
		{:else if section.source === 'image'}
			{#if section.imageUrl}
				<img
					src={section.imageUrl}
					alt=""
					class="h-32 w-full max-w-md border bg-muted {section.imageRounded === false
						? ''
						: 'rounded-lg'} {section.imageFit === 'contain' ? 'object-contain' : 'object-cover'}"
				/>
			{/if}
			<div class="grid gap-4 sm:grid-cols-2">
				{#each imageFields as { key, label, hint } (key)}
					<div class="space-y-1">
						<Label for="{key}-{section.id}">{label}</Label>
						<Input
							id="{key}-{section.id}"
							value={section[key] ?? ''}
							aria-describedby={hint ? `${key}-${section.id}-hint` : undefined}
							oninput={(event) =>
								patch({
									[key]:
										key === 'imageHref'
											? event.currentTarget.value.trim() || undefined
											: event.currentTarget.value
								})}
							onchange={(event) => {
								if (key !== 'imageAlt' && event.currentTarget.value.trim())
									patch({ [key]: webAddress(event.currentTarget.value) });
							}}
						/>
						{#if hint}<p id="{key}-{section.id}-hint" class="text-xs text-[var(--mid)]">
								{hint}
							</p>{/if}
					</div>
				{/each}
			</div>
			<ChoiceRow
				name="height-{section.id}"
				label="Height"
				value={section.imageHeight ?? 'md'}
				options={imageHeights}
				onchange={(value) => patch({ imageHeight: value as HomepageSectionConfig['imageHeight'] })}
			/>
			<ChoiceRow
				name="fit-{section.id}"
				label="Fit"
				value={section.imageFit ?? 'cover'}
				options={[
					{ value: 'cover', label: 'Fill the space' },
					{ value: 'contain', label: 'Show it all' }
				]}
				onchange={(value) => patch({ imageFit: value as HomepageSectionConfig['imageFit'] })}
			/>
			<label class="flex min-h-9 w-fit items-center gap-3 text-sm font-medium">
				<Switch
					checked={section.imageRounded !== false}
					onCheckedChange={(imageRounded) => patch({ imageRounded })}
				/>Rounded corners
			</label>
		{:else if feed}
			<div class="grid gap-4 sm:grid-cols-[6rem_minmax(0,1fr)_minmax(0,1fr)]">
				<div class="space-y-1">
					<Label for="limit-{section.id}">How many</Label>
					<Input
						id="limit-{section.id}"
						type="number"
						min="1"
						max="12"
						value={section.limit}
						onchange={(event) => {
							const limit = Math.min(
								Math.max(Math.round(Number(event.currentTarget.value)) || 1, 1),
								12
							);
							event.currentTarget.value = String(limit);
							patch({ limit });
						}}
					/>
				</div>
				<OptionField
					name="order-{section.id}"
					label="Order"
					value="{section.sortBy} {section.sortDir}"
					empty=""
					options={orders}
					onchange={(order) => {
						const [sortBy, sortDir] = order.split(' ');
						patch({ sortBy: sortBy as SortField, sortDir: sortDir as SortDir });
					}}
				/>
				<div class="space-y-1">
					<Label for="query-{section.id}">Only with these words</Label>
					<Input
						id="query-{section.id}"
						value={section.searchQuery ?? ''}
						placeholder="Any"
						onchange={(event) =>
							patch({ searchQuery: event.currentTarget.value.trim() || undefined })}
					/>
				</div>
			</div>
			{#if SOURCE_HAS_DATE_FILTER[section.source]}
				<label class="flex min-h-9 w-fit items-center gap-3 text-sm font-medium">
					<Switch
						checked={section.futureOnly}
						onCheckedChange={(futureOnly) => patch({ futureOnly })}
					/>Only upcoming
				</label>
			{/if}
			<div>
				<h3 class="text-sm font-semibold">Showing now</h3>
				<ul>
					{#each candidates as item (item.id)}
						<li class="flex min-h-11 items-center gap-3 py-1 text-sm">
							<span class={item.skipped ? 'opacity-50' : ''}>{@render picture(item)}</span>
							<span
								class="min-w-0 flex-1 truncate {item.skipped ? 'text-[var(--mid)]' : 'font-medium'}"
								>{item.title}</span
							>
							<Button
								type="button"
								variant="ghost"
								size="sm"
								aria-label="{item.skipped ? 'Show' : 'Skip'} {item.title}"
								onclick={() => toggleSkipped(item.id, !item.skipped)}
								>{item.skipped ? 'Show again' : 'Skip'}</Button
							>
						</li>
					{:else}
						<li class="py-1 text-sm text-[var(--mid)]">No published listing matches.</li>
					{/each}
				</ul>
			</div>
			<Disclosure title="Technical details">
				<div class="space-y-1">
					<Label for="excluded-{section.id}">IDs of skipped listings</Label>
					<Textarea
						id="excluded-{section.id}"
						rows={3}
						value={(section.excludedIds ?? []).join('\n')}
						onchange={(event) =>
							patch({
								excludedIds: event.currentTarget.value
									.split(/\r?\n/)
									.map((id) => id.trim())
									.filter(Boolean)
							})}
					/>
					<p class="text-xs text-[var(--mid)]">One per line</p>
				</div>
			</Disclosure>
		{/if}
	</div>
{/if}
