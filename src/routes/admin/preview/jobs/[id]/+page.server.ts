import type { PageServerLoad } from './$types';
import { error, redirect } from '@sveltejs/kit';
import { getJobById } from '$lib/server/jobs';

export const load: PageServerLoad = async ({ params }) => {
	const job = await getJobById(params.id);
	if (!job) throw error(404, 'Job not found');
	if (!job.slug) error(404, 'Listing has no address.');
	redirect(303, '/jobs/' + encodeURIComponent(job.slug) + '?preview=1');
};
