/**
 * When a deadline stops accepting applications. This mirrors deadlineCutoffSql
 * in $lib/server/content-expiry: a deadline stored at midnight UTC, noon UTC
 * (older CSV imports) or midnight Pacific is a date-only deadline and stays open through the end of that
 * calendar day in Pacific time. Any other deadline closes at its exact moment.
 */
export const SITE_TIME_ZONE = 'America/Los_Angeles';

type Parts = {
	year: number;
	month: number;
	day: number;
	hour: number;
	minute: number;
	second: number;
};

/** A date's wall-clock parts in a time zone. */
export function zonedParts(date: Date, timeZone: string): Parts {
	const parts = new Intl.DateTimeFormat('en-US', {
		timeZone,
		hourCycle: 'h23',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
		hour: '2-digit',
		minute: '2-digit',
		second: '2-digit'
	}).formatToParts(date);
	const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
	return {
		year: read('year'),
		month: read('month'),
		day: read('day'),
		hour: read('hour'),
		minute: read('minute'),
		second: read('second')
	};
}

/** The UTC instant of midnight at the start of a calendar date in a time zone. */
function zonedMidnight(year: number, month: number, day: number, timeZone: string): Date {
	return zonedTime(year, month, day, 0, timeZone);
}

/**
 * The UTC instant of a wall-clock hour on a calendar date in a time zone. Days
 * past the end of the month roll over, as with Date.UTC.
 */
export function zonedTime(
	year: number,
	month: number,
	day: number,
	hour: number,
	timeZone: string
): Date {
	const guess = Date.UTC(year, month - 1, day, hour);
	let result = guess;
	// Two passes settle the offset across a DST change.
	for (let pass = 0; pass < 2; pass += 1) {
		const p = zonedParts(new Date(result), timeZone);
		const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - result;
		result = guess - offset;
	}
	return new Date(result);
}

export function deadlineCutoff(deadline: Date): Date {
	if (Number.isNaN(deadline.getTime())) return deadline;
	// The CSV importer stored date-only deadlines at noon UTC, so read those as dates too.
	const isUtcDateOnly =
		(deadline.getUTCHours() === 0 || deadline.getUTCHours() === 12) &&
		deadline.getUTCMinutes() === 0 &&
		deadline.getUTCSeconds() === 0 &&
		deadline.getUTCMilliseconds() === 0;
	if (isUtcDateOnly) {
		return zonedMidnight(
			deadline.getUTCFullYear(),
			deadline.getUTCMonth() + 1,
			deadline.getUTCDate() + 1,
			SITE_TIME_ZONE
		);
	}
	const local = zonedParts(deadline, SITE_TIME_ZONE);
	if (
		local.hour === 0 &&
		local.minute === 0 &&
		local.second === 0 &&
		deadline.getUTCMilliseconds() === 0
	) {
		return zonedMidnight(local.year, local.month, local.day + 1, SITE_TIME_ZONE);
	}
	return deadline;
}

/**
 * Pacific calendar days from today to a deadline's last open day: 0 when it
 * closes today, 1 when it closes tomorrow. Null once the deadline has passed.
 */
export function deadlineDaysLeft(deadline: Date, now = new Date()): number | null {
	const cutoff = deadlineCutoff(deadline);
	if (Number.isNaN(cutoff.getTime()) || cutoff.getTime() <= now.getTime()) return null;
	const day = (date: Date) => {
		const p = zonedParts(date, SITE_TIME_ZONE);
		return Date.UTC(p.year, p.month - 1, p.day);
	};
	return Math.round((day(new Date(cutoff.getTime() - 1)) - day(now)) / 86_400_000);
}

/** True once a deadline (Date or date-like string) has passed. */
export function isDeadlinePast(
	deadline: Date | string | null | undefined,
	now = new Date()
): boolean {
	if (!deadline) return false;
	const date = deadline instanceof Date ? deadline : new Date(deadline);
	if (Number.isNaN(date.getTime())) return false;
	return deadlineCutoff(date).getTime() <= now.getTime();
}
