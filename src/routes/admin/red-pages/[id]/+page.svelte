<script lang="ts">
	import RedPagesForm from '$lib/components/organisms/admin/RedPagesForm.svelte';

	let { data } = $props();
</script>

{#key data.business.id}
	<RedPagesForm
		business={data.business}
		choices={data.choices}
		organizations={data.organizations}
		submission={data.submissionContext}
	/>
{/key}
