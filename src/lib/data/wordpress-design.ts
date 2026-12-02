// Only these typed values cross from WordPress into application CSS. Never relay arbitrary CSS.
export type DesignTokens = {
	version: 1;
	colors: Record<string, string>;
	fonts: { body: string; heading: string };
	metrics: {
		radius: number;
		gap: number;
		sectionPadding: number;
		bodySize: number;
		headingSize: number;
		shadow: string;
	};
	fontFaces: Array<{ family: string; src: string; weight: string; style: string }>;
};
const aliases: Record<string, string[]> = {
	background: ['background', 'color-alpine-snow-50', 'bone'],
	foreground: ['foreground', 'card-foreground', 'popover-foreground', 'color-obsidian-950', 'dark'],
	primary: ['primary', 'sidebar-primary', 'color-lakebed-950', 'teal', 'teal-dk', 'navy'],
	'primary-light': ['color-lakebed-800'],
	'primary-foreground': ['primary-foreground', 'sidebar-primary-foreground'],
	accent: ['accent', 'color-flicker-900', 'gold'],
	'accent-light': ['color-flicker-100'],
	'accent-foreground': ['accent-foreground'],
	card: ['card', 'popover'],
	muted: ['muted', 'secondary', 'color-alpine-snow-200'],
	'muted-foreground': ['muted-foreground', 'mid'],
	border: ['border', 'input', 'rule'],
	jobs: ['color-pinyon-800', 'forest'],
	'jobs-light': ['color-pinyon-200']
};
const safeFont = (value: unknown): value is string =>
	typeof value === 'string' && value.length <= 200 && /^[a-z0-9 ,'"_-]+$/i.test(value);
export function designDeclarations(raw: unknown): string {
	if (!raw || typeof raw !== 'object') return '';
	const data = raw as DesignTokens;
	if (data.version !== 1) return '';
	const declarations: string[] = [];
	for (const [role, variables] of Object.entries(aliases)) {
		const color = data.colors?.[role];
		if (
			typeof color === 'string' &&
			/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(color)
		)
			for (const variable of variables) declarations.push(`--${variable}:${color}`);
	}
	if (safeFont(data.fonts?.body)) declarations.push(`--font-sans:${data.fonts.body}`);
	if (safeFont(data.fonts?.heading)) declarations.push(`--font-display:${data.fonts.heading}`);
	const limits = {
		radius: [0, 32],
		gap: [8, 48],
		sectionPadding: [16, 96],
		bodySize: [14, 22],
		headingSize: [20, 48]
	} as const;
	for (const [key, [min, max]] of Object.entries(limits)) {
		const value = data.metrics?.[key as keyof typeof limits];
		if (typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max) {
			declarations.push(`--kb-${key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}:${value}px`);
			if (key === 'radius') declarations.push(`--radius:${value}px`);
		}
	}
	const shadows: Record<string, string> = {
		none: 'none',
		soft: '0 2px 8px rgb(0 0 0 / 6%)',
		raised: '0 8px 24px rgb(0 0 0 / 12%)'
	};
	if (Object.hasOwn(shadows, data.metrics?.shadow))
		declarations.push(`--kb-card-shadow:${shadows[data.metrics.shadow]}`);
	return declarations.join(';');
}
export function designFontFaces(raw: unknown): string {
	const data = raw as DesignTokens | null;
	if (!Array.isArray(data?.fontFaces)) return '';
	return data.fontFaces
		.slice(0, 80)
		.map((face) => {
			if (
				!safeFont(face.family) ||
				typeof face.src !== 'string' ||
				face.src.length > 2048 ||
				!/^(?:https?:\/\/[^\s<>"'\\]+|\/assets\/fonts\/[a-f0-9]{64})$/i.test(face.src) ||
				!/^(normal|italic|oblique)$/.test(face.style) ||
				!/^(normal|bold|[1-9]00(?: [1-9]00)?)$/.test(face.weight)
			)
				return '';
			return `@font-face{font-family:${face.family};src:url("${face.src}");font-weight:${face.weight};font-style:${face.style};font-display:swap}`;
		})
		.join('');
}
