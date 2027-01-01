<script lang="ts">
	import FundingForm from '$lib/components/organisms/admin/FundingForm.svelte';

	let { data } = $props();
</script>

{#key data.funding.id}
	<FundingForm
		funding={data.funding}
		choices={data.choices}
		organizations={data.organizations}
		submission={data.submissionContext}
	/>
{/key}
