<script lang="ts">
	import AddDialog from '$lib/components/organisms/admin/AddDialog.svelte';
	import TextField from '$lib/components/organisms/admin/TextField.svelte';
	import DirectoryTypeField from '$lib/components/organisms/admin/DirectoryTypeField.svelte';
	import DirectoryList from '$lib/components/organisms/admin/DirectoryList.svelte';
	import * as Empty from '$lib/components/ui/empty/index.js';
	import { humanizeIdentifier } from '$lib/utils/display';
	import ListToolbar from '$lib/components/organisms/admin/ListToolbar.svelte';
	import OptionField from '$lib/components/organisms/admin/OptionField.svelte';
	import { directoryOptions } from '$lib/components/organisms/admin/editor-support';

	let { data } = $props();
</script>

<div class="space-y-3 pt-0">
	{#snippet actions()}
		<AddDialog
			noun="venue"
			description="Only a name is needed. Add the rest any time."
			action="?/createVenue"
		>
			<div class="grid gap-3 sm:grid-cols-2">
				<TextField name="name" label="Name" required />
				<DirectoryTypeField name="venueType" />
			</div>
			<TextField name="address" label="Street address" />
			<div class="grid grid-cols-2 gap-3 max-sm:*:first:col-span-2 sm:grid-cols-3">
				<TextField name="city" label="City" />
				<TextField name="state" label="State" />
				<TextField name="zip" label="ZIP" />
			</div>
			<div class="grid gap-3 sm:grid-cols-2">
				<OptionField
					name="organizationId"
					label="Organization"
					options={directoryOptions(data.organizations)}
				/>
				<TextField name="website" label="Website" type="url" />
			</div>
		</AddDialog>
	{/snippet}
	{#if data.venues.length === 0 && !data.currentSearch && data.currentPage === 1}
		<ListToolbar title="Venues" {actions} />
		<Empty.Root>
			<Empty.Header>
				<h2 class="mb-1 text-lg font-semibold">No venues yet</h2>
				<Empty.Description>Add a place once and use it on every event.</Empty.Description>
			</Empty.Header>
			<Empty.Content>{@render actions()}</Empty.Content>
		</Empty.Root>
	{:else}<DirectoryList
			area="venues"
			records={data.venues.map((r) => ({
				id: r.id,
				imageUrl: r.imageUrl,
				name: r.name,
				linked: data.eventCounts[r.id] ?? 0,
				details: [
					r.venueType ? humanizeIdentifier(r.venueType) : null,
					[r.city, r.state].filter(Boolean).join(', ')
				]
			}))}
			total={data.total}
			currentPage={data.currentPage}
			pageSize={data.pageSize}
			search={data.currentSearch}
			sort={data.currentSort}
			{actions}
		/>{/if}
</div>
