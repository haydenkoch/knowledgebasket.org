<script lang="ts">
	import { resolve } from '$app/paths';
	import { enhance } from '$app/forms';
	import type { SubmitFunction } from '@sveltejs/kit';
	import { Button } from '$lib/components/ui/button/index.js';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	let saving = $state.raw<FormData | null>(null);
	const tabs = [
		['all', 'All'],
		['sources', 'Imports'],
		['events', 'Events'],
		['submissions', 'Submissions'],
		['claims', 'Claims']
	];

	const review: SubmitFunction = ({ formData, cancel }) => {
		if (saving) return cancel();
		saving = formData;
		return async ({ update }) => {
			try {
				await update();
			} finally {
				saving = null;
			}
		};
	};
</script>

<svelte:head>
	<title>Work queue | Knowledge Basket</title>
</svelte:head>

<div class="mx-auto max-w-5xl py-6 text-[var(--dark)]">
	<div class="flex flex-wrap items-baseline justify-between gap-2">
		<h1 class="font-display text-3xl font-bold">Work queue</h1>
		<p class="text-sm text-[var(--mid)]" role="status">
			Needs attention <strong class="ml-1 tabular-nums">{data.total}</strong>
		</p>
	</div>
	<nav class="mt-4 flex flex-wrap gap-1" aria-label="Filter work queue">
		{#each tabs as [key, label] (key)}
			<a
				href={key === 'all' ? resolve('/admin') : resolve(`/admin?tab=${key}`)}
				aria-current={data.tab === key ? 'page' : undefined}
				class="rounded-md px-3 py-2 text-sm font-semibold hover:bg-muted aria-[current=page]:bg-primary aria-[current=page]:text-primary-foreground"
				>{label}</a
			>
		{/each}
	</nav>
	{#if data.privacyCount === null}
		<p role="alert">Privacy requests are unavailable. Check the database migrations.</p>
	{:else if data.privacyCount}
		<a class="mt-4 block text-primary underline" href={resolve('/admin/privacy')}
			>Privacy requests ({data.privacyCount})</a
		>
	{/if}
	{#if data.sourceIssues && (data.tab === 'all' || data.tab === 'sources')}
		<a href={resolve('/admin/sources/health')} class="mt-4 block text-sm text-primary underline">
			Check {data.sourceIssues}
			{data.sourceIssues === 1 ? 'source' : 'sources'} with import problems
		</a>
	{/if}
	{#if form?.error}
		<p role="alert" class="mt-4 text-destructive">{form.error}</p>
	{/if}

	{#each data.sections as section (section.key)}
		<section class="mt-7" aria-labelledby={section.key}>
			<div
				class="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--rule)] pb-2"
			>
				<h2 id={section.key} class="text-lg font-semibold">
					{section.title}
					<span class="ml-1 text-base font-normal text-[var(--mid)]">{section.count}</span>
				</h2>
				{#if section.key !== 'claims' || (data.tab !== 'claims' && section.count > data.limit)}
					<a
						class="text-sm font-semibold text-primary underline underline-offset-4"
						href={resolve(section.href)}
					>
						View all<span class="sr-only"> {section.title}</span>
					</a>
				{/if}
			</div>
			<ul class="divide-y divide-[var(--rule)]">
				{#each section.items as item (item.id)}
					<li class="flex flex-col gap-3 py-4 md:flex-row md:items-center md:justify-between">
						<div class="min-w-0 space-y-1 [overflow-wrap:anywhere]">
							<a href={resolve(item.href)} class="text-base font-bold text-primary hover:underline"
								>{item.title}</a
							>
							{#if item.detail}
								<p class="text-sm leading-5 text-[var(--mid)]">
									{#if item.highPriority}<strong class="mr-2 text-[var(--color-ember-900)]"
											>High priority</strong
										>{/if}
									{item.detail}
								</p>
							{/if}
							{#if item.excerpt}<p class="max-w-prose text-sm leading-5">{item.excerpt}</p>{/if}
						</div>
						{#if section.key !== 'claims'}
							{@const pending = saving?.get('id') === item.id ? saving.get('decision') : null}
							<form
								method="POST"
								action="?/review"
								use:enhance={review}
								aria-label={item.title}
								class="flex shrink-0 gap-2"
							>
								<input type="hidden" name="kind" value={section.key} />
								<input type="hidden" name="id" value={item.id} />
								<Button type="submit" name="decision" value="approve" disabled={!!saving}>
									{pending === 'approve' ? 'Saving…' : 'Approve'}
								</Button>
								{#if section.key !== 'source_candidates'}
									<Button
										type="submit"
										name="decision"
										value="reject"
										variant="outline"
										disabled={!!saving}>{pending === 'reject' ? 'Saving…' : 'Reject'}</Button
									>
								{:else}
									<Button
										type="submit"
										name="decision"
										value="needs_info"
										variant="outline"
										disabled={!!saving}
										>{pending === 'needs_info' ? 'Saving…' : 'Needs info'}</Button
									>
								{/if}
							</form>
						{/if}
					</li>
				{/each}
			</ul>
			{#if section.key === 'claims' && data.tab === 'claims' && section.count > data.claimPage * data.limit}
				<a
					class="text-primary underline"
					href={resolve(`/admin?tab=claims&page=${data.claimPage + 1}`)}>Next claims</a
				>
			{/if}
		</section>
	{:else}
		{#if data.privacyCount === 0}<p class="my-8">Nothing waiting for review.</p>{/if}
	{/each}
	{#if data.claimPage > 1}
		<a class="text-primary underline" href={resolve(`/admin?tab=claims&page=${data.claimPage - 1}`)}
			>Previous claims</a
		>
	{/if}
</div>
