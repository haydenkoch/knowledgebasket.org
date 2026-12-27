<script lang="ts">
	import { friendly, healthLabel } from '$lib/admin/labels.js';
	import StatusBadge from './StatusBadge.svelte';
	let { health = 'unknown' }: { health?: string | null } = $props();
	const tones: Record<string, 'good' | 'warn' | 'bad'> = {
		healthy: 'good',
		degraded: 'warn',
		stale: 'warn',
		unhealthy: 'bad',
		broken: 'bad',
		auth_required: 'bad'
	};
</script>

<StatusBadge
	label={friendly(healthLabel, health ?? 'unknown')}
	tone={tones[health ?? ''] ?? 'none'}
/>
