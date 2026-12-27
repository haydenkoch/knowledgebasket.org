<script lang="ts">
	import ToolboxForm from '$lib/components/organisms/admin/ToolboxForm.svelte';

	let { data } = $props();
</script>

<ToolboxForm choices={data.choices} organizations={data.organizations} />
