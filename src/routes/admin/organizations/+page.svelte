<script lang="ts">
	import AddDialog from '$lib/components/organisms/admin/AddDialog.svelte';
	import TextField from '$lib/components/organisms/admin/TextField.svelte';
	import DirectoryTypeField from '$lib/components/organisms/admin/DirectoryTypeField.svelte';
	import DirectoryList from '$lib/components/organisms/admin/DirectoryList.svelte';
	import * as Empty from '$lib/components/ui/empty/index.js';
	import { humanizeIdentifier } from '$lib/utils/display';
	import ListToolbar from '$lib/components/organisms/admin/ListToolbar.svelte';

	let { data } = $props();
</script>

<div class="space-y-3 pt-0">
	{#snippet actions()}
		<AddDialog
			noun="organization"
			description="Only a name is needed. Add the rest any time."
			action="?/createOrganization"
		>
			<div class="grid gap-3 sm:grid-cols-2">
				<TextField name="name" label="Name" required />
				<DirectoryTypeField name="orgType" />
			</div>
			<TextField name="description" label="Description" rows={2} />
			<div class="grid gap-3 sm:grid-cols-3">
				<TextField name="email" label="Email" type="email" />
				<TextField name="website" label="Website" type="url" />
				<TextField name="region" label="Region" />
			</div>
		</AddDialog>
	{/snippet}
	{#if data.organizations.length === 0 && !data.currentSearch && data.currentPage === 1}
		<ListToolbar title="Organizations" {actions} />
		<Empty.Root>
			<Empty.Header>
				<h2 class="mb-1 text-lg font-semibold">No organizations yet</h2>
				<Empty.Description>Add an organization once and use it on every listing.</Empty.Description>
			</Empty.Header>
			<Empty.Content>{@render actions()}</Empty.Content>
		</Empty.Root>
	{:else}<DirectoryList
			area="organizations"
			records={data.organizations.map((r) => ({
				id: r.id,
				logoUrl: r.logoUrl,
				name: r.name,
				linked: data.listingCounts[r.id] ?? 0,
				details: [r.orgType ? humanizeIdentifier(r.orgType) : null, r.region, r.email]
			}))}
			total={data.total}
			currentPage={data.currentPage}
			pageSize={data.pageSize}
			search={data.currentSearch}
			sort={data.currentSort}
			{actions}
		/>{/if}
</div>
