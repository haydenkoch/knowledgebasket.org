import { describe, expect, it } from 'vitest';
import {
	formatToolboxLabel,
	getToolboxHostLabel,
	getToolboxPrimaryActionLabel,
	getToolboxProvider
} from '../src/lib/toolbox/presentation';

describe('toolbox presentation helpers', () => {
	it('formats common toolbox labels cleanly', () => {
		expect(formatToolboxLabel('text/html')).toBe('Web page');
		expect(formatToolboxLabel('application/pdf')).toBe('PDF');
		expect(formatToolboxLabel('pdf')).toBe('PDF');
		expect(formatToolboxLabel('policy document')).toBe('Policy Document');
		expect(formatToolboxLabel('apple-podcasts')).toBe('Apple-Podcasts');
		expect(formatToolboxLabel('fpic guide')).toBe('FPIC Guide');
	});

	it('detects well-known external providers', () => {
		expect(getToolboxProvider('https://www.pbs.org/video/example')).toBe('pbs');
		expect(getToolboxProvider('https://podcasts.apple.com/us/podcast/example/id1')).toBe(
			'apple-podcasts'
		);
		expect(getToolboxProvider('https://storymaps.arcgis.com/stories/example')).toBe('arcgis');
		expect(getToolboxProvider('https://example.org/resource')).toBe('generic');
	});

	it('matches a provider by its host or a subdomain of it', () => {
		for (const [host, provider] of [
			['pbs.org', 'pbs'],
			['video.pbs.org', 'pbs'],
			['WWW.PBS.ORG.', 'pbs'],
			['m.youtube.com', 'youtube'],
			['youtu.be', 'youtube'],
			['player.vimeo.com', 'vimeo'],
			['storymaps.arcgis.com', 'arcgis'],
			['web.stanford.edu', 'stanford']
		])
			expect(getToolboxProvider(`https://${host}/item`), host).toBe(provider);
		for (const domain of [
			'pbs.org',
			'youtube.com',
			'youtu.be',
			'vimeo.com',
			'podcasts.apple.com',
			'arcgis.com',
			'stanford.edu'
		])
			for (const host of [`not${domain}`, `${domain}.example.com`])
				expect(getToolboxProvider(`https://${host}/item`), host).toBe('generic');
	});

	it('formats source host labels for humans', () => {
		expect(getToolboxHostLabel('https://www.pbs.org/video/example')).toBe('PBS');
		expect(getToolboxHostLabel('https://storymaps.arcgis.com/stories/example')).toBe(
			'ArcGIS StoryMaps'
		);
		expect(getToolboxHostLabel('https://example.org/resource')).toBe('example.org');
	});

	it('chooses provider-aware primary action labels', () => {
		expect(
			getToolboxPrimaryActionLabel(
				{
					coil: 'toolbox',
					id: '1',
					title: 'PBS video',
					contentMode: 'link',
					externalUrl: 'https://www.pbs.org/video/example'
				},
				{ hasPdfPreview: false }
			)
		).toBe('Watch now');

		expect(
			getToolboxPrimaryActionLabel({
				coil: 'toolbox',
				id: '2',
				title: 'Podcast',
				contentMode: 'link',
				externalUrl: 'https://podcasts.apple.com/us/podcast/example/id1'
			})
		).toBe('Listen now');

		expect(
			getToolboxPrimaryActionLabel({
				coil: 'toolbox',
				id: '3',
				title: 'Document',
				contentMode: 'file'
			})
		).toBe('Download resource');
	});
});
