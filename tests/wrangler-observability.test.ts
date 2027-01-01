import { describe, expect, it } from 'vitest';
import { unstable_readConfig } from 'wrangler';

// Invocation logs persist each request's URL and headers. Reset, invite and
// calendar-feed links carry their tokens in that URL, so those logs stay off.
// Traces record the path too and can neither skip routes nor scrub it, so they stay off.
describe('wrangler observability', () => {
	for (const env of [undefined, 'staging']) {
		it(`keeps request URLs out of persisted logs (${env ?? 'production'})`, () => {
			const config = unstable_readConfig({ config: 'wrangler.jsonc', env });
			expect(config.observability?.logs?.invocation_logs).toBe(false);
			expect(config.observability?.redact_query_string).toBe(true);
			expect(config.observability?.traces?.enabled).toBe(false);
		});

		// The app refuses every sign-in without this binding, so a config that drops it must fail here.
		it(`limits sign-in attempts (${env ?? 'production'})`, () => {
			const config = unstable_readConfig({ config: 'wrangler.jsonc', env });
			expect(config.ratelimits).toMatchObject([
				{ name: 'AUTH_LIMIT', simple: { limit: 20, period: 60 } }
			]);
		});
	}
});
