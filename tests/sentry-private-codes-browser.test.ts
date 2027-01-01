import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

type Envelope = [Record<string, unknown>, [Record<string, unknown>, unknown][]];
const sent: Envelope[] = [];

vi.mock('$app/environment', () => ({ dev: false, browser: false }));
vi.mock('$env/dynamic/public', () => ({
	env: { PUBLIC_SENTRY_DSN: 'https://public@sentry.example.test/1' }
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
	vi.stubGlobal('document', { addEventListener: () => {} });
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

	it('leaves the invite code out of a crash report', async () => {
		const { everything } = await sentBy('event', () => {
			Sentry.captureException(new Error(`could not load ${inviteUrl}`));
		});

		expect(everything).not.toContain(inviteCode);
		expect(everything).toContain('/org-invites/[token]');
	});

	it('leaves out a bare copy of a code whose address is elsewhere in the report', async () => {
		const { everything } = await sentBy('event', () => {
			Sentry.captureException(new Error(`no invite row for ${inviteCode}`), {
				extra: { url: `https://example.com/auth/login?redirect=%2Forg-invites%2F${inviteCode}` }
			});
		});

		expect(everything).not.toContain(inviteCode);
	});
});
