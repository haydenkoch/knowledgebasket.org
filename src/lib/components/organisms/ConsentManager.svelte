<script lang="ts">
	import { onMount, tick } from 'svelte';
	import * as Dialog from '$lib/components/ui/dialog/index.js';
	import Checkbox from '$lib/components/ui/checkbox/checkbox.svelte';
	import { buttonVariants } from '$lib/components/ui/button/index.js';
	import {
		CONSENT_UPDATED_EVENT,
		CONSENT_CATEGORIES,
		closePrivacyChoices,
		getConsent,
		privacyChoicesOpen,
		readStoredConsent,
		saveConsent,
		type ConsentCategory
	} from '$lib/privacy/consent';
	import { cn } from '$lib/utils.js';

	const editableCategories = CONSENT_CATEGORIES.filter((category) => category !== 'essential');

	const categoryLabels: Record<Exclude<ConsentCategory, 'essential'>, string> = {
		preferences: 'Preferences cookies',
		analytics: 'Analytics cookies',
		marketing: 'Marketing cookies'
	};

	const categoryDescriptions: Record<Exclude<ConsentCategory, 'essential'>, string> = {
		preferences: 'Remember UI choices like the collapsible submit banner and sidebar state.',
		analytics: 'Privacy-respecting usage analytics to help improve the product.',
		marketing: 'Marketing, retargeting, and ad-related technologies.'
	};

	let open = $state(false);
	const choiceButton = buttonVariants({ variant: 'outline', class: 'px-2' });
	let mounted = $state(false);
	let consent = $state(getConsent());
	let consentResolved = $state(false);
	let preferences = $state(false);
	let analytics = $state(false);
	let marketing = $state(false);

	const showBanner = $derived(mounted && !consentResolved);

	function syncFromStoredConsent() {
		const stored = readStoredConsent();
		consentResolved = stored != null;
		const record = stored ?? getConsent();
		consent = record;
		preferences = record.categories.preferences;
		analytics = record.categories.analytics;
		marketing = record.categories.marketing;
	}

	function persistSelection(source: 'banner' | 'preferences') {
		// Read before saving: saving announces the choice, which already hides the banner.
		const bannerWasShowing = showBanner;
		const fromDialog = open;
		consent = saveConsent(
			{
				preferences,
				analytics,
				marketing
			},
			source
		);
		consentResolved = true;
		closePrivacyChoices();
		// The banner disappears with the choice. Keep keyboard focus on the page instead of losing it.
		if (!bannerWasShowing) return;
		if (fromDialog) focusPageOnDialogClose = true;
		else void tick().then(focusPage);
	}

	// Set when the dialog was opened from the banner, whose "Customize" button no longer exists.
	let focusPageOnDialogClose = false;

	function focusPage() {
		if (document.activeElement === document.body)
			document.getElementById('main')?.focus({ preventScroll: true });
	}

	function acceptAll() {
		preferences = true;
		analytics = true;
		marketing = true;
		persistSelection('banner');
	}

	function rejectNonEssential() {
		preferences = false;
		analytics = false;
		marketing = false;
		persistSelection('banner');
	}

	function syncBannerOffset(node: HTMLElement) {
		const style = document.documentElement.style;
		const update = () => style.setProperty('--kb-consent-banner-offset', `${node.offsetHeight}px`);
		update();
		const observer = new ResizeObserver(update);
		observer.observe(node);
		return () => {
			observer.disconnect();
			style.removeProperty('--kb-consent-banner-offset');
		};
	}

	onMount(() => {
		mounted = true;
		syncFromStoredConsent();

		const handleConsentUpdated = () => {
			syncFromStoredConsent();
		};

		window.addEventListener(CONSENT_UPDATED_EVENT, handleConsentUpdated);

		const unsubscribe = privacyChoicesOpen.subscribe((value) => {
			if (value) {
				syncFromStoredConsent();
			}
			if (open !== value) {
				open = value;
			}
		});

		return () => {
			window.removeEventListener(CONSENT_UPDATED_EVENT, handleConsentUpdated);
			unsubscribe();
		};
	});
