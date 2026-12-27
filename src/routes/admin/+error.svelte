<script lang="ts">
	import { page } from '$app/state';
	import { Button } from '$lib/components/ui/button/index.js';
	import * as Empty from '$lib/components/ui/empty/index.js';

	const words = $derived(
		page.status === 404
			? { title: 'Page not found', text: 'It may have been deleted, or the link may be wrong.' }
			: page.status === 403
				? {
						title: 'Only admins can open this page',
						text: 'Ask an admin if you need something here.'
					}
				: { title: 'This page did not load', text: 'Try again in a moment.' }
	);
</script>

<svelte:head><title>{words.title} | KB Admin</title></svelte:head>

<div class="grid min-h-[60vh] place-items-center">
	<Empty.Root>
		<Empty.Header>
			<Empty.Title><h1>{words.title}</h1></Empty.Title>
			<Empty.Description>{words.text}</Empty.Description>
		</Empty.Header>
		<Empty.Content>
			<div class="flex justify-center gap-2">
				{#if page.status !== 404 && page.status !== 403}
					<Button size="sm" variant="outline" onclick={() => location.reload()}>Try again</Button>
				{/if}
				<Button size="sm" href="/admin">Go to Inbox</Button>
			</div>
		</Empty.Content>
	</Empty.Root>
</div>
