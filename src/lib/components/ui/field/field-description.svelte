<script lang="ts">
	import type { Snippet } from 'svelte';
	let { children }: { children?: Snippet } = $props();
</script>

<p class="text-sm leading-snug text-[var(--mid)]">{@render children?.()}</p>
