import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({
	init: vi.fn(),
	setTag: vi.fn(),
	addIntegration: vi.fn(),
	addEventProcessor: vi.fn(),
	feedbackIntegration: vi.fn(() => ({ name: 'Feedback' })),
	replayIntegration: vi.fn(() => ({ name: 'Replay', stop: vi.fn() })),
	handleErrorWithSentry: vi.fn(() => () => undefined)
}));
const posthogMock = vi.hoisted(() => ({
	init: vi.fn(),
	opt_in_capturing: vi.fn(),
	opt_out_capturing: vi.fn(),
	capture: vi.fn(),
	identify: vi.fn(),
	setPersonProperties: vi.fn(),
	reset: vi.fn(),
	startSessionRecording: vi.fn(),
	stopSessionRecording: vi.fn()
}));

const SITE = 'https://kb.example';
const RESET = `${SITE}/auth/reset-password?token=live-reset-token-123`;
const INVITE = `${SITE}/org-invites/live-invite-token-456`;

function goTo(href: string) {
	const target = new EventTarget() as EventTarget & { location: URL };
	target.location = new URL(href);
	vi.stubGlobal('window', target);
	vi.stubGlobal('location', target.location);
	vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
}

async function startSentry(analytics: boolean) {
	vi.resetModules();
	vi.doMock('@sentry/sveltekit', () => sentry);
	vi.doMock('$app/environment', () => ({ dev: false, browser: true }));
	vi.doMock('$env/dynamic/public', () => ({
		env: { PUBLIC_SENTRY_DSN: 'https://key@sentry.invalid/1' }
	}));
	vi.doMock('$lib/insights/provider.client', () => ({ syncAnalyticsConsent: vi.fn() }));
	vi.doMock('$lib/privacy/consent', () => ({
		CONSENT_UPDATED_EVENT: 'kb:consent-updated',
		getConsent: () => ({ categories: { analytics }, globalPrivacyControl: false })
	}));
	const hooks = await import('../src/hooks.client');
	await hooks.init();
	return sentry.init.mock.calls[0][0];
}

async function startPostHog() {
	vi.resetModules();
	vi.doUnmock('$lib/insights/provider.client');
	vi.doMock('$app/environment', () => ({ browser: true, dev: false }));
	vi.doMock('$env/dynamic/public', () => ({ env: { PUBLIC_POSTHOG_KEY: 'phc_test_key' } }));
	vi.doMock('posthog-js/lib/src/entrypoints/module.slim.es.js', () => ({ default: posthogMock }));
	const module = await import('../src/lib/insights/provider.client');
	module.syncAnalyticsConsent(true);
	await vi.dynamicImportSettled();
	await new Promise((resolve) => setTimeout(resolve, 0));
	return { module, config: posthogMock.init.mock.calls[0][1] };
}

