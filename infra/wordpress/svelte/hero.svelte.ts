import { mount, unmount, flushSync } from 'svelte';
import type { ComponentProps } from 'svelte';
import HomepageHeroEditor from './HomepageHeroEditor.svelte';
import 'virtual:kb-hero-theme.css';

export { resolveHeroImage } from '$lib/components/organisms/hero/hero';
export { HOMEPAGE_STAT_LABELS } from '$lib/data/wordpress-homepage';

type Props = ComponentProps<typeof HomepageHeroEditor>;

export function mountHero(target: HTMLElement, initial: Props) {
	const props = $state({ ...initial });
	const component = mount(HomepageHeroEditor, { target, props });
	// Populate portal targets before returning to the Gutenberg adapter.
	flushSync();
	return {
		update(next: Partial<Props>) {
			Object.assign(props, next);
		},
		destroy() {
			return unmount(component);
		}
	};
}

export { designDeclarations, designFontFaces } from '$lib/data/wordpress-design';
export { decodeCollectionItems, collectionImage } from '$lib/data/wordpress-collection';
import CollectionView from '$lib/components/organisms/collection/CollectionView.svelte';
export function mountCollection(
	target: HTMLElement,
	initial: ComponentProps<typeof CollectionView>
) {
	const props = $state({ ...initial });
	const component = mount(CollectionView, { target, props });
	flushSync();
	return {
		update(next: Partial<ComponentProps<typeof CollectionView>>) {
			Object.assign(props, next);
		},
		destroy() {
			return unmount(component);
		}
	};
}
