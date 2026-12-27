import { browser } from '$app/environment';
import { MediaQuery } from 'svelte/reactivity';

const DEFAULT_MOBILE_BREAKPOINT = 768;

export class IsMobile {
	#mediaQuery: MediaQuery;
	#hydrated = $state(!browser);

	constructor(breakpoint: number = DEFAULT_MOBILE_BREAKPOINT) {
		// In rem, like the layout's own breakpoints, so both switch together when text is enlarged.
		this.#mediaQuery = new MediaQuery(`max-width: ${(breakpoint - 0.02) / 16}rem`, false);

		if (browser) {
			// Keep the first client render aligned with SSR to avoid mobile-only tree swaps
			// during hydration. After hydration, we can safely reveal the real media state.
			queueMicrotask(() => {
				this.#hydrated = true;
			});
		}
	}

	get current() {
		return this.#hydrated && this.#mediaQuery.current;
	}
}
