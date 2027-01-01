<script lang="ts">
	import ToolboxForm from '$lib/components/organisms/admin/ToolboxForm.svelte';

	let { data } = $props();
</script>

{#key data.resource.id}
	<ToolboxForm
		resource={data.resource}
		choices={data.choices}
		organizations={data.organizations}
		submission={data.submissionContext}
	/>
{/key}
