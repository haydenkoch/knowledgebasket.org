(function (wp) {
	'use strict';
	const { createElement: el, Fragment } = wp.element;
	const {
		PanelBody,
		TextControl,
		TextareaControl,
		ToggleControl,
		RangeControl,
		CustomSelectControl,
		FormTokenField,
		FocalPointPicker,
		BaseControl,
		Button,
		Notice
	} = wp.components;
	const { MediaUpload, MediaUploadCheck } = wp.blockEditor;

	function ChoiceControl({ label, value, options, onChange }) {
		const items = options.map((option) => ({ key: option.value, name: option.label }));
		return el(CustomSelectControl, {
			className: 'kb-native-choice',
			label,
			options: items,
			value: items.find((item) => item.key === value),
			onChange: ({ selectedItem }) => {
				if (selectedItem) onChange(selectedItem.key);
			}
		});
	}
	function HeroSettings({ attributes: a, setAttributes, clientId }) {
		const labels = window.kbHomepageSvelte.HOMEPAGE_STAT_LABELS;
		const selected = a.statKinds || Object.keys(labels);
		const image = window.kbHomepageSvelte.resolveHeroImage(
			a.palette,
			a.imageUrl,
			window.kbHomepage.assetBaseUrl
		);
		const range = (key, label, min, max) =>
			el(RangeControl, {
				label,
				value: a[key],
				min,
				max,
				step: 1,
				onChange: (value) => {
					if (Number.isFinite(value)) setAttributes({ [key]: value });
				}
			});
		return el(
			Fragment,
			null,
			el(
				PanelBody,
				{ title: 'Text and palette', initialOpen: true },
				el(TextControl, {
					label: 'Eyebrow',
					value: a.eyebrow,
					onChange: (eyebrow) => setAttributes({ eyebrow })
				}),
				el(TextControl, {
					label: 'Heading',
					value: a.title,
					onChange: (title) => setAttributes({ title })
				}),
				el(TextareaControl, {
					label: 'Introduction',
					value: a.description,
					onChange: (description) => setAttributes({ description })
				}),
				el(ChoiceControl, {
					label: 'Hero palette',
					value: a.palette,
					options: [
						{ label: 'Lakebed', value: 'home' },
						{ label: 'Flicker', value: 'funding' },
						{ label: 'Pinyon', value: 'jobs' },
						{ label: 'Glacier', value: 'toolbox' }
					],
					onChange: (palette) => setAttributes({ palette })
				})
			),
			el(
				PanelBody,
				{ title: 'Background image', initialOpen: true },
				el(
					MediaUploadCheck,
					null,
					el(MediaUpload, {
						allowedTypes: ['image'],
						onSelect: (image) => setAttributes({ imageUrl: image.url }),
						render: ({ open }) =>
							el(
								Button,
								{ variant: 'secondary', onClick: open },
								a.imageUrl ? 'Replace image' : 'Choose image'
							)
					})
				),
				a.imageUrl &&
					el(
						Button,
						{ variant: 'tertiary', onClick: () => setAttributes({ imageUrl: '' }) },
						'Use default image'
					),
				el(
					BaseControl,
					{
						label: 'Image focal point',
						help: 'Drag the point to keep that part of the image visible when cropped.'
					},
					el(FocalPointPicker, {
						url: image.src,
						value: { x: a.imagePositionX, y: a.imagePositionY },
						onChange: ({ x, y }) => setAttributes({ imagePositionX: x, imagePositionY: y })
					})
				),
				range('overlayOpacity', 'Color overlay opacity (%)', 0, 100),
				el(
					Button,
					{
						variant: 'tertiary',
						onClick: () =>
							setAttributes({ imagePositionX: 0.5, imagePositionY: 0.5, overlayOpacity: 82 })
					},
					'Reset image position and overlay'
				)
			),
			el(
				PanelBody,
				{ title: 'Decorative pattern', initialOpen: false },
				el(ToggleControl, {
					label: 'Show pattern',
					checked: a.showPattern,
					onChange: (showPattern) => setAttributes({ showPattern })
				}),
				a.showPattern &&
					el(
						Fragment,
						null,
						range('patternX', 'Horizontal position (%)', 0, 100),
						range('patternY', 'Vertical offset (px)', -200, 200),
						range('patternScale', 'Size (%)', 50, 200),
						range('patternOpacity', 'Opacity (%)', 0, 50),
						el(
							Button,
							{
								variant: 'tertiary',
								onClick: () =>
									setAttributes({
										patternX: 100,
										patternY: 0,
										patternScale: 100,
										patternOpacity: 12
									})
							},
							'Reset pattern'
						)
					)
			),
			el(
				PanelBody,
				{ title: 'Live statistics', initialOpen: false },
				el(ToggleControl, {
					label: 'Show statistics',
					checked: a.showStats,
					onChange: (showStats) => setAttributes({ showStats })
				}),
				a.showStats &&
					el(FormTokenField, {
						label: 'Statistics to display',
						value: selected.map((kind) => labels[kind]),
						suggestions: Object.values(labels),
						maxLength: 5,
						__experimentalExpandOnFocus: true,
						__experimentalValidateInput: (value) => Object.values(labels).includes(value),
						onChange: (values) =>
							setAttributes({
								statKinds: [
									...new Set(
										values
											.map((value) => Object.keys(labels).find((kind) => labels[kind] === value))
											.filter(Boolean)
									)
								]
							}),
						help: 'Remove a tag to hide a statistic. Add it again to show it. Counts come from public listings; tags display in this order.'
					}),
				a.showStats &&
					el(
						Button,
						{
							variant: 'tertiary',
							onClick: () => setAttributes({ statKinds: Object.keys(labels) })
						},
						'Show all statistics'
					)
			),
			a.searchMode === 'attached' &&
				el(
					PanelBody,
					{ title: 'Search block', initialOpen: true },
					el(
						Notice,
						{ status: 'info', isDismissible: false },
						'This layout has search attached to the hero. Separate it to customize, move, or remove it.'
					),
					el(
						Button,
						{
							variant: 'secondary',
							onClick: () => {
								const editor = wp.data.select('core/block-editor');
								const block = editor.getBlock(clientId);
								if (!block) return;
								const next = [wp.blocks.cloneBlock(block, { searchMode: 'separate' })];
								if (!editor.getBlocks().some((item) => item.name === 'kb/homepage-search'))
									next.push(wp.blocks.createBlock('kb/homepage-search'));
								wp.data.dispatch('core/block-editor').replaceBlocks(clientId, next);
							}
						},
						'Separate search block'
					)
				)
		);
	}
	function SearchSettings({ attributes: a, setAttributes }) {
		return el(
			PanelBody,
			{ title: 'Search settings', initialOpen: true },
			el(TextControl, {
				label: 'Heading',
				value: a.heading,
				onChange: (heading) => setAttributes({ heading }),
				help: 'Leave empty to show only the search field.'
			}),
			el(TextareaControl, {
				label: 'Helper text',
				value: a.description,
				onChange: (description) => setAttributes({ description }),
				help: 'Leave empty to hide.'
			}),
			el(TextControl, {
				label: 'Search placeholder',
				value: a.placeholder,
				onChange: (placeholder) => setAttributes({ placeholder })
			}),
			el(ChoiceControl, {
				label: 'Search width',
				value: a.width,
				options: [
					{ label: 'Compact', value: 'compact' },
					{ label: 'Standard', value: 'standard' },
					{ label: 'Wide', value: 'wide' }
				],
				onChange: (width) => setAttributes({ width })
			}),
			el(ChoiceControl, {
				label: 'Background',
				value: a.background,
				options: [
					{ label: 'Muted', value: 'muted' },
					{ label: 'Page background', value: 'plain' }
				],
				onChange: (background) => setAttributes({ background })
			})
		);
	}
	window.kbHomepageControls = { ChoiceControl, HeroSettings, SearchSettings };
})(window.wp);
