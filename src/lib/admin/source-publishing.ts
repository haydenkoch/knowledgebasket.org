/**
 * How much a source may publish without a reviewer. Stored as three flags on
 * the source; the admin form edits them as one choice.
 */
export type PublishingMode = 'review' | 'publish_new' | 'publish_all';

export type PublishingFlags = {
	reviewRequired: boolean;
	autoApprove: boolean;
	autoApplyUpdates: boolean;
};

export const publishingModes: { value: PublishingMode; label: string }[] = [
	{ value: 'review', label: 'Review every item' },
	{ value: 'publish_new', label: 'Publish new items automatically' },
	{ value: 'publish_all', label: 'Publish new items and changes automatically' }
];

export function publishingModeOf(flags: PublishingFlags): PublishingMode {
	// Rows saved before the single choice existed can have both flags set; the
	// pipeline treats that as review, so the form shows it as review too.
	if (!flags.autoApprove || flags.reviewRequired) return 'review';
	return flags.autoApplyUpdates ? 'publish_all' : 'publish_new';
}

/** Unknown or missing values fall back to review, the safe choice. */
export function publishingFlagsFor(value: unknown): PublishingFlags {
	switch (value) {
		case 'publish_new':
			return { reviewRequired: false, autoApprove: true, autoApplyUpdates: false };
		case 'publish_all':
			return { reviewRequired: false, autoApprove: true, autoApplyUpdates: true };
		default:
			return { reviewRequired: true, autoApprove: false, autoApplyUpdates: false };
	}
}

export function publishingLabel(flags: PublishingFlags): string {
	const mode = publishingModeOf(flags);
	return publishingModes.find((entry) => entry.value === mode)?.label ?? mode;
}
