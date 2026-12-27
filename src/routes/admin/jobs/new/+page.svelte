<script lang="ts">
	import JobForm from '$lib/components/organisms/admin/JobForm.svelte';

	let { data } = $props();
</script>

<JobForm choices={data.choices} organizations={data.organizations} />
