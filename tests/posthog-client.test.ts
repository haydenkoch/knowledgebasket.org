import { beforeEach, describe, expect, it, vi } from 'vitest';

const posthogMock = vi.hoisted(() => ({
	init: vi.fn(),
	opt_in_capturing: vi.fn(),
	opt_out_capturing: vi.fn(),
	capture: vi.fn(),
	identify: vi.fn(),
	setPersonProperties: vi.fn(),
	reset: vi.fn()
}));
/** How many times the PostHog library was downloaded. */
const downloads = vi.hoisted(() => ({ count: 0 }));
const settle = async () => {
	await vi.dynamicImportSettled();
	await new Promise((resolve) => setTimeout(resolve, 0));
};

async function loadModule(options?: {
	browser?: boolean;
	dev?: boolean;
	publicPosthogKey?: string;
	publicPosthogHost?: string;
}) {
	vi.resetModules();

	vi.doMock('$app/environment', () => ({
		browser: options?.browser ?? true,
		dev: options?.dev ?? false
	}));

	vi.doMock('$env/dynamic/public', () => ({
		env: {
			PUBLIC_POSTHOG_KEY: options?.publicPosthogKey ?? 'phc_test_key',
			PUBLIC_POSTHOG_HOST: options?.publicPosthogHost ?? 'https://us.i.posthog.com'
		}
	}));

	vi.doMock('posthog-js/lib/src/entrypoints/module.slim.es.js', () => {
		downloads.count += 1;
		return { default: posthogMock };
	});
	vi.doMock('posthog-js/lib/src/entrypoints/extension-bundles.es.js', () => {
		throw new Error('session recording must never be downloaded');
	});

	return import('../src/lib/insights/provider.client');
}

describe('posthog client integration', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		downloads.count = 0;
	});

	it('downloads and runs nothing from PostHog before consent', async () => {
		const module = await loadModule({ dev: false });

		// Everything the site calls on a first visit, and on "Essential only".
		module.syncAnalyticsConsent(false);
		module.identifyAnalyticsUser('user-1', { role: 'member' });
		module.updateAnalyticsPersonProperties({ email_newsletter: true });
		module.captureAnalyticsEvent('content_viewed', { coil: 'events' });
		module.syncAnalyticsConsent(false);
		module.resetAnalyticsUser();
		await settle();

		expect(downloads.count).toBe(0);
		for (const call of Object.values(posthogMock)) expect(call).not.toHaveBeenCalled();

		module.identifyAnalyticsUser('user-1', { role: 'member' });
		module.syncAnalyticsConsent(true);
		module.captureAnalyticsEvent('content_viewed', { coil: 'events' });
		await settle();

		expect(downloads.count).toBe(1);
		expect(posthogMock.init).toHaveBeenCalledTimes(1);
		expect(posthogMock.opt_in_capturing).toHaveBeenCalledTimes(1);
		expect(posthogMock.identify).toHaveBeenCalledWith('user-1', { role: 'member' });
		expect(posthogMock.capture).toHaveBeenCalledWith('content_viewed', { coil: 'events' });
	});

	it('stays off when consent is withdrawn while PostHog is still downloading', async () => {
		const module = await loadModule({ dev: false });

		module.syncAnalyticsConsent(true);
		module.captureAnalyticsEvent('content_viewed');
		module.syncAnalyticsConsent(false);
		await settle();

		expect(posthogMock.opt_in_capturing).not.toHaveBeenCalled();
		expect(posthogMock.capture).not.toHaveBeenCalled();
	});

	it('initializes PostHog in production with the current defaults bundle', async () => {
		const module = await loadModule({ dev: false });

		module.syncAnalyticsConsent(true);
		await settle();

		expect(posthogMock.init).toHaveBeenCalledWith(
			'phc_test_key',
			expect.objectContaining({
				api_host: 'https://us.i.posthog.com',
				defaults: '2026-01-30',
				autocapture: false,
				capture_pageview: false,
				capture_pageleave: false,
				opt_out_capturing_by_default: true,
				disable_session_recording: true
			})
		);
	});

	it('does not initialize PostHog while the dev server is running', async () => {
		const module = await loadModule({ dev: true });

		module.syncAnalyticsConsent(true);
		await settle();

		expect(posthogMock.init).not.toHaveBeenCalled();
		expect(downloads.count).toBe(0);
	});

	it('updates person properties only after consent is granted', async () => {
		const module = await loadModule({ dev: false });

		module.updateAnalyticsPersonProperties({
			email_newsletter: true
		});
		await settle();
		expect(posthogMock.setPersonProperties).not.toHaveBeenCalled();

		module.syncAnalyticsConsent(true);
		module.updateAnalyticsPersonProperties({
			email_newsletter: true,
			email_followed_orgs: true
		});
		await settle();

		expect(posthogMock.setPersonProperties).toHaveBeenCalledWith({
			email_newsletter: true,
			email_followed_orgs: true
		});
	});

	it('keeps counting for a signed-out visitor who allowed analytics, and only for them', async () => {
		const module = await loadModule({ dev: false });
		module.syncAnalyticsConsent(true);
		await settle();
		posthogMock.opt_in_capturing.mockClear();

		module.resetAnalyticsUser();
		expect(posthogMock.opt_in_capturing).toHaveBeenCalledExactlyOnceWith({
			captureEventName: false
		});
		expect(posthogMock.opt_in_capturing).toHaveBeenCalledAfter(posthogMock.reset);

		module.syncAnalyticsConsent(false);
		posthogMock.opt_in_capturing.mockClear();
		module.resetAnalyticsUser();
		expect(posthogMock.opt_in_capturing).not.toHaveBeenCalled();
	});
});
