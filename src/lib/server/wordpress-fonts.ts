import { createHash } from 'node:crypto';
import { env } from '$env/dynamic/private';
export function fontSourceId(src: string) {
	return createHash('sha256').update(src).digest('hex');
}
export function localWordPressFontSource(src: string): URL | null {
	try {
		const publicCms = new URL(env.CMS_ADMIN_URL ?? env.CMS_INTERNAL_URL ?? '');
		const url = new URL(src);
		if (
			url.origin !== publicCms.origin ||
			url.username ||
			url.password ||
			!/^\/wp-content\/uploads\/fonts\/[a-z0-9_./%-]+\.(?:woff2?|ttf|otf)$/i.test(url.pathname) ||
			/%2[ef]|%5c/i.test(url.pathname)
		)
			return null;
		const base = new URL(env.CMS_INTERNAL_URL ?? '');
		if (
			base.protocol !== 'https:' &&
			!(base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))
		)
			return null;
		return new URL(url.pathname, base);
	} catch {
		return null;
	}
}
