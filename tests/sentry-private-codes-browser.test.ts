import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { scrubPrivatePathCodes } from '../src/lib/shared/sentry';

type Envelope = [Record<string, unknown>, [Record<string, unknown>, unknown][]];
const sent: Envelope[] = [];

vi.mock('$app/environment', () => ({ dev: false, browser: false }));
// The bug-report form and Replay only load in a browser, so they are off here;
// the browser set-up file itself is the real one.
vi.mock('$env/dynamic/public', () => ({
	env: {
		PUBLIC_SENTRY_DSN: 'https://public@sentry.example.test/1',
		PUBLIC_SENTRY_ENABLE_FEEDBACK: 'false',
		PUBLIC_SENTRY_ENABLE_REPLAY: 'false'
	}
}));
vi.mock('$lib/insights/provider.client', () => ({ syncAnalyticsConsent: () => {} }));
// The real SDK builds every payload; only the network send is replaced.
vi.mock('@sentry/sveltekit', async (importOriginal) => {
	const sdk = await importOriginal<typeof import('@sentry/sveltekit')>();
	return {
		...sdk,
		init: (options: Parameters<typeof sdk.init>[0]) =>
			sdk.init({
				...options,
				transport: () => ({
					send: async (envelope: unknown) => {
						sent.push(envelope as Envelope);
						return {};
					},
					flush: async () => true
				})
			})
	};
});

// A made-up value in the shape of an issued code.
const inviteCode = '0a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9';
const inviteUrl = `https://example.com/org-invites/${inviteCode}`;

let Sentry: typeof import('@sentry/sveltekit');

beforeAll(async () => {
	vi.stubGlobal('window', { addEventListener: () => {} });
	Sentry = await import('@sentry/sveltekit');
	const hooks = await import('../src/hooks.client');
	await hooks.init();
});

afterAll(async () => {
	await Sentry.close();
	vi.unstubAllGlobals();
});

async function sentBy(kind: string, run: () => void) {
	sent.length = 0;
	run();
	await Sentry.flush(2000);
	const payloads = sent.flatMap(([, items]) =>
		items.filter(([header]) => header.type === kind).map(([, payload]) => payload)
	);
	expect(payloads).toHaveLength(1);
	return { everything: JSON.stringify(sent), payload: payloads[0] as Record<string, never> };
}

describe('what the browser set-up sends to Sentry', () => {
	it('leaves the invite code out of a bug report', async () => {
		const { everything, payload } = await sentBy('feedback', () => {
			Sentry.addBreadcrumb({ category: 'navigation', data: { to: inviteUrl } });
			Sentry.captureFeedback({ message: 'The button did nothing', url: inviteUrl });
		});

		expect(everything).not.toContain(inviteCode);
		expect(payload.contexts).toMatchObject({
			feedback: {
				message: 'The button did nothing',
				url: 'https://example.com/org-invites/[token]'
			}
		});
	});

	it('leaves the invite code out of a replay summary', async () => {
		// Replay hands its summary to the same event processors; without a
		// browser, sending one through the client is the nearest stand-in.
		const { everything, payload } = await sentBy('event', () => {
			Sentry.captureEvent({ type: 'replay_event', urls: [inviteUrl] } as never);
		});

		expect(everything).not.toContain(inviteCode);
		expect(payload.urls).toEqual(['https://example.com/org-invites/[token]']);
	});

	it('leaves the invite code out of a crash report', async () => {
		const { everything } = await sentBy('event', () => {
			Sentry.captureException(new Error(`could not load ${inviteUrl}`));
		});

		expect(everything).not.toContain(inviteCode);
		expect(everything).toContain('/org-invites/[token]');
	});

	it('leaves the invite code out of the entries a recording keeps', () => {
		const navigation = {
			type: 5,
			timestamp: 1,
			data: {
				tag: 'breadcrumb',
				payload: { category: 'navigation', data: { from: '/auth/login', to: inviteUrl } }
			}
		};
		const request = {
			type: 5,
			timestamp: 2,
			data: {
				tag: 'performanceSpan',
				payload: { op: 'resource.fetch', description: `${inviteUrl}/__data.json` }
			}
		};

		expect(JSON.stringify([navigation, request].map(scrubPrivatePathCodes))).toBe(
			JSON.stringify([navigation, request]).replaceAll(inviteCode, '[token]')
		);
	});
});
