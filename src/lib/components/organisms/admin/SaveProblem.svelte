<script lang="ts">
	import { resolve } from '$app/paths';

	/** Why the last save did not happen, under the page title until the next edit. */
	let {
		text,
		href
	}: {
		text: string;
		/** Where the version someone else saved can be read. */
		href?: string;
	} = $props();
</script>

{#if text}<p role="alert" class="order-last w-full text-sm text-destructive">
		{text}
		{#if href}<a
				class="ml-1 font-semibold text-link"
				href={resolve(href as '/')}
				target="_blank"
				rel="noreferrer">Open the saved version</a
			>{/if}
	</p>{/if}
