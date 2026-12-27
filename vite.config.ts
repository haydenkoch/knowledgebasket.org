import { getOpenSourcePageData } from './scripts/lib/open-source';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import { resolve, join } from 'path';
import { cpSync, existsSync, globSync, readFileSync } from 'fs';

function tinymceSelfHosted(): Plugin {
	const tinymceBase = resolve('node_modules/tinymce');
	const assetDirs = ['skins', 'icons', 'themes', 'models', 'plugins'];
	let building = false;

	return {
		name: 'tinymce-self-hosted',
		configResolved(config) {
			building = config.command === 'build';
		},
		configureServer(server) {
			server.middlewares.use((req, res, next) => {
				if (req.url?.startsWith('/tinymce/')) {
					const filePath = join(tinymceBase, req.url.replace('/tinymce/', ''));
					if (existsSync(filePath)) {
						return res.end(readFileSync(filePath));
					}
				}
				next();
			});
		},
		closeBundle() {
			// Dev servers and test runs also call this when they close, and need no copy.
			if (!building) return;
			const outDir = resolve('.svelte-kit/output/client/tinymce');
			for (const dir of assetDirs) {
				const src = join(tinymceBase, dir);
				if (existsSync(src)) {
					cpSync(src, join(outDir, dir), { recursive: true });
				}
			}
		}
	};
}

const openSource = await getOpenSourcePageData();

// Test files that mock modules, change the environment or globals, or need a server each get a
// fresh process. The rest share workers, so the app's modules load once instead of once per file.
const isolatedTests = globSync('tests/**/*.test.ts').filter((file) =>
	/\bvi\.|process\.env(\.\w+|\[[^\]]+\])? *=(?!=)|(delete|assign\() *process\.env|globalThis|startDevServer/.test(
		readFileSync(file, 'utf8')
	)
);

export default defineConfig({
	define: { __OPEN_SOURCE__: JSON.stringify(openSource) },
	plugins: [tailwindcss(), sveltekit(), tinymceSelfHosted()],
	resolve: {
		dedupe: ['svelte', 'bits-ui']
	},
	optimizeDeps: {
		include: [
			'svelte',
			'@sentry/sveltekit',
			'posthog-js',
			// Deep subpath imports used by `$lib/analytics/posthog.client.ts`.
			// Without pre-bundling these, Vite discovers them lazily, re-optimizes
			// mid-session, and leaves the transform cache referencing stale `?v=`
			// hashes → 504 Outdated Optimize Dep on dynamic imports of
			// anything that touches analytics (e.g. PublicCommandPalette).
			'posthog-js/lib/src/entrypoints/module.slim.es.js',
			'posthog-js/lib/src/entrypoints/extension-bundles.es.js'
		]
	},
	server: {
		host: 'localhost',
		strictPort: true,
		watch: {
			// SvelteKit rewrites `.svelte-kit/types` proxy files during route sync.
			// Ignoring that generated subtree prevents transient ENOENT noise in dev.
			ignored: ['**/.svelte-kit/types/**']
		},
		// Pre-transform the root layout, client hooks, and the top-level global
		// organisms at boot. This forces Vite to crawl their deps (Lucide icons,
		// posthog, Sentry, bits-ui, etc.) before the browser requests anything,
		// which prevents mid-session re-optimization cycles that invalidate the
		// transform cache and surface as "Loading failed for the module" /
		// 504 Outdated Optimize Dep errors in the browser. Vitest and the servers its tests
		// start have no browser, so they skip it.
		warmup: {
			clientFiles: process.env.VITEST
				? []
				: [
						'./src/hooks.client.ts',
						'./src/routes/+layout.svelte',
						'./src/lib/components/organisms/KbHeader.svelte',
						'./src/lib/components/organisms/KbPublicNavSidebar.svelte',
						'./src/lib/components/organisms/PublicCommandPalette.svelte',
						'./src/lib/components/organisms/ConsentManager.svelte',
						'./src/lib/insights/provider.client.ts',
						'./src/lib/insights/events.ts'
					]
		}
	},
	test: {
		environment: 'node',
		poolOptions: {
			forks: { execArgv: ['--import', './tests/helpers/exit-with-parent.mjs'] },
			threads: { isolate: false }
		},
		// One group after the other: tests share a database, so --maxWorkers=1 must stay serial.
		projects: [
			{
				extends: true,
				test: {
					name: 'isolated',
					include: isolatedTests,
					globalSetup: ['tests/helpers/shared-dev-server.ts'],
					pool: 'forks',
					sequence: { groupOrder: 0 }
				}
			},
			{
				extends: true,
				test: {
					name: 'shared',
					include: ['tests/**/*.test.ts'],
					exclude: isolatedTests,
					pool: 'threads',
					sequence: { groupOrder: 1 }
				}
			}
		],
		testTimeout: 120000,
		hookTimeout: 120000
	},
	build: {
		rollupOptions: {
			output: {
				manualChunks(id: string) {
					if (id.includes('node_modules/@internationalized')) return 'intl';
					if (id.includes('node_modules/temporal')) return 'temporal';
					if (id.includes('node_modules/@lucide')) return 'lucide';
				}
			}
		},
		chunkSizeWarningLimit: 600
	}
});
