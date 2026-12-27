<script lang="ts">
	import type { Snippet } from 'svelte';
	let { children }: { children?: Snippet } = $props();
</script>

<div class="mb-1 text-lg font-semibold text-foreground">{@render children?.()}</div>
