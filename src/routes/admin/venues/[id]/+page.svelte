<script lang="ts">
	import DirectoryRecord from '$lib/components/organisms/admin/DirectoryRecord.svelte';
	import DirectoryTypeField from '$lib/components/organisms/admin/DirectoryTypeField.svelte';
	import ImageField from '$lib/components/organisms/admin/ImageField.svelte';
	import OptionField from '$lib/components/organisms/admin/OptionField.svelte';
	import { directoryOptions } from '$lib/components/organisms/admin/editor-support';
	import TextField from '$lib/components/organisms/admin/TextField.svelte';

	let { data } = $props();
	const venue = $derived(data.venue);
	let picture = $state<FileList>();
	$effect(() => {
		void venue.imageUrl;
		picture = undefined;
	});
</script>

{#key venue.id}
	<DirectoryRecord
		noun="venue"
		section="venues"
		record={venue}
		saveAction="?/updateVenue"
		deleteAction="?/deleteVenue"
		mergeAction="?/mergeVenues"
		mergeText="Their events move to this venue, and these entries are removed for good. Details here stay, and only empty ones are filled in. Check they really are the same place first."
		listings={data.listings}
		counts={{ events: data.impact.events }}
		matches={data.suggestedMatches.map((match) => ({
			id: match.venue.id,
			name: match.venue.name,
			reasons: match.reasons,
			count: match.eventCount
		}))}
	>
		{#snippet children()}
			<div data-label="Picture">
				<ImageField name="image" label="Picture" src={venue.imageUrl} wide bind:files={picture} />
			</div>
			<TextField name="name" label="Name" required value={venue.name} />
			<TextField name="description" label="Description" rows={5} value={venue.description} />
			<TextField
				name="aliases"
				label="Other names"
				rows={2}
				value={(venue.aliases ?? []).join('\n')}
				hint="One per line. Search and imports match these too."
			/>
		{/snippet}
		{#snippet sidebar()}
			<DirectoryTypeField name="venueType" value={venue.venueType} />
			<OptionField
				name="organizationId"
				label="Organization"
				value={venue.organizationId}
				options={directoryOptions(data.organizations)}
			/>
			<TextField name="address" label="Street address" value={venue.address} />
			<TextField name="city" label="City" value={venue.city} />
			<div class="grid grid-cols-2 gap-3">
				<TextField name="state" label="State" value={venue.state} />
				<TextField name="zip" label="ZIP" value={venue.zip} />
			</div>
			<TextField name="website" label="Website" type="url" value={venue.website} />
		{/snippet}
	</DirectoryRecord>
{/key}
