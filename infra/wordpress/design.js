(function (wp) {
	'use strict';
	const { createElement: el, useState } = wp.element;
	const {
		PanelBody,
		Button,
		Dropdown,
		ColorPicker,
		CustomSelectControl,
		RangeControl,
		Notice,
		Spinner
	} = wp.components;
	const config = window.kbDesign;
	function Choice({ label, value, options, onChange }) {
		const choices = options.map(({ value: key, label: name }) => ({ key, name }));
		return el(CustomSelectControl, {
			label,
			options: choices,
			value: choices.find((x) => x.key === value),
			onChange: ({ selectedItem }) => onChange(selectedItem.key)
		});
	}
	function Design() {
		const [draft, setDraft] = useState(config.data);
		const [busy, setBusy] = useState(false);
		const [notice, setNotice] = useState(null);
		const update = (group, key, value) =>
			setDraft((old) => ({ ...old, [group]: { ...old[group], [key]: value } }));
		async function save() {
			setBusy(true);
			setNotice(null);
			try {
				const current = await wp.apiFetch({
					path: '/wp/v2/global-styles/' + config.id + '?context=edit'
				});
				const settings = current.settings || {};
				const palette = [
					...(Array.isArray(settings.color?.palette)
						? settings.color.palette
						: settings.color?.palette?.custom || [])
				];
				Object.entries(draft.colors).forEach(([slug, color]) => {
					const value = { slug, color, name: slug.replace(/-/g, ' ') };
					const index = palette.findIndex((x) => x.slug === slug);
					if (index < 0) palette.push(value);
					else palette[index] = { ...palette[index], ...value };
				});
				await wp.apiFetch({
					path: '/wp/v2/global-styles/' + config.id,
					method: 'POST',
					data: {
						settings: {
							...settings,
							color: { ...settings.color, palette },
							custom: { ...settings.custom, kb: draft.metrics }
						},
						styles: {
							...current.styles,
							color: {
								...current.styles?.color,
								background: 'var:preset|color|background',
								text: 'var:preset|color|foreground'
							},
							typography: {
								...current.styles?.typography,
								fontFamily: draft.fonts.body,
								fontSize: draft.metrics.bodySize + 'px'
							},
							elements: {
								...current.styles?.elements,
								link: {
									...current.styles?.elements?.link,
									color: {
										...current.styles?.elements?.link?.color,
										text: 'var:preset|color|primary'
									}
								},
								heading: {
									...current.styles?.elements?.heading,
									typography: {
										...current.styles?.elements?.heading?.typography,
										fontFamily: draft.fonts.heading,
										fontSize: draft.metrics.headingSize + 'px'
									}
								}
							}
						}
					}
				});
				setNotice({
					status: 'success',
					text: 'Design saved. Reload open homepage editors to use the new settings.'
				});
			} catch (error) {
				setNotice({ status: 'error', text: error.message || 'Could not save the design.' });
			} finally {
				setBusy(false);
			}
		}
		return el(
			'div',
			{ style: { maxWidth: '760px' } },
			el(
				'p',
				null,
				el(Button, { variant: 'secondary', href: config.stylesUrl }, 'Styles & Font Library'),
				' ',
				el(Button, { variant: 'tertiary', href: config.homepageUrl }, 'Edit homepage')
			),
			notice &&
				el(
					Notice,
					{ status: notice.status, isDismissible: true, onRemove: () => setNotice(null) },
					notice.text
				),
			el(
				PanelBody,
				{ title: 'Colors', initialOpen: true },
				el(
					'div',
					{
						style: {
							display: 'grid',
							gridTemplateColumns: 'repeat(auto-fit,minmax(200px,1fr))',
							gap: 8
						}
					},
					Object.entries(draft.colors).map(([slug, color]) =>
						el(Dropdown, {
							key: slug,
							renderToggle: ({ isOpen, onToggle }) =>
								el(
									Button,
									{
										variant: 'secondary',
										onClick: onToggle,
										'aria-expanded': isOpen,
										style: { width: '100%', justifyContent: 'start', gap: 10 }
									},
									el('span', {
										style: {
											width: 20,
											height: 20,
											background: color,
											border: '1px solid #949494',
											borderRadius: 3
										}
									}),
									slug.replace(/-/g, ' ')
								),
							renderContent: () =>
								el(ColorPicker, {
									color,
									enableAlpha: false,
									onChange: (value) => update('colors', slug, value)
								})
						})
					)
				)
			),
			el(
				PanelBody,
				{ title: 'Typography', initialOpen: false },
				el(Choice, {
					label: 'Body font',
					value: draft.fonts.body,
					options: config.data.fontOptions,
					onChange: (value) => update('fonts', 'body', value)
				}),
				el(Choice, {
					label: 'Heading font',
					value: draft.fonts.heading,
					options: config.data.fontOptions,
					onChange: (value) => update('fonts', 'heading', value)
				}),
				el('p', null, 'Install fonts in the Font Library, then reload this page.'),
				el(RangeControl, {
					label: 'Body size',
					value: draft.metrics.bodySize,
					min: 14,
					max: 22,
					onChange: (value) => update('metrics', 'bodySize', value)
				}),
				el(RangeControl, {
					label: 'Collection headings',
					value: draft.metrics.headingSize,
					min: 20,
					max: 48,
					onChange: (value) => update('metrics', 'headingSize', value)
				})
			),
			el(
				PanelBody,
				{ title: 'Spacing & shape', initialOpen: false },
				...[
					['radius', 'Corner radius', 0, 32],
					['gap', 'Item gap', 8, 48],
					['sectionPadding', 'Section spacing', 16, 96]
				].map(([key, label, min, max]) =>
					el(RangeControl, {
						key,
						label,
						value: draft.metrics[key],
						min,
						max,
						onChange: (value) => update('metrics', key, value)
					})
				),
				el(Choice, {
					label: 'Card shadow',
					value: draft.metrics.shadow,
					options: [
						{ value: 'none', label: 'None' },
						{ value: 'soft', label: 'Soft' },
						{ value: 'raised', label: 'Raised' }
					],
					onChange: (value) => update('metrics', 'shadow', value)
				})
			),
			el(
				'p',
				null,
				el(
					Button,
					{ variant: 'primary', disabled: busy, onClick: save },
					busy ? el(Spinner) : 'Save design'
				),
				' ',
				el(
					Button,
					{
						variant: 'tertiary',
						disabled: busy,
						onClick: () => {
							setDraft({
								...config.data,
								colors: Object.fromEntries(
									config.defaults.settings.color.palette.map((p) => [p.slug, p.color])
								),
								fonts: { body: 'josefin-sans, sans-serif', heading: 'bodoni-std, serif' },
								metrics: config.defaults.settings.custom.kb
							});
							setNotice({ status: 'info', text: 'Defaults loaded. Save to apply.' });
						}
					},
					'Reset to defaults'
				)
			)
		);
	}
	wp.element.createRoot(document.getElementById('kb-design')).render(el(Design));
})(window.wp);
