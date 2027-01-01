import { expect, it } from 'vitest';
import { compositeKey } from '../src/lib/server/ingestion/dedupe';
import type { NormalizedJob } from '../src/lib/server/ingestion/types';

const job = (title: string) =>
	({
		coil: 'jobs',
		title,
		organization_name: 'Cherokee Nation',
		location_state: 'OK'
	}) as unknown as NormalizedJob;

// Titles written in Cherokee syllabics (or any non-Latin script) used to
// normalize to nothing, so every such job at one employer shared a key and all
// but the first were dropped as duplicates.
it('two different non-Latin titles do not share a duplicate key', () => {
	const teacher = compositeKey(job('ᏗᏕᏲᎲᏍᎩ'));
	const speaker = compositeKey(job('ᎦᏬᏂᏍᎩ'));
	expect(teacher.raw).not.toBe(speaker.raw);
	expect(teacher.hash).not.toBe(speaker.hash);
});

it('Latin titles keep the key they already have', () => {
	expect(compositeKey(job('Language Teacher & Mentor (Diné)')).raw).toBe(
		'language teacher and mentor din|cherokee nation|ok'
	);
});
