import type { PageServerLoad } from './$types';
import { loadBrowse } from '$lib/server/browse';

export const load: PageServerLoad = ({ url }) => loadBrowse(url, 'redpages');
