<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import type { ToolboxItem } from '$lib/data/kb';
	import type { ListingChoices } from '$lib/server/taxonomy';
	import RichTextEditor from '$lib/components/molecules/RichTextEditor.svelte';
	import { toolboxMediaTypeOptions } from '$lib/data/formSchema';
	import { formatToolboxLabel } from '$lib/toolbox/presentation';
	import AdminEditorSection from './AdminEditorSection.svelte';
	import AdminEditorShell from './AdminEditorShell.svelte';
	import AdminOptionChipsField from './AdminOptionChipsField.svelte';
	import ChoiceRow from './ChoiceRow.svelte';
	import DateField from './DateField.svelte';
	import EditorExtra from './EditorExtra.svelte';
	import OptionField from './OptionField.svelte';
	import TextField from './TextField.svelte';
	import {
		directoryOptions,
		missing,
		type DirectoryChoice,
		type EditorCheck
	} from './editor-support';

	let {
		resource,
		choices,
		organizations = [],
		submission
	}: {
		/** Absent for a new resource. */
		resource?: ToolboxItem;
		choices: ListingChoices;
		organizations?: DirectoryChoice[];
		submission?: ComponentProps<typeof AdminEditorShell>['submission'];
	} = $props();
	let kind = $derived(resource?.contentMode || 'link');
	let body = $derived(resource?.body ?? '');
	let description = $derived(resource?.description ?? '');
	/** Older listings can show the public other words for the type than the one chosen. */
	const shownType = $derived(
		formatToolboxLabel(resource?.mediaType) !== formatToolboxLabel(resource?.resourceType)
			? resource?.mediaType
			: undefined
	);

	const check = (data: FormData): EditorCheck[] =>
		missing(
			data,
			[
				['title', 'Title'],
				['resourceType', 'Resource type'],
				...(kind === 'link' ? [['externalUrl', 'Link'] as const] : []),
				...(kind === 'file' ? [['fileUrl', 'File link'] as const] : []),
				...(kind === 'hosted' ? [['body', 'Article'] as const] : []),
				['sourceName', 'Source'],
				['category', 'Category'],
				['description', kind === 'hosted' ? 'Short description' : 'Description']
			],
			['title', 'resourceType', 'externalUrl', 'fileUrl', 'body']
		);
</script>

<AdminEditorShell
	section="toolbox"
	noun="resource"
	listing={resource}
	title={resource?.title ?? ''}
	titlePlaceholder="Resource title"
	{submission}
	{check}
>
	{#snippet children()}
		<!-- An article's text stays in the form while another kind is chosen, so trying one never loses it. -->
		{#if kind === 'hosted'}
			<div data-label="Article">
				<RichTextEditor
					mode="staff"
					minHeight="14rem"
					placeholder="Start your article…"
					bind:value={body}
					name="body"
				/>
			</div>
			<div class="mt-4 border-t pt-2">
				<EditorExtra
					name="description"
					label="Short description"
					bind:value={description}
					placeholder="One or two sentences for lists and search"
				/>
			</div>
		{:else}
			<input type="hidden" name="body" data-label="Article" value={body} />
			<div data-label="Description">
				<RichTextEditor
					mode="staff"
					minHeight="45vh"
					placeholder="Describe this resource…"
					bind:value={description}
					name="description"
				/>
			</div>
		{/if}
	{/snippet}
	{#snippet sidebar()}
		<ChoiceRow
			name="contentMode"
			label="Kind"
			value={kind}
			onchange={(value) => (kind = value)}
			options={[
				{ value: 'link', label: 'Link' },
				{ value: 'hosted', label: 'Article' },
				{ value: 'file', label: 'File' }
			]}
		/>
		<TextField
			name="externalUrl"
			label="Link"
			type="url"
			hidden={kind !== 'link'}
			required={kind === 'link'}
			value={resource?.externalUrl}
		/>
		<TextField
			name="fileUrl"
			label="File link"
			type="url"
			hidden={kind !== 'file'}
			required={kind === 'file'}
			value={resource?.fileUrl}
		/>
		<OptionField
			name="resourceType"
			label="Resource type"
			required
			value={resource?.resourceType}
			options={toolboxMediaTypeOptions}
		/>
		{#if shownType}<TextField
				name="mediaType"
				label="Type, as shown"
				value={shownType}
				hint="Clear this to show the resource type"
			/>{/if}
		<OptionField
			name="category"
			label="Category"
			value={resource?.category}
			options={choices.classifications}
		/>
		<TextField name="sourceName" label="Source" value={resource?.sourceName} />

		<div class="-mb-4">
			<AdminEditorSection storageKey="toolbox:classification" title="Categories">
				<AdminOptionChipsField
					name="categories"
					label="Other categories"
					options={choices.classifications.filter((option) => option.value)}
					selected={resource?.categories ?? []}
					placeholder="Add categories"
					description="Not shown to the public"
				/>
				<TextField
					name="tags"
					label="Tags"
					rows={3}
					value={resource?.tags?.join('\n')}
					hint="One per line"
				/>
			</AdminEditorSection>
			<AdminEditorSection storageKey="toolbox:credits" title="Author and dates">
				<TextField name="author" label="Author" value={resource?.author} />
				<OptionField
					name="organizationId"
					label="Organization"
					value={resource?.organizationId}
					options={directoryOptions(organizations)}
				/>
				<DateField name="publishDate" label="First published" value={resource?.publishDate} />
				<DateField
					name="lastReviewedAt"
					label="Last reviewed"
					value={resource?.lastReviewedAt}
					hint="Not shown to the public"
				/>
			</AdminEditorSection>
		</div>
	{/snippet}
</AdminEditorShell>
