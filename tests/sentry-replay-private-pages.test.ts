import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hasPrivatePathCode } from '../src/lib/shared/sentry';

type ReplayOptions = { beforeAddRecordingEvent: (entry: unknown) => unknown };

const stop = vi.fn(async () => {});
const replayIntegration = vi.fn((options: ReplayOptions) => ({ name: 'Replay', options }));
const init = vi.fn();

vi.mock('$app/environment', () => ({ dev: false, browser: false }));
vi.mock('$env/dynamic/public', () => ({
	env: {
		PUBLIC_SENTRY_DSN: 'https://public@sentry.example.test/1',
		PUBLIC_SENTRY_ENABLE_FEEDBACK: 'false'
	}
}));
vi.mock('$lib/insights/provider.client', () => ({ syncAnalyticsConsent: () => {} }));
vi.mock('@sentry/sveltekit', () => ({
	init,
	replayIntegration,
	getReplay: () => ({ stop }),
	addEventProcessor: () => {},
	setTag: () => {},
	handleErrorWithSentry: () => () => {}
}));

// A made-up value in the shape of an issued code.
const inviteCode = '0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9';

/** Loads the browser set-up as if the visitor had just opened `href`. */
async function openPage(href: string) {
	vi.resetModules();
	vi.stubGlobal('window', { addEventListener: () => {}, location: { href } });
	const hooks = await import('../src/hooks.client');
	await hooks.init();
	const integrations = init.mock.lastCall?.[0].integrations as { name: string }[];
	return integrations.map((integration) => integration.name);
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('session recordings and private link codes', () => {
	it('recognises an address that holds a code', () => {
		expect(hasPrivatePathCode(`https://example.com/org-invites/${inviteCode}`)).toBe(true);
		expect(
			hasPrivatePathCode(
				`https://example.com/auth/login?redirect=%2Forg-invites%2F${inviteCode}%3Fnext%3D1`
			)
		).toBe(true);
		expect(hasPrivatePathCode('https://example.com/orgs/acme/team')).toBe(false);
	});

	it('records an ordinary page', async () => {
		expect(await openPage('https://example.com/events')).toEqual(['Replay']);
	});

	it('does not record when the visitor opens an invite link', async () => {
		expect(await openPage(`https://example.com/org-invites/${inviteCode}`)).toEqual([]);
	});

	it('does not record a sign-in page that carries the invite link', async () => {
		expect(
			await openPage(`https://example.com/auth/login?redirect=%2Forg-invites%2F${inviteCode}`)
		).toEqual([]);
	});

	it('ends a recording when the visitor moves to an invite link', async () => {
		await openPage('https://example.com/account/notifications');
		const { beforeAddRecordingEvent } = replayIntegration.mock.lastCall![0];

		const click = { type: 5, data: { tag: 'breadcrumb', payload: { category: 'ui.click' } } };
		expect(beforeAddRecordingEvent(click)).toBe(click);
		expect(stop).not.toHaveBeenCalled();

		const move = {
			type: 5,
			data: {
				tag: 'performanceSpan',
				payload: { op: 'navigation.push', description: `/org-invites/${inviteCode}` }
			}
		};
		expect(JSON.stringify(beforeAddRecordingEvent(move))).not.toContain(inviteCode);
		expect(stop).toHaveBeenCalledOnce();
	});
});
