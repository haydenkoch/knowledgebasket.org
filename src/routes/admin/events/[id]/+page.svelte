<script lang="ts">
	import { resolve } from '$app/paths';
	import { shortDate } from '$lib/admin/labels';
	import EventForm from '$lib/components/organisms/admin/EventForm.svelte';

	let { data } = $props();
</script>

{#key data.event.id}
	<EventForm
		event={data.event}
		organizations={data.organizations}
		venues={data.venues}
		eventTypes={data.eventTypes}
		regionOptions={data.regionOptions ?? []}
		audienceOptions={data.audienceOptions ?? []}
		costOptions={data.costOptions ?? []}
		featuredBy={data.featuredBy}
		submission={{
			createdAt: data.event.createdAt,
			submitterName: data.event.submitterName,
			submitterEmail: data.event.submitterEmail
		}}
	/>
{/key}

{#if data.children.length > 0}
	<section class="mx-auto max-w-[46rem] border-t py-4 lg:px-7">
		<h2 class="text-sm font-semibold">Events in this series</h2>
		<ul class="mt-1 text-sm">
			{#each data.children as child (child.id)}
				<li class="flex min-h-9 items-center justify-between gap-3">
					<a
						href={resolve('/admin/events/[id]', { id: child.id })}
						class="min-w-0 truncate font-medium hover:text-link">{child.title}</a
					>
					<span class="shrink-0 text-[var(--mid)]"
						>{child.startDate ? shortDate(child.startDate) : 'No date'}</span
					>
				</li>
			{/each}
		</ul>
	</section>
{/if}
