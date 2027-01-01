import type { PageServerLoad } from './$types';
import type { OpenSourcePageData } from '../../../scripts/lib/open-source';

declare const __OPEN_SOURCE__: OpenSourcePageData;

export const load: PageServerLoad = () => ({ openSource: __OPEN_SOURCE__ });