</script>

{#if showBanner}
	<aside
		{@attach syncBannerOffset}
		aria-label="Cookie and privacy notice"
		class="fixed inset-x-0 bottom-0 z-50 max-h-[50dvh] overflow-y-auto border-t bg-background"
	>
		<div class="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2.5 px-4 py-3">
			<p class="flex-[1_1_18rem] text-sm">
				We use essential cookies. Preferences, analytics and marketing stay off unless you allow
				them.
			</p>
			<div class="flex flex-wrap gap-2">
				<button type="button" class={choiceButton} onclick={() => privacyChoicesOpen.set(true)}>
					Customize
				</button>
				<button type="button" class={choiceButton} onclick={rejectNonEssential}
					>Essential only</button
				>
				<button type="button" class={choiceButton} onclick={acceptAll}>Accept all</button>
			</div>
		</div>
	</aside>
{/if}

<Dialog.Root
	bind:open={
		() => open,
		(value) => {
			if (open === value) return;
			open = value;
			if (!value) closePrivacyChoices();
		}
	}
>
	<Dialog.Content
		class="max-w-xl"
		onCloseAutoFocus={(event) => {
			if (!focusPageOnDialogClose) return;
			focusPageOnDialogClose = false;
			event.preventDefault();
			document.getElementById('main')?.focus({ preventScroll: true });
		}}
	>
		<Dialog.Header>
			<Dialog.Title>Privacy choices</Dialog.Title>
			<Dialog.Description>
				Adjust how non-essential technologies work on this device. Essential cookies remain on so
				sign-in, abuse protection, and core app security continue to work.
			</Dialog.Description>
		</Dialog.Header>

		<div class="divide-y divide-border border-y border-border">
			<div class="py-4">
				<div class="flex items-start justify-between gap-4">
					<div>
						<p class="font-semibold">Essential cookies</p>
						<p class="mt-1 text-sm text-muted-foreground">
							Authentication, session security, CSRF protection, and other core site operations.
						</p>
					</div>
					<span class="shrink-0 text-sm text-muted-foreground">Always on</span>
				</div>
			</div>

			{#each editableCategories as category (category)}
				<div class="py-4">
					<div class="flex items-start gap-3">
						<Checkbox
							class="mt-1"
							id={`consent-${category}`}
							checked={category === 'preferences'
								? preferences
								: category === 'analytics'
									? analytics
									: marketing}
							onCheckedChange={(checked) => {
								if (category === 'preferences') preferences = checked === true;
								else if (category === 'analytics') analytics = checked === true;
								else marketing = checked === true;
							}}
						/>
						<div class="space-y-1">
							<label class="cursor-pointer font-semibold" for={`consent-${category}`}>
								{categoryLabels[category]}
							</label>
							<p class="text-sm text-muted-foreground">
								{categoryDescriptions[category]}
							</p>
						</div>
					</div>
				</div>
			{/each}

			{#if consent.globalPrivacyControl}
				<p
					class="my-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
				>
					Global Privacy Control was detected in this browser. Marketing choices remain off unless
					you explicitly change them.
				</p>
			{/if}
		</div>

		<Dialog.Footer class="mt-6">
			<button
				type="button"
				class={cn(buttonVariants({ variant: 'outline' }), 'w-full sm:w-auto')}
				onclick={closePrivacyChoices}
			>
				Cancel
			</button>
			<button
				type="button"
				class={cn(buttonVariants({ variant: 'outline' }), 'w-full sm:w-auto')}
				onclick={rejectNonEssential}
			>
				Reject non-essential
			</button>
			<button
				type="button"
				class={cn(buttonVariants({ variant: 'default' }), 'w-full sm:w-auto')}
				onclick={() => persistSelection('preferences')}
			>
				Save choices
			</button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
