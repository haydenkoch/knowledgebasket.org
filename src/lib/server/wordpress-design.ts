import { fontSourceId, localWordPressFontSource } from './wordpress-fonts';
import { env } from '$env/dynamic/private';
import { designDeclarations, designFontFaces } from '$lib/data/wordpress-design';
export async function readWordPressDesign() {
	if (env.CONTENT_PROVIDER !== 'wordpress') return '';
	try {
		const base = new URL(env.CMS_INTERNAL_URL ?? '');
		if (
			base.protocol !== 'https:' &&
			!(base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))
		)
			return '';
		const response = await fetch(new URL('/wp-json/kb/v1/design', base), {
			redirect: 'error',
			cache: 'no-store',
			signal: AbortSignal.timeout(2500)
		});
		if (!response.ok) return '';
		const tokens = await response.json();
		if (Array.isArray(tokens.fontFaces))
			tokens.fontFaces = tokens.fontFaces
				.slice(0, 80)
				.map((face: { src?: unknown }) => ({
					...face,
					src:
						typeof face.src === 'string' && localWordPressFontSource(face.src)
							? '/assets/fonts/' + fontSourceId(face.src)
							: face.src
				}));
		return `html:root{${designDeclarations(tokens)}}html body{font-size:var(--kb-body-size,16px)}${designFontFaces(tokens)}`;
	} catch {
		return '';
	} // Existing site tokens remain the offline fallback.
}
