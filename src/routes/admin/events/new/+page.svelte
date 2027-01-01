<script lang="ts">
	import EventForm from '$lib/components/organisms/admin/EventForm.svelte';

	let { data } = $props();
</script>

<EventForm
	organizations={data.organizations}
	venues={data.venues}
	eventTypes={data.eventTypes}
	regionOptions={data.regionOptions ?? []}
	audienceOptions={data.audienceOptions ?? []}
	costOptions={data.costOptions ?? []}
/>
