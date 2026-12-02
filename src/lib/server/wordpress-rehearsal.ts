import { dev } from '$app/environment';
import { env } from '$env/dynamic/private';
import type { RequestEvent } from '@sveltejs/kit';

// Public reads and native WordPress submissions; legacy application writes stay closed.
export function guardWordPressContentRehearsal(event: Pick<RequestEvent, 'url' | 'request'>) {
	if (env.CONTENT_PROVIDER !== 'wordpress') return null;
	const blocked = () =>
		new Response(
			'WordPress content is in local read-only rehearsal. This workflow has not been migrated.',
			{
				status: 503,
				headers: { 'Cache-Control': 'private, no-store', 'Content-Type': 'text/plain' }
			}
		);
	const rackOrigin = 'https://preview--knowledgebasket--hayden.apps.rack01.lab.haydenkoch.com';
	const rackAdmin = 'https://cms--knowledgebasket--hayden.apps.rack01.lab.haydenkoch.com/wp-admin/';
	const rackDevelopment =
		env.ORIGIN === rackOrigin &&
		env.CMS_ADMIN_URL === rackAdmin &&
		event.url.hostname === new URL(rackOrigin).hostname;
	if (
		!dev ||
		env.CMS_SITE_ID !== 'knowledgebasket-local' ||
		(event.url.hostname !== 'knowledgebasket.local' && !rackDevelopment)
	)
		return blocked();
	const path = event.url.pathname;
	const safe = ['GET', 'HEAD'].includes(event.request.method);
	const submissions: Record<string, string> = {
		'/events/submit': 'kb_events',
		'/funding/submit': 'kb_funding',
		'/jobs/submit': 'kb_jobs',
		'/toolbox/submit': 'kb_toolbox',
		'/red-pages/submit': 'kb_redpages'
	};
	const submitType = submissions[path.replace(/\/$/, '')];
	if (
		safe &&
		(submitType ||
			['/account', '/account/settings', '/account/submissions'].includes(path) ||
			path === '/admin' ||
			path.startsWith('/admin/'))
	) {
		const destination = submitType
			? `post-new.php?post_type=${submitType}`
			: path === '/account/settings'
				? 'profile.php'
				: path === '/admin/users'
					? 'users.php'
					: path === '/account' || path.startsWith('/account/')
						? 'admin.php?page=kb-submissions'
						: 'admin.php?page=knowledge-basket';
		return new Response(null, {
			status: 303,
			headers: {
				Location: `${rackDevelopment ? rackAdmin : 'https://knowledgebasket-cms.local/wp-admin/'}${destination}`,
				'Cache-Control': 'private, no-store'
			}
		});
	}
	// Only the native-auth bridge may accept frontend writes in content rehearsal.
	if (
		env.AUTH_PROVIDER === 'wordpress' &&
		(/^\/auth\/(login|logout|register|forgot-password|reset-password|verify-email|unauthorized)\/?$/.test(
			path
		) ||
			/^\/api\/wordpress\/(login|callback)\/?$/.test(path) ||
			path.startsWith('/api/auth/'))
	)
		return null;
	if (!safe) return blocked();
	if (
		path === '/' ||
		/^\/assets\/fonts\/[a-f0-9]{64}$/.test(path) ||
		/^\/(events|funding|jobs|red-pages|toolbox)(\/[^/]+)?\/?$/.test(path) ||
		/^\/(o|v)\/[^/]+\/?$/.test(path) ||
		['/search', '/api/search', '/about', '/privacy', '/terms', '/accessibility'].includes(path)
	)
		return null;
	return blocked();
}
