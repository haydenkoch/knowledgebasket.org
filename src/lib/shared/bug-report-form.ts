import { feedbackIntegration } from '@sentry/sveltekit';

/** The bug report form. Import this file on demand: most visitors never open the form. */
export const createBugReportForm = () =>
	feedbackIntegration({
		// Our custom Help dock owns the visible trigger, so never let Sentry
		// inject a parallel floating "Report a bug" button.
		autoInject: false,
		showBranding: false,
		colorScheme: 'system',
		formTitle: 'Report a bug',
		triggerLabel: 'Report a bug',
		triggerAriaLabel: 'Open bug report form',
		showName: false,
		showEmail: true,
		isEmailRequired: false,
		// Text only: a screenshot can carry an invite link or other people's details from the
		// page, which the event filters never see.
		enableScreenshot: false,
		useSentryUser: {
			email: 'email',
			name: 'name'
		},
		tags: {
			app_area: 'site'
		}
	});
