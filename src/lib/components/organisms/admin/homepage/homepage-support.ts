import {
	DEFAULT_HEADINGS,
	type HomepageSectionConfig,
	type SectionSource
} from '$lib/data/homepage';
import { keepFocus } from '../editor-support';

export const SOURCE_LABELS: Record<SectionSource, string> = {
	featured: "Editor's Picks",
	events: 'Events',
	funding: 'Funding',
	jobs: 'Jobs',
	redpages: 'Red Pages',
	toolbox: 'Toolbox',
	richtext: 'Announcement',
	image: 'Picture',
	container: 'Columns'
};

export type SectionPreviews = Record<
	string,
	{ id: string; title: string; skipped: boolean; imageUrl?: string }[]
>;

export const sectionName = (section: Pick<HomepageSectionConfig, 'heading' | 'source'>) =>
	section.heading.trim() || DEFAULT_HEADINGS[section.source] || SOURCE_LABELS[section.source];

/** Every section on the page, including the ones inside columns. */
export const allSections = (sections: HomepageSectionConfig[]) =>
	sections.flatMap((section) => [section, ...(section.children ?? [])]);

/** After a section is removed, puts the keyboard on the one next to it. */
export const focusSection = (section?: HomepageSectionConfig) =>
	void keepFocus(() =>
		section ? document.querySelector<HTMLElement>(`[data-section="${section.id}"]`) : null
	);
