import { readFileSync, writeFileSync } from 'node:fs';
import { keepMissingFilesUncached } from './scripts/lib/missing-file-cache.mjs';

// Vitest never uses the adapter, and loading it adds about a second to every test run. The servers
// that tests start do use it, for the Worker bindings.
const inVitest = process.env.VITEST && !process.env.TEST_DEV_SERVER;
const adapter = inVitest ? undefined : (await import('@sveltejs/adapter-cloudflare')).default();
if (adapter) {
	const adapt = adapter.adapt.bind(adapter);
	adapter.adapt = async (builder) => {
		await adapt(builder);
		const worker = `${builder.getBuildDirectory('cloudflare')}/_worker.js`;
		writeFileSync(worker, keepMissingFilesUncached(readFileSync(worker, 'utf8')));
	};
}

/** @type {import('@sveltejs/kit').Config} */
const config = {
	kit: {
		files: { assets: 'public' },
		adapter
	}
};

export default config;
