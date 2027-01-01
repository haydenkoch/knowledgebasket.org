<script lang="ts">
	import * as Card from '$lib/components/ui/card/index.js';
	import { Button } from '$lib/components/ui/button/index.js';

	let { data } = $props();
</script>

<Card.Root>
	<Card.Content>
		{#if data.follows.length === 0}
			<p class="text-base text-[var(--mid)]">
				You're not following any organizations yet. Use the follow button on an organization page to
				start.
			</p>
		{:else}
			<ul class="divide-y divide-[var(--rule)]">
				{#each data.follows as follow}
					<li class="flex items-center justify-between gap-4 py-4 first:pt-0 last:pb-0">
						<div class="min-w-0">
							<p class="truncate font-medium">{follow.organization.name}</p>
							<p class="text-sm text-[var(--mid)]">
								Following since {new Date(follow.followedAt).toLocaleDateString()}
							</p>
						</div>
						<Button href={`/o/${follow.organization.slug}`} size="sm" variant="outline">
							View
						</Button>
					</li>
				{/each}
			</ul>
		{/if}
	</Card.Content>
</Card.Root>
