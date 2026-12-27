<script lang="ts">
	import JobForm from '$lib/components/organisms/admin/JobForm.svelte';

	let { data } = $props();
</script>

{#key data.job.id}
	<JobForm
		job={data.job}
		choices={data.choices}
		organizations={data.organizations}
		submission={data.submissionContext}
	/>
{/key}