describe('browser telemetry never carries live tokens', () => {
	beforeEach(() => vi.clearAllMocks());
	afterEach(() => vi.unstubAllGlobals());

	it('Sentry sends nothing from a password-reset or invite page', async () => {
		goTo(RESET);
		const options = await startSentry(false);
		const error = { request: { url: RESET }, exception: { values: [{ value: 'boom' }] } };

		expect(options.beforeSend(error)).toBeNull();
		expect(options.beforeSendTransaction({ transaction: '/auth/reset-password' })).toBeNull();
		expect(options.beforeBreadcrumb({ category: 'navigation', data: { to: RESET } })).toBeNull();
		const processor = sentry.addEventProcessor.mock.calls[0][0];
		expect(processor({ type: 'feedback' })).toBeNull();

		goTo(INVITE);
		expect(options.beforeSend(error)).toBeNull();
	});

	it('Sentry strips query strings, referrers and path tokens elsewhere', async () => {
		goTo(`${SITE}/events?q=powwow`);
		const options = await startSentry(false);
		const sent = options.beforeSend({
			request: {
				url: `${SITE}/events?q=powwow#top`,
				query_string: 'q=powwow',
				headers: { Referer: RESET }
			},
			breadcrumbs: [{ category: 'navigation', data: { from: INVITE, to: `${SITE}/events` } }],
			exception: { values: [{ value: `Failed to load ${INVITE}?x=1 and ${RESET}` }] }
		});
		const text = JSON.stringify(sent);

		expect(text).not.toContain('live-reset-token-123');
		expect(text).not.toContain('live-invite-token-456');
		expect(text).not.toContain('powwow');
		expect(sent.request.url).toBe(`${SITE}/events`);
		expect(sent.request.headers.Referer).toBe(`${SITE}/auth/reset-password`);
		const crumb = options.beforeBreadcrumb({
			category: 'fetch',
			data: { url: `${SITE}/api/auth/reset-password/abc?callbackURL=/x` }
		});
		expect(crumb.data.url).toBe(`${SITE}/api/auth/reset-password/[token]`);
	});

	it('Sentry strips the same from a page-speed span sent on its own', async () => {
		goTo(RESET);
		const options = await startSentry(false);
		const span = options.beforeSendSpan({
			description: `${RESET}&next=1`,
			data: { url: RESET, 'http.url': `${SITE}/events?q=powwow`, 'lcp.url': `${INVITE}?sig=1` },
			start_timestamp: 1
		});

		expect(span).toEqual({
			description: `${SITE}/auth/reset-password?token=[redacted]&next=1`,
			data: {
				url: `${SITE}/auth/reset-password`,
				'http.url': `${SITE}/events`,
				'lcp.url': `${SITE}/org-invites/[token]`
			},
			start_timestamp: 1
		});
	});

	it('PostHog drops events on token pages and scrubs addresses', async () => {
		goTo(`${SITE}/jobs`);
		const { config } = await startPostHog();
		const event = (name: string) => ({
			event: name,
			properties: { $current_url: `${SITE}/jobs?type=x`, $referrer: INVITE, $pathname: '/jobs' }
		});

		const kept = config.before_send(event('content_viewed'));
		expect(kept.properties.$current_url).toBe(`${SITE}/jobs`);
		expect(kept.properties.$referrer).toBe(`${SITE}/org-invites/[token]`);

		goTo(INVITE);
		expect(config.before_send(event('content_viewed'))).toBeNull();
		goTo(`${SITE}/admin`);
		expect(config.before_send(event('$snapshot'))).toBeNull();
		expect(config.before_send(event('content_viewed'))).not.toBeNull();
	});

	// Recording snapshots carry the page address and page content, which `before_send` cannot
	// filter, so a public first page must not start a recording that later spans a token page.
	it('PostHog never loads or starts session recording, even from a public page', async () => {
		goTo(`${SITE}/events`);
		const { config } = await startPostHog();
		expect(config.disable_session_recording).toBe(true);
		expect(config.__extensionClasses).toBeUndefined();
		expect(config.session_recording).toBeUndefined();
		expect(posthogMock.startSessionRecording).not.toHaveBeenCalled();
	});
});

// Review 3, P2-4: the browser matched the raw path while the server routes the decoded one, so
// `/org-%69nvites/<token>` reached the invite page with telemetry on; `/orgs` team pages, which
// list member, invitee and claimant emails, were recorded.
describe('telemetry and encoded or workspace paths', () => {
	it('treats a percent-encoded token page as the token page', async () => {
		const scrub = await import('../src/lib/privacy/telemetry-scrub');
		const encoded = `${SITE}/org-%69nvites/live-invite-token-456`;
		expect(scrub.isTokenPage(encoded)).toBe(true);
		expect(scrub.isTokenPage(`${SITE}/auth/reset-p%61ssword`)).toBe(true);
		expect(scrub.scrubTelemetryUrl(encoded)).not.toContain('live-invite-token-456');
		expect(
			scrub.scrubTelemetryText(`failed at ${SITE}/x?%74oken=live-reset-token-123`)
		).not.toContain('live-reset-token-123');
	});

	// Review 4, C (the Worker's copy of the same gap): the sign-in page wraps the invite address,
	// already encoded, in `?redirect=`, and free text such as an error message keeps the query.
	it('removes an invite token wrapped, encoded twice, in a sign-in redirect', async () => {
		const scrub = await import('../src/lib/privacy/telemetry-scrub');
		const login = `/auth/login?redirect=${encodeURIComponent('/org-%69nvites/live-invite-token-789')}`;
		for (const text of [
			login,
			`${SITE}${login}`,
			encodeURIComponent(`${SITE}${login}`),
			`Failed to load ${SITE}${login}&next=1`
		]) {
			expect(scrub.scrubTelemetryText(text)).not.toContain('live-invite-token-789');
		}
		const event = scrub.scrubTelemetryValue({ message: `x ${login}`, extra: { href: login } });
		expect(JSON.stringify(event)).not.toContain('live-invite-token-789');
	});

	it('never records organization workspaces', async () => {
		const { isPrivatePage, filterAnalyticsEvent } =
			await import('../src/lib/privacy/telemetry-scrub');
		expect(isPrivatePage(`${SITE}/orgs/acme/team`)).toBe(true);
		expect(filterAnalyticsEvent({ event: '$snapshot' }, `${SITE}/orgs/acme/team`)).toBeNull();
		expect(isPrivatePage(`${SITE}/o/acme`)).toBe(false);
	});
});
