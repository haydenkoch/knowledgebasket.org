import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/server/db', () => ({
	db: {
		execute: async () => {
			throw new Error('Failed query: select 1\nparams: secret-token at db.internal:5432');
		}
	}
}));
vi.mock('../src/lib/server/object-storage', () => ({
	getObjectStorageHealth: async () => ({ available: true })
}));
vi.mock('../src/lib/server/privacy-schema', () => ({
	getAccountLifecycleSchemaHealth: async () => ({ ok: true, missing: [], message: null }),
	getPrivacyRequestsSchemaHealth: async () => ({ ok: true, missing: [], message: null })
}));
vi.mock('../src/lib/server/sources', () => ({
	getSourceHealthSummary: async () => {
		throw new Error('db.internal:5432 refused');
	}
}));
vi.mock('../src/lib/server/source-ops-schema', () => ({
	getSourceOpsSchemaHealth: async () => ({ ok: true, missing: [], message: null })
}));
vi.mock('../src/lib/server/ingestion/status-queries', () => ({ countDueSources: async () => 0 }));
vi.mock('../src/lib/server/runtime-config', () => ({
	getRuntimeConfigHealth: () => ({ ok: true })
}));

describe('/api/health when the database is down', () => {
	it('returns 503 with a generic body and no error details', async () => {
		const { GET } = await import('../src/routes/api/health/+server');
		const response = await GET({ locals: {} } as never);

		expect(response.status).toBe(503);
		const body = await response.text();
		expect(JSON.parse(body)).toMatchObject({ status: 'unavailable' });
		expect(body).not.toContain('secret-token');
		expect(body).not.toContain('db.internal');
	});
});
