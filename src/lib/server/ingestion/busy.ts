export const SOURCE_BUSY_MESSAGE = 'Source is already being ingested by another runner.';

export class SourceBusyError extends Error {
	constructor() {
		super(SOURCE_BUSY_MESSAGE);
		this.name = 'SourceBusyError';
	}
}
