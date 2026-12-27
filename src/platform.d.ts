// Keep the Worker globals out of the browser DOM types used by Svelte.
type RateLimit = import('@cloudflare/workers-types').RateLimit;
type R2Bucket = import('@cloudflare/workers-types').R2Bucket;
type SendEmail = import('@cloudflare/workers-types').SendEmail;
type Fetcher = import('@cloudflare/workers-types').Fetcher;
type Service<T extends typeof import('../ingestion/worker').default> =
	import('@cloudflare/workers-types').Service<T>;

declare module 'cloudflare:workers' {
	export const WorkerEntrypoint: typeof import('@cloudflare/workers-types').CloudflareWorkersModule.WorkerEntrypoint;
}
