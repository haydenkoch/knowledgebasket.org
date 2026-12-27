import { beforeEach, describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({
	init: vi.fn(),
	setTag: vi.fn(),
	addIntegration: vi.fn(),
	addEventProcessor: vi.fn(),
	feedbackIntegration: vi.fn(() => ({ name: 'Feedback' })),
	replayIntegration: vi.fn(() => ({ name: 'Replay', stop: vi.fn() })),
	handleErrorWithSentry: vi.fn(() => () => undefined)
}));
const syncAnalyticsConsent = vi.hoisted(() => vi.fn());
const EVENT = 'kb:consent-updated';
const consent = (analytics: boolean) => ({
	categories: { analytics },
	globalPrivacyControl: false
});

let storedConsent = false;

async function startSite(stored: boolean, publicEnv: Record<string, string> = {}) {
	vi.resetModules();
	storedConsent = stored;
	vi.stubGlobal('window', new EventTarget());
	vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
	vi.doMock('@sentry/sveltekit', () => sentry);
	vi.doMock('$app/environment', () => ({ dev: false, browser: true }));
	vi.doMock('$env/dynamic/public', () => ({
		env: { PUBLIC_SENTRY_DSN: 'https://key@sentry.invalid/1', ...publicEnv }
	}));
	vi.doMock('$lib/insights/provider.client', () => ({ syncAnalyticsConsent }));
	vi.doMock('$lib/privacy/consent', () => ({
		CONSENT_UPDATED_EVENT: EVENT,
		CONSENT_STORAGE_KEY: 'kb:consent',
		getConsent: () => consent(storedConsent)
	}));
	const hooks = await import('../src/hooks.client');
	await hooks.init();
}

const choose = (analytics: boolean) =>
	window.dispatchEvent(new CustomEvent(EVENT, { detail: consent(analytics) }));
const lastAnalyticsChoice = () => syncAnalyticsConsent.mock.calls.at(-1)?.[0];

describe('Sentry session replay and cookie consent', () => {
	beforeEach(() => vi.clearAllMocks());

	// Replay's `beforeAddRecordingEvent` runs only on custom events, so page snapshots and the
	// page address in each meta record (a reset `?token=`, an invite path, an `/orgs` page)
	// would reach Sentry unfiltered. Replay stays off whatever the settings or consent say.
	it('never records a replay, even after "Accept all" or with replay switched on', async () => {
		await startSite(true, {
			PUBLIC_SENTRY_ENABLE_REPLAY: 'true',
			PUBLIC_SENTRY_REPLAY_SESSION_SAMPLE_RATE: '1',
			PUBLIC_SENTRY_REPLAY_ON_ERROR_SAMPLE_RATE: '1'
		});
		choose(true);

		const options = sentry.init.mock.calls[0][0];
		expect(options.replaysSessionSampleRate).toBe(0);
		expect(options.replaysOnErrorSampleRate).toBe(0);
		expect(options.integrations).toBeUndefined();
		expect(sentry.replayIntegration).not.toHaveBeenCalled();
		expect(sentry.addIntegration).not.toHaveBeenCalled();
	});

	// Review 4, G: a feedback screenshot is a picture of the page, invite links included.
	it('keeps the bug-report form to text, with no screenshot, and loads it only when asked', async () => {
		await startSite(true);
		expect(sentry.feedbackIntegration).not.toHaveBeenCalled();
		const { createBugReportForm } = await import('../src/lib/shared/bug-report-form');
		createBugReportForm();
		expect(sentry.feedbackIntegration).toHaveBeenCalledTimes(1);
		expect(sentry.feedbackIntegration).toHaveBeenCalledWith(
			expect.objectContaining({ enableScreenshot: false, autoInject: false })
		);
	});

	it("tags reports with the visitor's analytics choice", async () => {
		await startSite(false);
		expect(sentry.setTag).toHaveBeenCalledWith('consent.analytics', 'denied');
		choose(true);
		expect(sentry.setTag).toHaveBeenLastCalledWith('privacy.global_privacy_control', 'false');
		expect(sentry.setTag).toHaveBeenCalledWith('consent.analytics', 'granted');
	});

	// Review 2, P2-9: the custom event fires only in the tab where the choice was made, so a
	// tab kept its analytics on after consent was withdrawn in another.
	it('applies a choice made in another tab', async () => {
		await startSite(true);
		storedConsent = false;
		window.dispatchEvent(Object.assign(new Event('storage'), { key: 'kb:other' }));
		expect(lastAnalyticsChoice()).toBe(true);
		window.dispatchEvent(Object.assign(new Event('storage'), { key: 'kb:consent' }));
		expect(lastAnalyticsChoice()).toBe(false);
	});

	it('re-reads consent when a tab comes back to the foreground', async () => {
		await startSite(true);
		storedConsent = false;
		document.dispatchEvent(new Event('visibilitychange'));
		expect(lastAnalyticsChoice()).toBe(false);
		storedConsent = true;
		window.dispatchEvent(new Event('pageshow'));
		expect(lastAnalyticsChoice()).toBe(true);
	});
});
