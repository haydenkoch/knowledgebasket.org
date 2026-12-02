import { build } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const themeId = 'virtual:kb-hero-theme.css';

// WordPress gets the same tokens, scoped to our component instead of the admin root.
// Deliberately omit SvelteKit, environment files, global resets, and application plugins.
await build({
	root,
	configFile: false,
	envFile: false,
	plugins: [
		svelte({ configFile: false, compilerOptions: { dev: false } }),
		{
			name: 'kb-editor-theme',
			resolveId(id) {
				if (id === themeId) return '\0' + themeId;
			},
			load(id) {
				if (id !== '\0' + themeId) return;
				const theme = readFileSync(resolve(root, 'src/lib/theme/theme.css'), 'utf8');
				const tokens = theme.match(/:root\s*\{([\s\S]*?)\}/)?.[1];
				if (!tokens) throw new Error('Cannot locate shared theme tokens');
				return `.kb-homepage-editor {${tokens}}`;
			}
		}
	],
	resolve: { alias: { $lib: resolve(root, 'src/lib') }, dedupe: ['svelte'] },
	build: {
		outDir: resolve(root, 'infra/wordpress/build'),
		emptyOutDir: false,
		lib: {
			entry: resolve(root, 'infra/wordpress/svelte/hero.svelte.ts'),
			name: 'kbHomepageSvelte',
			formats: ['iife'],
			fileName: () => 'homepage-hero.js',
			cssFileName: 'homepage-hero'
		},
		minify: true,
		sourcemap: false
	}
});
