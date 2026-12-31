import type { ToolboxItem } from '$lib/data/kb';

export type ToolboxProvider =
	| 'pbs'
	| 'youtube'
	| 'vimeo'
	| 'apple-podcasts'
	| 'arcgis'
	| 'stanford'
	| 'generic'
	| null;

const KNOWN_TOKENS = new Map<string, string>([
	['acf', 'ACF'],
	['ana', 'ANA'],
	['api', 'API'],
	['arcgis', 'ArcGIS'],
	['bia', 'BIA'],
	['docx', 'DOCX'],
	['doi', 'DOI'],
	['fao', 'FAO'],
	['fpic', 'FPIC'],
	['gida', 'GIDA'],
	['ihs', 'IHS'],
	['kcet', 'KCET'],
	['mmiw', 'MMIW'],
	['mmiwg', 'MMIWG'],
	['nagpra', 'NAGPRA'],
	['ncai', 'NCAI'],
	['nps', 'NPS'],
	['pbs', 'PBS'],
	['pdf', 'PDF'],
	['sgcetc', 'SGCETC'],
	['tek', 'TEK'],
	['undrip', 'UNDRIP'],
	['usda', 'USDA'],
	['usfs', 'USFS']
]);

export function formatToolboxLabel(value: string | null | undefined): string | null {
	const trimmed = value?.trim();
	if (!trimmed) return null;
	if (/^text\/html$/i.test(trimmed)) return 'Web page';
	if (/^application\/pdf$/i.test(trimmed)) return 'PDF';

	return trimmed
		.split(/(\s+|\/|-)/)
		.map((segment) => {
			const normalized = segment.trim().toLowerCase();
			if (!normalized) return segment;
			const known = KNOWN_TOKENS.get(normalized);
			if (known) return known;
			if (/^[A-Z0-9]{2,}$/.test(segment)) return segment;
			return normalized.charAt(0).toUpperCase() + normalized.slice(1);
		})
		.join('');
}

/** The domain itself or one of its subdomains, not a name that only contains it. */
function isOn(hostname: string, domain: string): boolean {
	return hostname === domain || hostname.endsWith(`.${domain}`);
}

export function getToolboxProvider(url: string | null | undefined): ToolboxProvider {
	if (!url) return null;

	try {
		// A full name may end in a dot: "pbs.org." is the same host.
		const hostname = new URL(url).hostname.toLowerCase().replace(/\.$/, '');
		if (isOn(hostname, 'pbs.org')) return 'pbs';
		if (isOn(hostname, 'youtube.com') || isOn(hostname, 'youtu.be')) return 'youtube';
		if (isOn(hostname, 'vimeo.com')) return 'vimeo';
		if (isOn(hostname, 'podcasts.apple.com')) return 'apple-podcasts';
		if (isOn(hostname, 'arcgis.com')) return 'arcgis';
		if (isOn(hostname, 'stanford.edu')) return 'stanford';
		return 'generic';
	} catch {
		return null;
	}
}

export function getToolboxHostLabel(url: string | null | undefined): string | null {
	if (!url) return null;

	try {
		const hostname = new URL(url).hostname.replace(/^www\./i, '');
		switch (hostname) {
			case 'podcasts.apple.com':
				return 'Apple Podcasts';
			case 'storymaps.arcgis.com':
				return 'ArcGIS StoryMaps';
			case 'pbs.org':
			case 'video.pbs.org':
				return 'PBS';
			default:
				return hostname;
		}
	} catch {
		return null;
	}
}

export function getToolboxPrimaryActionLabel(
	item: ToolboxItem,
	options?: { hasPdfPreview?: boolean }
): string {
	if (options?.hasPdfPreview) return 'Open PDF';

	if (item.contentMode === 'file') return 'Download resource';

	switch (getToolboxProvider(item.externalUrl)) {
		case 'apple-podcasts':
			return 'Listen now';
		case 'pbs':
		case 'youtube':
		case 'vimeo':
			return 'Watch now';
		default:
			return 'Open resource';
	}
}
