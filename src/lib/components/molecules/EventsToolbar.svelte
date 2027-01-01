<script lang="ts">
	let { filteredTotal = 0 }: { filteredTotal?: number } = $props();
</script>

<p class="kb-result-summary" role="status" aria-live="polite" aria-atomic="true">
	{filteredTotal.toLocaleString()}
	{filteredTotal === 1 ? 'event' : 'events'}
</p>
