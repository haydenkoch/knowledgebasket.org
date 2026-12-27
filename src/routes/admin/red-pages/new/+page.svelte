<script lang="ts">
	import RedPagesForm from '$lib/components/organisms/admin/RedPagesForm.svelte';

	let { data } = $props();
</script>

<RedPagesForm choices={data.choices} organizations={data.organizations} />
