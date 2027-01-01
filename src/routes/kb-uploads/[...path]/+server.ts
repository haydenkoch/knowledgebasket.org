import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/** Old MinIO bucket paths (`/kb-uploads/<key>`) now live at `/uploads/<key>`. */
export const GET: RequestHandler = ({ params, url }) => {
	redirect(
		308,
		`/uploads/${params.path.split('/').map(encodeURIComponent).join('/')}${url.search}`
	);
};
