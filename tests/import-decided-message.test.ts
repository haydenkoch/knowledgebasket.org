import { expect, it, vi } from 'vitest';

// What the import functions return for an import someone already decided.
vi.mock('$lib/server/import-candidates', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/server/import-candidates')>()),
	markCandidateNeedsInfo: vi.fn(async () => null),
	archiveCandidate: vi.fn(async () => null),
	rejectCandidate: vi.fn(async () => null)
}));

function post(fields: Record<string, string>) {
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.set(key, value);
	return {
		request: new Request('http://localhost/admin', { method: 'POST', body }),
		params: { id: 'import-1' },
		locals: { user: { id: 'staff-1', role: 'admin' } }
	} as never;
}

it('Needs info, archive and reject say when the import was already decided', async () => {
	const detail = (await import('../src/routes/admin/sources/review/[id]/+page.server')).actions;
	const changed = { status: 409, data: { error: 'Someone else changed this first.' } };

	// The detail page used to send staff back to the list as if the decision was saved.
	expect(await detail.needsInfo(post({}))).toMatchObject(changed);
	expect(await detail.archive(post({}))).toMatchObject(changed);
	expect(await detail.reject(post({}))).toMatchObject(changed);
});
