import { expect, it } from 'vitest';
import { editorAction } from '../src/lib/components/organisms/admin/editor-support';
it('names the public effect of saving a listing', () => {
	expect(editorAction(null, 'draft')).toBe('Save draft');
	expect(editorAction('pending', 'pending')).toBe('Save corrections');
	expect(editorAction('pending', 'published')).toBe('Publish');
	expect(editorAction('published', 'published')).toBe('Update live listing');
	expect(editorAction('published', 'draft')).toBe('Unpublish and save');
});
