import { beforeEach, describe, expect, it, vi } from 'vitest';

let taskStatus = 'succeeded';
vi.mock('$env/dynamic/private', () => ({ env: { MEILISEARCH_HOST: 'http://search.test' } }));
vi.mock('meilisearch', () => ({
	MeiliSearch: class {
		tasks = { waitForTask: async () => ({ status: taskStatus }) };
		async getIndex() {
			return {};
		}
		index() {
			return { addDocuments: async () => ({ taskUid: 1 }) };
		}
	}
}));

describe('indexDocument', () => {
	beforeEach(() => {
		taskStatus = 'succeeded';
	});

	it('throws in strict mode when search accepts the add but does not apply it', async () => {
		const { indexDocument } = await import('../src/lib/server/meilisearch');
		taskStatus = 'failed';
		await expect(
			indexDocument('jobs', { id: 'job-1', title: 'Job' }, { strict: true })
		).rejects.toThrow('jobs add document task failed');
		// Editor saves keep the old, lenient behaviour.
		await expect(indexDocument('jobs', { id: 'job-1', title: 'Job' })).resolves.toBeUndefined();
	});

	it('reports a rejected event update to the duplicate merge caller', async () => {
		const { indexEvent } = await import('../src/lib/server/meilisearch');
		taskStatus = 'failed';
		await expect(
			indexEvent(
				{ id: 'kept', title: 'Gathering', coil: 'events', status: 'published' },
				{ strict: true }
			)
		).rejects.toThrow('events add document task failed');
	});

	it('resolves in strict mode when the add succeeds', async () => {
		const { indexDocument } = await import('../src/lib/server/meilisearch');
		await expect(
			indexDocument('jobs', { id: 'job-1', title: 'Job' }, { strict: true })
		).resolves.toBeUndefined();
	});
});
