import { describe, it, expect } from 'vitest';
import { inspectRuntimeConfigForTests } from '$lib/server/runtime-config';

const production = {
	DATABASE_URL: 'postgres://db.example.com/kb',
	ORIGIN: 'https://kb.example.com',
	BETTER_AUTH_SECRET: 'a'.repeat(32),
	EMAIL_FROM: 'noreply@kb.example.com',
	PUBLIC_ASSET_BASE_URL: 'https://kb.example.com/uploads'
};
const inspect = (input: Record<string, string>) =>
	inspectRuntimeConfigForTests(input, { enforceProduction: true });

describe('Worker configuration', () => {
	it('requires only the database, origin, auth, email and upload settings', () => {
		expect(inspect(production).ok).toBe(true);
		const result = inspect({});
		expect(result.ok).toBe(false);
		expect([...result.missing, ...result.invalid].map((x) => x.key).sort()).toEqual(
			Object.keys(production).sort()
		);
	});
	it.each([
		['ORIGIN', 'http://localhost:5173'],
		['BETTER_AUTH_SECRET', 'short'],
		['PUBLIC_ASSET_BASE_URL', '/uploads'],
		['PUBLIC_ASSET_BASE_URL', 'https://kb.example.com/uploads/'],
		['LOG_LEVEL', 'other']
	])('rejects invalid %s', (key, value) => {
		expect(inspect({ ...production, [key]: value }).invalid.map((x) => x.key)).toContain(key);
	});
	it('reports incomplete OAuth and optional analytics separately', () => {
		const result = inspect({ ...production, GOOGLE_CLIENT_ID: 'client' });
		expect(result.invalid.map((x) => x.key)).toEqual(['GOOGLE_CLIENT_SECRET']);
		expect(result.warnings.map((x) => x.key)).toContain('PUBLIC_POSTHOG_KEY');
	});
});
