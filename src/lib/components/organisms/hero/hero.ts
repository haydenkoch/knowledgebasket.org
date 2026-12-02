import {
	LANDSCAPE_BASE,
	LANDSCAPE_ENTRIES,
	LANDSCAPE_WIDTHS
} from '$lib/data/landscape-manifest.generated';
import { buildPublicAssetUrlFromBase } from '$lib/config/public-assets-core';

export type HeroCoil = 'home' | 'events' | 'funding' | 'redpages' | 'jobs' | 'toolbox';
export type HeroImage = { src: string; srcSet?: string; sizes?: string };

const landscapeIndex: Record<HeroCoil, number> = {
	home: 7,
	events: 3,
	funding: 4,
	jobs: 2,
	redpages: 6,
	toolbox: 9
};

export function resolveHeroImage(
	coil: HeroCoil,
	imageUrl: string | undefined,
	assetBaseUrl: string
): HeroImage {
	if (imageUrl) return { src: imageUrl };
	const entry = LANDSCAPE_ENTRIES[landscapeIndex[coil] ?? 7];
	const url = (width: number, extension: string) =>
		buildPublicAssetUrlFromBase(
			assetBaseUrl,
			`${LANDSCAPE_BASE}/${width}/${entry.slug}.${extension}`
		);
	return {
		src: url(960, 'jpg'),
		srcSet: LANDSCAPE_WIDTHS.map((width) => `${url(width, 'webp')} ${width}w`).join(', '),
		sizes: '100vw'
	};
}
