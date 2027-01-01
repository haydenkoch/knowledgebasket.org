// The ingestion Worker has no SvelteKit request. Shared modules bundled into it
// (only email.ts today) see no request bindings and take their "not configured"
// path; the Worker's own digest mail uses `this.env.EMAIL` directly.
export function getRequestEvent(): { platform?: App.Platform } {
	return {};
}
