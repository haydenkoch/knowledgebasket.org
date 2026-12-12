<script lang="ts">
	import { env } from '$env/dynamic/public';
	import { onMount } from 'svelte';
	import type { Editor, TinyMCE } from 'tinymce';

	interface Props {
		value?: string;
		name?: string;
		placeholder?: string;
		minHeight?: string;
		initialValue?: string;
		mode?: 'rich' | 'plain';
	}

	let {
		value = $bindable(''),
		name = 'body',
		placeholder = 'Write here...',
		minHeight = '220px',
		initialValue = '',
		mode = 'rich'
	}: Props = $props();

	let field: HTMLTextAreaElement;
	onMount(() => {
		if (!value) value = initialValue;
		const license = env.PUBLIC_TINYMCE_LICENSE_KEY;
		if (mode === 'plain' || !license) return;
		let editor: Editor | undefined;
		let disposed = false;

		async function mountEditor() {
			const { default: tinymce } = (await import('tinymce/tinymce')) as { default: TinyMCE };
			await Promise.all([
				import('tinymce/models/dom/model.min.js'),
				import('tinymce/themes/silver'),
				import('tinymce/plugins/autolink'),
				import('tinymce/plugins/link'),
				import('tinymce/plugins/lists'),
				import('tinymce/plugins/image'),
				import('tinymce/plugins/code'),
				import('tinymce/icons/default')
			]);
			if (disposed || document.activeElement === field) return;
			await tinymce.init({
				target: field,
				license_key: license,
				base_url: '/tinymce',
				height: minHeight,
				menubar: false,
				skin_url: '/tinymce/skins/ui/oxide',
				content_css: '/tinymce/skins/content/default/content.css',
				plugins: 'autolink link lists image code',
				block_formats: 'Paragraph=p; Heading 2=h2; Heading 3=h3',
				toolbar: 'blocks | bold italic | bullist numlist | link unlink | removeformat | code',
				placeholder,
				setup(instance) {
					editor = instance;
					instance.on('input change undo redo', () => {
						value = instance.getContent();
					});
				}
			});
			if (disposed || editor?.mode.isReadOnly()) editor?.remove();
		}

		// The field itself is the editor when rich formatting is unavailable.
		void mountEditor().catch(() => editor?.remove());
		return () => {
			disposed = true;
			editor?.remove();
		};
	});
</script>

<textarea
	bind:this={field}
	id={name}
	{name}
	bind:value
	{placeholder}
	style:min-height={minHeight}
	class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm shadow-xs focus:border-ring focus:ring-2 focus:ring-ring focus:outline-none"
></textarea>
