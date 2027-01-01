<script lang="ts">
	import { untrack } from 'svelte';
	import { beforeNavigate } from '$app/navigation';
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { flip } from 'svelte/animate';
	import { toast } from 'svelte-sonner';
	import { dragHandleZone, type DndEvent } from 'svelte-dnd-action';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Eye from '@lucide/svelte/icons/eye';
	import Plus from '@lucide/svelte/icons/plus';
	import { shortDate } from '$lib/admin/labels';
	import SaveProblem from '$lib/components/organisms/admin/SaveProblem.svelte';
	import AdminPageHeader from '$lib/components/organisms/admin/AdminPageHeader.svelte';
	import { keepFocus, lostText } from '$lib/components/organisms/admin/editor-support';
	import HomepageSectionRow from '$lib/components/organisms/admin/homepage/HomepageSectionRow.svelte';
	import {
		SOURCE_LABELS,
		allSections,
		focusSection,
		sectionName,
		type SectionPreviews
	} from '$lib/components/organisms/admin/homepage/homepage-support';
	import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
	import { IsMobile } from '$lib/hooks/is-mobile.svelte';
	import { Button, buttonVariants } from '$lib/components/ui/button/index.js';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
	import {
		SOURCE_SORT_OPTIONS,
		createSection,
		type HomepageSectionConfig,
		type SectionSource
	} from '$lib/data/homepage';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	/** Menu items for small windows only. Hidden by CSS, one would stop the arrow keys. */
	const narrow = new IsMobile(640);

	let sections = $derived<HomepageSectionConfig[]>(data.draftConfig.sections);
	let previews = $derived<SectionPreviews>(data.sectionPreviews);
	let opened = $state<Record<string, boolean>>({});
	/** What was open before a drag folded everything. */
	let folded: Record<string, boolean> | undefined;
	let saving = $state(false);
	/** Pictures of listings picked since the page loaded. The saved homepage holds only the listing. */
	let picked = $state<Record<string, string>>({});
	let asking = $state<'publish' | 'discard' | ''>('');

	const payload = $derived(JSON.stringify(sections));
	const loaded = $derived(JSON.stringify(data.draftConfig.sections));
	const unsaved = $derived(payload !== loaded);
	const canPublish = $derived(!saving && sections.length > 0 && (data.hasChanges || unsaved));

	let added: HomepageSectionConfig | undefined;
	function addSection(source: SectionSource) {
		const section = createSection(source);
		opened[section.id] = true;
		sections = [...sections, section];
		added = section;
	}
	function moveSection(from: number, to: number) {
		const next = [...sections];
		const [section] = next.splice(from, 1);
		next.splice(to, 0, section);
		sections = next;
		toast.success(`${sectionName(section)} is now number ${to + 1}`);
	}
	function removeSection(index: number) {
		const section = sections[index];
		const next = sections[index + 1] ?? sections[index - 1];
		sections = sections.filter((entry) => entry.id !== section.id);
		focusSection(next);
		toast(`${sectionName(section)} removed`, {
			action: {
				label: 'Undo',
				onClick: () => {
					if (sections.some((entry) => entry.id === section.id)) return;
					const next = [...sections];
					next.splice(index, 0, section);
					sections = next;
					focusSection(section);
				}
			}
		});
	}

	/* Keep what each section shows in step with its settings. */
	const settingsOf = (s: HomepageSectionConfig) =>
		JSON.stringify([s.limit, s.sortBy, s.sortDir, s.futureOnly, s.searchQuery, s.excludedIds]);
	let asked: Record<string, string> = {};
	const timers: Record<string, ReturnType<typeof setTimeout>> = {};
	async function refreshPreview(section: HomepageSectionConfig, settings: string) {
		try {
			const response = await fetch('/api/admin/homepage-preview', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(section)
			});
			if (!response.ok) throw new Error('Preview request failed');
			const { items } = (await response.json()) as { items: SectionPreviews[string] };
			// A slower, older answer must not replace a newer one.
			if (asked[section.id] === settings) previews = { ...previews, [section.id]: items };
		} catch {
			toast.error('Could not update the list for this section. Your changes are still here.');
		}
	}
	$effect(() => {
		for (const section of allSections(sections)) {
			if (!SOURCE_SORT_OPTIONS[section.source].length) continue;
			const settings = settingsOf(section);
			const before = asked[section.id];
			asked[section.id] = settings;
			const known = untrack(() => previews[section.id]);
			if (before === settings || (before === undefined && known)) continue;
			clearTimeout(timers[section.id]);
			timers[section.id] = setTimeout(() => void refreshPreview(section, settings), 300);
		}
	});

	/** What went wrong with the last save. */
	let failed = $state('');
	/** Someone else saved first, so editing again will not help. */
	let conflict = $state(false);
	$effect(() => {
		void payload;
		untrack(() => {
			if (!conflict) failed = '';
		});
	});

	const save =
		(message: string): SubmitFunction =>
		({ cancel }) => {
			if (saving) return cancel();
			const place = document.activeElement;
			const publishing = asking === 'publish';
			saving = true;
			asking = '';
			failed = '';
			conflict = false;
			return async ({ result, update }) => {
				try {
					if (result.type === 'error') {
						failed = lostText(result);
						return;
					}
					if (result.type === 'failure') {
						failed = String(result.data?.error ?? 'That did not work. Try again.');
						conflict = result.status === 409;
						return;
					}
					await update({ reset: false });
					toast.success(message);
					if (previewTab) previewTab.location.href = '/?preview=draft';
					previewTab = null;
				} finally {
					saving = false;
					void keepFocus(() =>
						publishing
							? document.getElementById('publish-homepage')
							: place instanceof HTMLElement && place.isConnected
								? place
								: null
					);
					previewTab?.close();
					previewTab = null;
				}
			};
		};
	/* The preview shows the saved draft, so save first. The tab opens in the click, or it is blocked. */
	let draftForm: HTMLFormElement;
	let previewTab: Window | null = null;
	function previewDraft(event: MouseEvent) {
		if (!unsaved) return;
		event.preventDefault();
		saveAndPreview();
	}
	function saveAndPreview() {
		previewTab = window.open('', '_blank');
		draftForm.requestSubmit();
	}

	beforeNavigate(({ cancel, willUnload }) => {
		if (!willUnload && unsaved && !confirm('Leave without saving the homepage draft?')) cancel();
	});
	const standing = $derived.by(() => {
		if (saving) return 'Saving…';
		if (unsaved) return 'Unsaved changes';
		if (data.hasChanges) return 'Draft saved, not published yet';
		const published = data.publishMeta?.publishedAt;
		return published ? `Published ${shortDate(published)}` : 'Published';
	});
