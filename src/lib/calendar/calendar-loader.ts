import { CALENDAR_TZ, type CalendarDateRange } from './event-to-sx.js';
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

function initialRangeFor(selectedDate: Temporal.PlainDate, defaultView: string): CalendarDateRange {
	if (defaultView === viewDay.name) {
		return { start: selectedDate, end: selectedDate };
	}
	if (defaultView === viewWeek.name) {
		// firstDayOfWeek: 7 (Sunday); Temporal dayOfWeek is 1 (Mon) .. 7 (Sun).
		const offsetFromSunday = selectedDate.dayOfWeek % 7;
		const start = selectedDate.subtract({ days: offsetFromSunday });
		return { start, end: start.add({ days: 6 }) };
	}
	return {
		start: selectedDate.with({ day: 1 }),
		end: selectedDate.with({ day: selectedDate.daysInMonth })
	};
}

export function createScheduleXAppFromEvents(
	mode: string | null,
	date: string | null,
	onEventClick: (id: string) => void,
	onRangeUpdate?: (range: CalendarDateRange) => void
) {
	const defaultView =
		mode === 'week' ? viewWeek.name : mode === 'day' ? viewDay.name : viewMonthGrid.name;
	const selectedDate = date
		? Temporal.PlainDate.from(date)
		: Temporal.Now.plainDateISO(CALENDAR_TZ);
	onRangeUpdate?.(initialRangeFor(selectedDate, defaultView));
	return createCalendar({
		views: [createViewMonthAgenda(), createViewMonthGrid(), createViewWeek(), createViewDay()],
		theme: 'shadcn',
		timezone: CALENDAR_TZ,
		firstDayOfWeek: 7,
		defaultView,
		selectedDate,
		callbacks: {
			onEventClick(event) {
				onEventClick(String(event.id));
			},
			onRangeUpdate(range) {
				onRangeUpdate?.({ start: range.start, end: range.end });
			}
		}
	});
}
