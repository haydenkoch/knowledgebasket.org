/**
 * The Cloudflare adapter marks everything under `/_app/immutable/` as cacheable for a year, its
 * 404s included. For a few seconds around a deploy a page can ask for a script its server does
 * not have yet; without this the browser would keep that 404 and the page would stay broken.
 *
 * @param {string} worker Source of the generated `_worker.js`
 */
export function keepMissingFilesUncached(worker) {
	const line = 'res = await env2.ASSETS.fetch(req);';
	if (worker.split(line).length !== 2) {
		throw new Error(
			'The Cloudflare adapter changed how it serves files. Update scripts/lib/missing-file-cache.mjs.'
		);
	}
	return worker.replace(
		line,
		`${line}
      if (res.status >= 400) {
        res = new Response(res.body, res);
        res.headers.set("cache-control", "no-store");
      }`
	);
}