</script>

<svelte:head><title>Homepage | KB Admin</title></svelte:head>
<svelte:window
	onbeforeunload={(event) => {
		if (unsaved) event.preventDefault();
	}}
/>

<div class="max-w-4xl pb-8">
	<AdminPageHeader sticky title="Homepage" {standing}>
		{#snippet actions()}
			<Button
				href="/?preview=draft"
				target="_blank"
				rel="noreferrer"
				size="sm"
				variant="ghost"
				class="max-sm:hidden"
				disabled={saving || !sections.length}
				onclick={previewDraft}><Eye class="size-4" />Preview</Button
			>
			<DropdownMenu.Root>
				<DropdownMenu.Trigger
					aria-label="More actions"
					class={[
						buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
						!(data.hasChanges || unsaved) && 'sm:hidden'
					]}><Ellipsis class="size-4" /></DropdownMenu.Trigger
				>
				<DropdownMenu.Content align="end" class="w-52">
					{#if narrow.current}<DropdownMenu.Item
							disabled={saving || !sections.length}
							onSelect={() =>
								unsaved ? saveAndPreview() : window.open('/?preview=draft', '_blank', 'noreferrer')}
							>Preview</DropdownMenu.Item
						>{/if}
					<DropdownMenu.Item
						disabled={saving || !(data.hasChanges || unsaved)}
						onSelect={() => (asking = 'discard')}>Discard draft…</DropdownMenu.Item
					>
				</DropdownMenu.Content>
			</DropdownMenu.Root>
			<Button
				form="homepage-draft"
				type="submit"
				size="sm"
				variant="outline"
				aria-disabled={saving || !unsaved || !sections.length}
				><span>Save<span class="max-sm:sr-only">&nbsp;draft</span></span></Button
			>
			<Button
				id="publish-homepage"
				type="button"
				size="sm"
				aria-disabled={!canPublish}
				onclick={() => canPublish && (asking = 'publish')}>Publish…</Button
			>
		{/snippet}
		{#snippet problem()}
			<SaveProblem text={failed} href={conflict ? '/admin/settings/homepage' : undefined} />
		{/snippet}
	</AdminPageHeader>

	<!-- The header already leaves room under its line. -->
	<div inert={saving} class="-mt-3">
		{#if data.unavailablePicks.length}
			<p class="my-3 rounded-md border p-3 text-sm" role="status">
				<strong class="font-semibold"
					>Visitors will not see {data.unavailablePicks.join(', ')}.</strong
				>
				Check the listing’s dates and visibility before publishing.
			</p>
		{/if}
		<form
			method="POST"
			id="homepage-draft"
			bind:this={draftForm}
			action="?/saveSections"
			use:enhance={(input) =>
				unsaved && sections.length ? save('Homepage draft saved')(input) : input.cancel()}
		>
			<input type="hidden" name="sectionsPayload" value={payload} />
			<input type="hidden" name="loadedSections" value={loaded} />
			<div
				role="list"
				aria-label="Homepage sections"
				class="divide-y"
				use:dragHandleZone={{
					items: sections,
					flipDurationMs: 200,
					type: 'sections',
					zoneTabIndex: -1,
					dropTargetStyle: {}
				}}
				onconsider={(event: CustomEvent<DndEvent<HomepageSectionConfig>>) => {
					sections = event.detail.items;
					// Letting go with the keyboard ends here, without a finalize event.
					if (event.detail.info.trigger === 'dragStopped') {
						opened = folded ?? opened;
						folded = undefined;
						return;
					}
					folded ??= opened;
					opened = {};
				}}
				onfinalize={(event: CustomEvent<DndEvent<HomepageSectionConfig>>) => {
					sections = event.detail.items;
					opened = folded ?? opened;
					folded = undefined;
				}}
			>
				{#each sections as section, index (section.id)}
					<div
						role="listitem"
						aria-label={sectionName(section)}
						class="bg-white"
						animate:flip={{ duration: 200 }}
					>
						<HomepageSectionRow
							{section}
							{previews}
							pictures={{ ...picked, ...data.pickPictures }}
							onpicture={(itemId, imageUrl) => (picked[itemId] = imageUrl)}
							{opened}
							position={index}
							count={sections.length}
							onupdate={(next) =>
								(sections = sections.map((entry) => (entry.id === section.id ? next : entry)))}
							onmove={(to) => moveSection(index, to)}
							onremove={() => removeSection(index)}
						/>
					</div>
				{/each}
			</div>
		</form>
		{#if !sections.length}
			<p class="py-4 text-sm text-[var(--mid)]">
				The homepage needs at least one section. Add the first one.
			</p>
		{/if}
		<DropdownMenu.Root>
			<DropdownMenu.Trigger class="{buttonVariants({ variant: 'outline', size: 'sm' })} mt-3"
				><Plus class="size-4" />Add section</DropdownMenu.Trigger
			>
			<DropdownMenu.Content
				align="start"
				class="w-48"
				onCloseAutoFocus={(event) => {
					if (!added) return;
					event.preventDefault();
					focusSection(added);
					added = undefined;
				}}
			>
				{#each Object.entries(SOURCE_LABELS) as [source, label] (source)}
					<DropdownMenu.Item onSelect={() => addSection(source as SectionSource)}
						>{label}</DropdownMenu.Item
					>
				{/each}
			</DropdownMenu.Content>
		</DropdownMenu.Root>
	</div>
</div>

<AlertDialog.Root bind:open={() => !!asking, (open) => !open && (asking = '')}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title
				>{asking === 'discard' ? 'Discard the draft?' : 'Publish the homepage?'}</AlertDialog.Title
			>
			<AlertDialog.Description
				>{asking === 'discard'
					? 'Your draft goes back to what visitors see now. This cannot be undone.'
					: 'Visitors see your changes right away.'}</AlertDialog.Description
			>
		</AlertDialog.Header>
		<form
			method="POST"
			action={asking === 'discard' ? '?/resetDraft' : '?/publishDraft'}
			use:enhance={(input) =>
				save(asking === 'discard' ? 'Draft discarded' : 'Homepage published')(input)}
		>
			<input type="hidden" name="loadedSections" value={loaded} />
			{#if asking !== 'discard'}<input type="hidden" name="sectionsPayload" value={payload} />{/if}
			<AlertDialog.Footer>
				<AlertDialog.Cancel type="button">Cancel</AlertDialog.Cancel>
				<AlertDialog.Action
					type="submit"
					class={asking === 'discard' ? buttonVariants({ variant: 'destructive' }) : ''}
					>{asking === 'discard' ? 'Discard draft' : 'Publish'}</AlertDialog.Action
				>
			</AlertDialog.Footer>
		</form>
	</AlertDialog.Content>
</AlertDialog.Root>
