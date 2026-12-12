import { CALENDAR_TZ } from './event-to-sx.js';
import {
	createCalendar,
	createViewMonthAgenda,
	createViewMonthGrid,
	createViewWeek,
	createViewDay,
	viewMonthGrid,
	viewWeek,
	viewDay
} from '@schedule-x/calendar';
import '@schedule-x/theme-shadcn/dist/index.css';

export function createScheduleXAppFromEvents(
	mode: string | null,
	date: string | null,
	onEventClick: (id: string) => void
) {
	return createCalendar({
		views: [createViewMonthAgenda(), createViewMonthGrid(), createViewWeek(), createViewDay()],
		theme: 'shadcn',
		timezone: CALENDAR_TZ,
		firstDayOfWeek: 7,
		defaultView:
			mode === 'week' ? viewWeek.name : mode === 'day' ? viewDay.name : viewMonthGrid.name,
		selectedDate: date ? Temporal.PlainDate.from(date) : Temporal.Now.plainDateISO(CALENDAR_TZ),
		callbacks: {
			onEventClick(event) {
				onEventClick(String(event.id));
			}
		}
	});
}
