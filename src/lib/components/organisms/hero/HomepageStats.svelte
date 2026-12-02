<script lang="ts">
	import {
		HOMEPAGE_STAT_LABELS,
		HOMEPAGE_STAT_KINDS,
		type HomepageCounts,
		type HomepageStatKind
	} from '$lib/data/wordpress-homepage';
	let {
		counts,
		kinds = HOMEPAGE_STAT_KINDS
	}: { counts: HomepageCounts | null; kinds?: HomepageStatKind[] } = $props();
</script>

<div class="kb-shared-counts">
	{#each kinds as kind (kind)}
		<span><strong>{counts ? counts[kind] : '…'}</strong> {HOMEPAGE_STAT_LABELS[kind]}</span>
	{/each}
</div>

<style>
	.kb-shared-counts {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 28px;
		font: 400 14px/20px var(--font-sans);
		color: rgb(255 255 255 / 80%);
	}
	.kb-shared-counts strong {
		font-size: 18px;
		line-height: 28px;
		font-weight: 700;
		color: white;
	}
</style>
