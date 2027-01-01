<script lang="ts">
	import { friendly, sourceStatusLabel, statusLabel } from '$lib/admin/labels.js';

	type Tone = 'good' | 'warn' | 'bad' | 'info' | 'none';
	let {
		status = 'unknown',
		label,
		tone
	}: { status?: string | null; label?: string; tone?: Tone } = $props();

	const tones: Record<string, Tone> = {
		pending: 'warn',
		pending_review: 'warn',
		needs_info: 'info',
		published: 'good',
		approved: 'good',
		auto_approved: 'good',
		active: 'good',
		success: 'good',
		rejected: 'bad',
		failure: 'bad',
		failed: 'bad',
		draft: 'info'
	};
	const colors: Record<Tone, string> = {
		good: 'bg-[var(--color-pinyon-600)]',
		warn: 'bg-[var(--color-flicker-600)]',
		bad: 'bg-[var(--color-ember-600)]',
		info: 'bg-[var(--color-lakebed-500)]',
		none: 'bg-[var(--color-granite-400)]'
	};
	const color = $derived(colors[tone ?? tones[status ?? ''] ?? 'none']);
	// An approved import is a published listing.
	const labels = {
		...sourceStatusLabel,
		...statusLabel,
		approved: 'Published',
		auto_approved: 'Published automatically'
	};
	const text = $derived(label ?? friendly(labels, status ?? 'unknown'));
</script>

<span
	class="inline-flex shrink-0 items-center gap-1.5 text-[0.8125rem] whitespace-nowrap text-[var(--color-granite-950)]"
>
	<span aria-hidden="true" class="size-2 rounded-full {color}"></span>{text}
</span>
