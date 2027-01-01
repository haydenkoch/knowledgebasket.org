<script lang="ts">
	import FundingForm from '$lib/components/organisms/admin/FundingForm.svelte';

	let { data } = $props();
</script>

<FundingForm choices={data.choices} organizations={data.organizations} />
