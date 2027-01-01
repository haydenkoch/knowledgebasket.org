<script lang="ts">
	import { browser } from '$app/environment';
	import { env } from '$env/dynamic/public';
	import { page } from '$app/stores';
	import { onMount } from 'svelte';
	import * as Sentry from '@sentry/sveltekit';
	import type { CoilKey } from '$lib/data/kb';
	import { privacyChoicesOpen } from '$lib/privacy/consent';
	import { configuredBoolean } from '$lib/shared/sentry';
	import { legalConfig } from '$lib/legal/config';
	import * as Popover from '$lib/components/ui/popover/index.js';

	type SubmitMeta = {
		label: string;
		href: string;
	};

	const SUBMIT_META: Record<CoilKey, SubmitMeta> = {
		events: {
			label: 'Submit an event',
			href: '/events/submit'
		},
		funding: {
			label: 'Submit funding',
			href: '/funding/submit'
		},
		jobs: {
			label: 'Submit a job',
			href: '/jobs/submit'
		},
		redpages: {
			label: 'Submit a listing',
			href: '/red-pages/submit'
		},
		toolbox: {
			label: 'Submit a resource',
			href: '/toolbox/submit'
		}
	};

	function coilFromPath(pathname: string): CoilKey | null {
		if (pathname.startsWith('/events')) return 'events';
		if (pathname.startsWith('/funding')) return 'funding';
		if (pathname.startsWith('/jobs')) return 'jobs';
		if (pathname.startsWith('/red-pages')) return 'redpages';
		if (pathname.startsWith('/toolbox')) return 'toolbox';
		return null;
	}

	type SentryFeedbackForm = {
		appendToDom?: () => void;
		removeFromDom?: () => void;
		open: () => void;
		close?: () => void;
	};

	let open = $state(false);
	let mounted = $state(false);
	let feedbackForm: SentryFeedbackForm | null = null;
	let feedbackBusy = $state(false);

	const loadFormCode = () => import('$lib/shared/bug-report-form');

	async function getFeedbackIntegration() {
		const client = Sentry.getClient();
		if (!client || !configuredBoolean(env.PUBLIC_SENTRY_ENABLE_FEEDBACK, true)) return null;
		const { createBugReportForm } = await loadFormCode();
		const integration = createBugReportForm();
		client.addIntegration(integration);
		return integration;
	}

	function openMailtoFallback() {
		if (!browser) return;
		const subject = encodeURIComponent('Knowledge Basket bug report');
		const body = encodeURIComponent(
			`What happened:\n\n\nWhat you expected:\n\n\nPage: ${window.location.href}\nBrowser: ${navigator.userAgent}\n`
		);
		window.location.href = `mailto:${legalConfig.supportEmail}?subject=${subject}&body=${body}`;
	}

	const coil = $derived(coilFromPath($page.url.pathname));
	const submit = $derived(coil ? SUBMIT_META[coil] : null);

	async function reportBug() {
		open = false;
		if (!browser || feedbackBusy) return;
		feedbackBusy = true;
		try {
			if (!feedbackForm) {
				const integration = await getFeedbackIntegration();
				if (!integration) {
					console.warn(
						'[KbActionDock] Sentry Feedback integration unavailable — falling back to mailto. ' +
							'This usually means PUBLIC_SENTRY_DSN is not configured for this environment.'
					);
					openMailtoFallback();
					return;
				}
				feedbackForm = await integration.createForm();
				feedbackForm.appendToDom?.();
			}
			feedbackForm.open();
		} catch (error) {
			console.error('[KbActionDock] Failed to open Sentry feedback form:', error);
			openMailtoFallback();
		} finally {
			feedbackBusy = false;
		}
	}

	function openPrivacy() {
		open = false;
		privacyChoicesOpen.set(true);
	}

	onMount(() => {
		mounted = true;
		return () => {
			feedbackForm?.removeFromDom?.();
			feedbackForm = null;
		};
	});
</script>

{#if mounted}
	<div class="kb-dock">
		<Popover.Root
			bind:open
			onOpenChange={(opened) => {
				// Ready by the time someone picks "Report a bug".
				if (opened) loadFormCode().catch(() => {});
			}}
		>
			<Popover.Trigger
				class="kb-dock__trigger"
				aria-label={open ? 'Close help menu' : 'Open help menu'}
			>
				Help
			</Popover.Trigger>

			<Popover.Content side="top" align="end" sideOffset={8} class="w-52 gap-0 p-1">
				{#if submit}
					<a href={submit.href} onclick={() => (open = false)} class="kb-dock__item">
						{submit.label}
					</a>
				{/if}
				<button type="button" onclick={openPrivacy} class="kb-dock__item">Privacy choices</button>
				<button type="button" onclick={reportBug} class="kb-dock__item">Report a bug</button>
			</Popover.Content>
		</Popover.Root>
	</div>
{/if}

<style>
	.kb-dock {
		position: fixed;
		right: 1.25rem;
		bottom: calc(1.25rem + env(safe-area-inset-bottom, 0px) + var(--kb-consent-banner-offset, 0px));
		z-index: 40;
		display: none;
	}

	@media (min-width: 768px) {
		.kb-dock {
			display: block;
		}
	}

	:global(.kb-dock__trigger) {
		display: inline-flex;
		align-items: center;
		min-height: 2.25rem;
		padding: 0 0.875rem;
		border: 1px solid var(--input);
		border-radius: var(--radius);
		background: var(--card);
		box-shadow: 0 2px 8px rgb(23 38 71 / 14%);
		color: var(--navy);
		font-size: 0.875rem;
		font-weight: 600;
		cursor: pointer;
		transition: background-color 150ms ease;
	}

	:global(.kb-dock__trigger:hover),
	:global(.kb-dock__trigger[data-state='open']) {
		background: var(--sand);
	}

	:global(.kb-dock__trigger:focus-visible) {
		outline: 3px solid var(--navy);
		outline-offset: 2px;
	}

	.kb-dock__item {
		display: flex;
		align-items: center;
		width: 100%;
		min-height: 2.25rem;
		padding: 0 0.75rem;
		border-radius: calc(var(--radius) - 2px);
		color: var(--foreground);
		font-size: 0.875rem;
		text-align: left;
		text-decoration: none;
		cursor: pointer;
	}

	.kb-dock__item:hover,
	.kb-dock__item:focus-visible {
		background: var(--sand);
		text-decoration: none;
	}

	.kb-dock__item:focus-visible {
		outline: 2px solid var(--ring);
		outline-offset: -2px;
	}
</style>
