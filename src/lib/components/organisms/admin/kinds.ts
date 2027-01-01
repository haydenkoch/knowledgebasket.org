import BookOpen from '@lucide/svelte/icons/book-open';
import BriefcaseBusiness from '@lucide/svelte/icons/briefcase-business';
import Building2 from '@lucide/svelte/icons/building-2';
import CalendarDays from '@lucide/svelte/icons/calendar-days';
import HandCoins from '@lucide/svelte/icons/hand-coins';
import Library from '@lucide/svelte/icons/library';
import MapPin from '@lucide/svelte/icons/map-pin';
import Rss from '@lucide/svelte/icons/rss';

const plain = 'bg-muted text-[var(--mid)]';

/** One icon and one colour for each part of the site, wherever the admin shows it. */
export const kinds = {
	events: {
		icon: CalendarDays,
		tile: 'bg-[var(--color-lakebed-100)] text-[var(--color-lakebed-900)]'
	},
	funding: {
		icon: HandCoins,
		tile: 'bg-[var(--color-pinyon-100)] text-[var(--color-pinyon-700)]'
	},
	jobs: {
		icon: BriefcaseBusiness,
		tile: 'bg-[var(--color-flicker-100)] text-[var(--color-flicker-800)]'
	},
	redpages: {
		icon: BookOpen,
		tile: 'bg-[var(--color-elderberry-100)] text-[var(--color-elderberry-800)]'
	},
	toolbox: {
		icon: Library,
		tile: 'bg-[var(--color-alpine-snow-100)] text-[var(--color-alpine-snow-900)]'
	},
	organizations: { icon: Building2, tile: plain },
	venues: { icon: MapPin, tile: plain },
	sources: { icon: Rss, tile: plain }
};
export type Kind = keyof typeof kinds;

/** The kind behind a path or stored name, such as "red-pages" or "red_pages". */
export const kindOf = (name: string) => name.replace(/[-_]/g, '') as Kind;

/** A source shows what it brings in, or the source icon when that is more than one thing. */
export const sourceKind = (coils: string[]) => (coils.length === 1 ? kindOf(coils[0]) : 'sources');
