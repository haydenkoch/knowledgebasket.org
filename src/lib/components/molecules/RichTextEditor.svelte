<script lang="ts">
	import { env } from '$env/dynamic/public';
	import FormattingField from '$lib/components/organisms/admin/FormattingField.svelte';
	import { onMount, tick } from 'svelte';
	import type { Editor, TinyMCE } from 'tinymce';

	interface Props {
		value?: string;
		name?: string;
		placeholder?: string;
		minHeight?: string;
		initialValue?: string;
		mode?: 'rich' | 'plain' | 'staff';
		/** Show the staff formatting tools only while writing. */
		quiet?: boolean;
	}

	let {
		value = $bindable(''),
		name = 'body',
		placeholder = 'Write here...',
		minHeight = '220px',
		initialValue = '',
		mode = 'rich',
		quiet = false
	}: Props = $props();

	let field: HTMLTextAreaElement;
	let compact = $state(false);
	// Without the enhanced editor, staff would see tags until the page is ready.
	const waiting = $derived(mode === 'staff' && !env.PUBLIC_TINYMCE_LICENSE_KEY && !compact);
	const blocks = $derived(
		(value || initialValue)
			.split(/<\/(?:p|h[1-6]|li|div)>|<br\s*\/?>/i)
			.map((part) => part.replace(/<[^>]*>/g, '').trim())
			.filter(Boolean)
	);
	onMount(() => {
		if (!value) value = initialValue;
		const license = env.PUBLIC_TINYMCE_LICENSE_KEY;
		if (mode === 'plain' || !license) {
			compact = mode === 'staff';
			return;
		}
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
						// The staff editor watches its form for unsaved changes.
						if (mode === 'staff')
							void tick().then(() => field.dispatchEvent(new Event('input', { bubbles: true })));
					});
				}
			});
			if (disposed || editor?.mode.isReadOnly()) {
				editor?.remove();
				if (!disposed) compact = mode === 'staff';
			}
		}

		// Public forms keep the textarea if the enhanced editor is unavailable.
		void mountEditor().catch(() => {
			editor?.remove();
			if (!disposed && document.activeElement !== field) compact = mode === 'staff';
		});
		return () => {
			disposed = true;
			editor?.remove();
		};
	});
</script>

{#if waiting}
	<!-- Holds the room of the toolbar and the text, so nothing below moves when they appear. -->
	<div class="invisible" aria-hidden="true">
		{#if !quiet}<div class="mb-2 h-[calc(2.5rem+1px)] sm:h-[calc(2.25rem+1px)]"></div>{/if}
		<div
			style:min-height={minHeight}
			class="py-1 text-base leading-relaxed wrap-anywhere sm:text-[1.0625rem] [&>p+p]:mt-2"
		>
			{#each blocks as block, i (i)}<p>{block}</p>{/each}
		</div>
		{#if quiet}<div class="h-10 sm:hidden"></div>{/if}
	</div>
{/if}
{#if compact}
	<FormattingField bind:value {name} {placeholder} {minHeight} {quiet} />
{/if}
<textarea
	hidden={compact || waiting}
	bind:this={field}
	id={name}
	{name}
	bind:value
	{placeholder}
	style:min-height={minHeight}
	class="w-full rounded-md border border-input bg-card px-3 py-2 text-sm shadow-xs focus:border-ring focus:ring-2 focus:ring-ring focus:outline-none"
></textarea>
