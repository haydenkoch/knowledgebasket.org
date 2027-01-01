<script lang="ts">
	import { resolve } from '$app/paths';
	import LogoBadge from '$lib/components/molecules/LogoBadge.svelte';
	import type { ListingCard } from '$lib/server/listing-cards';
	import { formatDisplayValue } from '$lib/utils/display.js';
	import { deadlineDaysLeft } from '$lib/utils/deadline';
	import { jobPay } from '$lib/utils/format';

	let { job }: { job: ListingCard<'jobs'> } = $props();

	function initials(s: string): string {
		if (!s?.trim()) return '?';
		return s
			.split(/\s+/)
			.filter(Boolean)
			.slice(0, 2)
			.map((w) => w[0])
			.join('')
			.toUpperCase();
	}

	function deadlinePill(deadline?: string): { label: string; kind: 'urgent' | 'ok' | 'rolling' } {
		if (!deadline?.trim())
			return job.openUntilFilled
				? { label: 'Open until filled', kind: 'rolling' }
				: { label: 'No deadline listed', kind: 'ok' };
		const lower = deadline.toLowerCase();
		if (lower.includes('rolling') || lower.includes('open until'))
			return { label: 'Open until filled', kind: 'rolling' };
		const parsed = new Date(deadline);
		if (isNaN(parsed.getTime()))
			return { label: formatDisplayValue(deadline, { key: 'applicationDeadline' }), kind: 'ok' };
		const days = deadlineDaysLeft(parsed);
		if (days == null) return { label: 'Closed', kind: 'urgent' };
		const shortDate = formatDisplayValue(deadline, {
			key: 'applicationDeadline',
			dateOptions: { month: 'short', day: 'numeric' }
		});
		const fullDate = formatDisplayValue(deadline, { key: 'applicationDeadline' });
		const label = days <= 7 ? `Closes ${shortDate}` : 'Closes ' + fullDate;
		return { label, kind: days <= 7 ? 'urgent' : 'ok' };
	}

	const pill = $derived(deadlinePill(job.applicationDeadline));
	const sectorLabel = $derived(
		job.sector ? formatDisplayValue(job.sector, { key: 'sector' }) : null
	);
	const jobTypeLabel = $derived(
		job.jobType ? formatDisplayValue(job.jobType, { key: 'jobType' }) : null
	);
	const workArrangementLabel = $derived(
		job.workArrangement ? formatDisplayValue(job.workArrangement, { key: 'workArrangement' }) : null
	);
	const seniorityLabel = $derived(
		job.seniority ? formatDisplayValue(job.seniority, { key: 'seniority' }) : null
	);
	const compensationLabel = $derived(jobPay(job));

	function normalizeForComparison(value: string): string {
		return value
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, ' ')
			.trim();
	}

	function locationAlreadyCoversArrangement(
		location: string | undefined,
		arrangement: string | null
	): boolean {
		if (!location || !arrangement) return false;

		const normalizedLocation = normalizeForComparison(location);
		const normalizedArrangement = normalizeForComparison(arrangement);
		if (!normalizedLocation || !normalizedArrangement) return false;

		if (normalizedLocation.includes(normalizedArrangement)) return true;
		if (normalizedArrangement === 'in office' && normalizedLocation.includes('office')) return true;
		return false;
	}

	const metaDetails = $derived.by(() => {
		const details: Array<{ label: string; value: string }> = [];
		const locationValue = job.location?.trim();
		const regionValue = job.region?.trim();

		if (locationValue) details.push({ label: 'Location', value: locationValue });
		else if (regionValue) details.push({ label: 'Region', value: regionValue });

		if (
			workArrangementLabel &&
			!locationAlreadyCoversArrangement(locationValue, workArrangementLabel)
		) {
			details.push({ label: 'Work setup', value: workArrangementLabel });
		}

		if (jobTypeLabel) details.push({ label: 'Job type', value: jobTypeLabel });
		if (sectorLabel) details.push({ label: 'Sector', value: sectorLabel });
		if (seniorityLabel) details.push({ label: 'Level', value: seniorityLabel });

		return details;
	});

	const fallbackInitials = $derived(initials(job.employerName ?? job.title));
</script>

<a
	href={resolve('/jobs/[slug]', { slug: job.slug ?? job.id })}
	class="kb-listing grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-4 gap-y-3 p-4 sm:p-5 lg:grid-cols-[auto_minmax(0,1fr)_auto]"
>
	<LogoBadge
		src={job.imageUrl ?? null}
		alt=""
		fallbackText={fallbackInitials}
		size="card"
		containerClass="flex-none"
	/>
	<div class="min-w-0">
		<h3 class="kb-listing__title">{job.title}</h3>
		{#if job.employerName}
			<p class="kb-listing__meta mt-1">{job.employerName}</p>
		{/if}
		{#if compensationLabel}
			<p class="mt-2 text-sm leading-snug font-semibold text-[var(--forest)]">
				{compensationLabel}
			</p>
		{/if}
		{#if metaDetails.length > 0}
			<div class="kb-listing__facts mt-1.5">
				{#each metaDetails as detail (`${detail.label}-${detail.value}`)}
					<span><span class="sr-only">{detail.label}: </span>{detail.value}</span>
				{/each}
			</div>
		{/if}
		{#if job.indigenousPriority}
			<p class="mt-1.5 text-sm text-[var(--foreground)]">Indigenous hires prioritized</p>
		{/if}
	</div>
	<p
		class="col-start-2 text-sm lg:col-start-3 lg:text-right {pill.kind === 'urgent'
			? 'font-semibold text-[var(--color-ember-800)]'
			: 'text-[var(--muted-foreground)]'}"
	>
		{pill.label}
	</p>
</a>
