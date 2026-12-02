(function (wp) {
	'use strict';
	const { createElement: el, Fragment, useState, useEffect, useLayoutEffect, useRef } = wp.element;
	const { InspectorControls, InnerBlocks, useBlockProps } = wp.blockEditor;
	const {
		PanelBody,
		TextControl,
		TextareaControl,
		ToggleControl,
		RangeControl,
		Button,
		Modal,
		SearchControl,
		Notice,
		Spinner,
		FormTokenField,
		FocalPointPicker
	} = wp.components;
	const { ChoiceControl } = window.kbHomepageControls;
	const labels = { events: 'Events', jobs: 'Jobs', funding: 'Funding' };
	const tokens = () =>
		Object.fromEntries(
			window.kbHomepageSvelte
				.designDeclarations(window.kbHomepage.design)
				.split(';')
				.filter(Boolean)
				.map((pair) => {
					const colon = pair.indexOf(':');
					return [pair.slice(0, colon), pair.slice(colon + 1)];
				})
		);
	function useCollection(attributes, references) {
		const [state, setState] = useState({ items: [], busy: true, error: false, unavailable: 0 });
		const key = JSON.stringify({ attributes, references });
		useEffect(() => {
			const controller = new AbortController();
			setState((old) => ({ ...old, busy: true, error: false }));
			const timer = setTimeout(
				() =>
					wp
						.apiFetch({
							path: '/kb/v1/homepage/collection',
							method: 'POST',
							data: JSON.parse(key),
							signal: controller.signal
						})
						.then((result) => {
							const items = window.kbHomepageSvelte.decodeCollectionItems(result.items);
							if (!items) throw new Error('Invalid collection response.');
							if (!controller.signal.aborted)
								setState({ ...result, items, busy: false, error: false });
						})
						.catch(() => {
							if (!controller.signal.aborted)
								setState({ items: [], busy: false, error: true, unavailable: 0 });
						}),
				150
			);
			return () => {
				clearTimeout(timer);
				controller.abort();
			};
		}, [key]);
		return state;
	}
	function SharedPreview({ attributes, items }) {
		const target = useRef(null),
			view = useRef(null);
		useLayoutEffect(() => {
			view.current = window.kbHomepageSvelte.mountCollection(target.current, {
				attributes,
				items,
				editing: true,
				assetBaseUrl: window.kbHomepage.assetBaseUrl
			});
			return () => {
				const current = view.current;
				view.current = null;
				queueMicrotask(() => current.destroy());
			};
		}, []);
		useLayoutEffect(() => {
			view.current?.update({ attributes, items });
		}, [attributes, items]);
		return el('div', { ref: target });
	}
	function Picker({ clientId, references, onClose }) {
		const [kind, setKind] = useState('events'),
			[query, setQuery] = useState(''),
			[page, setPage] = useState(1);
		const [state, setState] = useState({ items: [], busy: true, hasMore: false, error: false });
		useEffect(() => {
			const controller = new AbortController();
			setState((old) => ({ ...old, busy: true, error: false }));
			const timer = setTimeout(
				() =>
					wp
						.apiFetch({
							path:
								'/kb/v1/homepage/picker?kind=' +
								kind +
								'&page=' +
								page +
								'&q=' +
								encodeURIComponent(query),
							signal: controller.signal
						})
						.then((result) => {
							const items = window.kbHomepageSvelte.decodeCollectionItems(result.items);
							if (!items) throw new Error('Invalid picker response.');
							if (!controller.signal.aborted)
								setState({ ...result, items, busy: false, error: false });
						})
						.catch(() => {
							if (!controller.signal.aborted) setState({ items: [], busy: false, error: true });
						}),
				200
			);
			return () => {
				clearTimeout(timer);
				controller.abort();
			};
		}, [kind, query, page]);
		function add(item) {
			const current = wp.data.select('core/block-editor').getBlocks(clientId);
			if (current.length >= 12 || current.some((block) => block.attributes.recordId === item.id))
				return;
			wp.data
				.dispatch('core/block-editor')
				.insertBlocks(
					wp.blocks.createBlock('kb/homepage-item', { kind: item.kind, recordId: item.id }),
					current.length,
					clientId,
					false
				);
		}
		return el(
			Modal,
			{
				title: 'Choose listings',
				onRequestClose: onClose,
				style: { maxWidth: 680, width: '100%' }
			},
			el(ChoiceControl, {
				label: 'Type',
				value: kind,
				options: Object.entries(labels).map(([value, label]) => ({ value, label })),
				onChange: (value) => {
					setKind(value);
					setPage(1);
				}
			}),
			el(SearchControl, {
				label: 'Search listings',
				value: query,
				onChange: (value) => {
					setQuery(value.slice(0, 200));
					setPage(1);
				}
			}),
			el('p', null, references.length + ' of 12 selected'),
			state.busy
				? el(Spinner)
				: state.error
					? el(
							Notice,
							{ status: 'error', isDismissible: false },
							'Could not load listings. Change the search to try again.'
						)
					: el(
							'div',
							{ className: 'kb-picker-results' },
							state.items.length
								? state.items.map((item) => {
										const selected = references.some((ref) => ref.recordId === item.id);
										return el(
											Button,
											{
												key: item.id,
												variant: 'secondary',
												disabled: selected || references.length >= 12,
												onClick: () => add(item),
												className: 'kb-picker-item'
											},
											item.title,
											el(
												'small',
												null,
												(selected ? 'Added · ' : '') +
													(item.organization || labels[item.kind]) +
													(item.date ? ' · ' + item.date : '')
											)
										);
									})
								: el('p', null, 'No public listings found.')
						),
			el(
				'div',
				{ className: 'kb-picker-pagination' },
				el(
					Button,
					{
						variant: 'secondary',
						disabled: page === 1 || state.busy,
						onClick: () => setPage(page - 1)
					},
					'Previous'
				),
				el('span', null, 'Page ' + page),
				el(
					Button,
					{
						variant: 'secondary',
						disabled: !state.hasMore || state.busy,
						onClick: () => setPage(page + 1)
					},
					'Next'
				),
				el(Button, { variant: 'primary', onClick: onClose }, 'Done')
			)
		);
	}
	function CollectionSettings({ a, setAttributes, items }) {
		return el(
			Fragment,
			null,
			el(
				PanelBody,
				{ title: 'Content', initialOpen: true },
				el(TextControl, {
					label: 'Heading',
					value: a.heading,
					onChange: (heading) => setAttributes({ heading })
				}),
				el(TextareaControl, {
					label: 'Description',
					rows: 2,
					value: a.description,
					onChange: (description) => setAttributes({ description })
				}),
				el(ChoiceControl, {
					label: 'Source',
					value: a.mode,
					options: [
						{ value: 'auto', label: 'Automatic' },
						{ value: 'manual', label: 'Handpicked' },
						{ value: 'hybrid', label: 'Pinned + automatic' }
					],
					onChange: (mode) => setAttributes({ mode })
				}),
				a.mode !== 'manual' &&
					el(
						Fragment,
						null,
						el(FormTokenField, {
							label: 'Content types',
							value: a.kinds.map((kind) => labels[kind]),
							suggestions: Object.values(labels),
							__experimentalExpandOnFocus: true,
							__experimentalValidateInput: (label) => Object.values(labels).includes(label),
							onChange: (values) =>
								setAttributes({
									kinds: [
										...new Set(
											values
												.map((label) => Object.keys(labels).find((key) => labels[key] === label))
												.filter(Boolean)
										)
									]
								})
						}),
						el(TextControl, {
							label: 'Search filter',
							value: a.query,
							onChange: (query) => setAttributes({ query: query.slice(0, 200) })
						}),
						el(ChoiceControl, {
							label: 'Order',
							value: a.sort,
							options: [
								{ value: 'soonest', label: 'Soonest first' },
								{ value: 'newest', label: 'Newest first' },
								{ value: 'title', label: 'Title A–Z' }
							],
							onChange: (sort) => setAttributes({ sort })
						}),
						el(ToggleControl, {
							label: a.mode === 'hybrid' ? 'Automatic: featured only' : 'Featured only',
							checked: a.featuredOnly,
							onChange: (featuredOnly) => setAttributes({ featuredOnly })
						})
					),
				el(RangeControl, {
					label: 'Maximum items',
					value: a.limit,
					min: 1,
					max: 12,
					onChange: (limit) => setAttributes({ limit })
				}),
				el(ToggleControl, {
					label: 'Hide expired listings',
					checked: a.futureOnly,
					onChange: (futureOnly) => setAttributes({ futureOnly }),
					help: a.mode === 'manual' ? 'Also applies to handpicked items.' : undefined
				})
			),
			el(
				PanelBody,
				{ title: 'Layout', initialOpen: false },
				el(ChoiceControl, {
					label: 'Layout',
					value: a.layout,
					options: [
						{ value: 'grid', label: 'Grid' },
						{ value: 'rows', label: 'Compact rows' },
						{ value: 'featured', label: 'Featured lead' },
						{ value: 'split', label: 'Image + text' },
						{ value: 'tiles', label: 'Image tiles' }
					],
					onChange: (layout) => setAttributes({ layout })
				}),
				['grid', 'featured', 'tiles'].includes(a.layout) &&
					el(RangeControl, {
						label: 'Columns',
						min: 1,
						max: 4,
						value: a.columns,
						onChange: (columns) => setAttributes({ columns })
					}),
				...[
					['showImage', 'Images'],
					['showExcerpt', 'Excerpt'],
					['showDate', 'Date or deadline'],
					['showOrganization', 'Organization']
				].map(([key, label]) =>
					el(ToggleControl, {
						key,
						label,
						checked: a[key],
						onChange: (value) => setAttributes({ [key]: value })
					})
				)
			),
			el(
				PanelBody,
				{ title: 'Style', initialOpen: false },
				el(ChoiceControl, {
					label: 'Background',
					value: a.tone,
					options: [
						{ value: 'plain', label: 'Page' },
						{ value: 'muted', label: 'Muted' },
						{ value: 'brand', label: 'Brand' }
					],
					onChange: (tone) => setAttributes({ tone })
				}),
				el(ChoiceControl, {
					label: 'Density',
					value: a.density,
					options: [
						{ value: 'compact', label: 'Compact' },
						{ value: 'comfortable', label: 'Comfortable' },
						{ value: 'spacious', label: 'Spacious' }
					],
					onChange: (density) => setAttributes({ density })
				}),
				a.showImage &&
					items.find((item) => item.imageUrl) &&
					el(FocalPointPicker, {
						label: 'Image focal point',
						url: window.kbHomepageSvelte.collectionImage(
							items.find((item) => item.imageUrl).imageUrl,
							window.kbHomepage.assetBaseUrl
						),
						value: { x: a.imagePositionX, y: a.imagePositionY },
						onChange: (point) => setAttributes({ imagePositionX: point.x, imagePositionY: point.y })
					}),
				el(
					Button,
					{ variant: 'link', href: window.kbHomepage.designUrl, target: '_blank' },
					'Global colors & fonts'
				)
			)
		);
	}
	function CollectionBlock({ attributes: a, setAttributes, clientId }) {
		const [picker, setPicker] = useState(false);
		const children = wp.data.useSelect(
			(select) => select('core/block-editor').getBlocks(clientId),
			[clientId]
		);
		const references = children.map((child) => ({
			kind: child.attributes.kind,
			recordId: child.attributes.recordId
		}));
		const state = useCollection(a, references);
		const props = useBlockProps({
			className: 'kb-homepage-editor kb-homepage-collection',
			style: tokens()
		});
		return el(
			Fragment,
			null,
			el(InspectorControls, null, el(CollectionSettings, { a, setAttributes, items: state.items })),
			el(
				'div',
				props,
				el(SharedPreview, { attributes: a, items: state.items }),
				state.busy &&
					el(
						'div',
						{ className: 'kb-collection-status', 'aria-live': 'polite' },
						el(Spinner),
						'Loading listings…'
					),
				state.error &&
					el(
						Notice,
						{ status: 'error', isDismissible: false },
						'Could not load this collection. Adjust a setting to try again.'
					),
				!state.busy &&
					!state.error &&
					!state.items.length &&
					el(
						Notice,
						{ status: 'info', isDismissible: false },
						'No matching public listings. Empty collections are hidden on the website.'
					),
				state.unavailable > 0 &&
					el(
						Notice,
						{ status: 'warning', isDismissible: false },
						state.unavailable + ' selected listing(s) are hidden, removed or expired.'
					),
				references.length > a.limit &&
					el(
						Notice,
						{ status: 'info', isDismissible: false },
						'Only the first ' + a.limit + ' available selections will be shown.'
					),
				el(
					'div',
					{ className: 'kb-curated-items', hidden: a.mode === 'auto' },
					el(
						'div',
						{ className: 'kb-curated-toolbar' },
						el('strong', null, a.mode === 'hybrid' ? 'Pinned items' : 'Selected items'),
						el(
							Button,
							{
								variant: 'secondary',
								disabled: references.length >= 12,
								onClick: () => setPicker(true)
							},
							'Choose listings'
						),
						el(
							Button,
							{
								variant: 'tertiary',
								icon: 'list-view',
								onClick: () => wp.data.dispatch('core/editor').setIsListViewOpened(true)
							},
							'Reorder'
						)
					),
					el(InnerBlocks, {
						allowedBlocks: ['kb/homepage-item'],
						renderAppender: false,
						orientation: 'vertical'
					}),
					!references.length &&
						el('p', null, 'Choose listings, then drag them in List View to set their order.')
				)
			),
			picker && el(Picker, { clientId, references, onClose: () => setPicker(false) })
		);
	}
	function ItemBlock({ attributes, clientId }) {
		const state = useCollection({ mode: 'manual', limit: 1, futureOnly: false }, [attributes]);
		const props = useBlockProps({ className: 'kb-curated-item' });
		return el(
			'div',
			props,
			el('span', null, state.busy ? 'Loading…' : state.items[0]?.title || 'Listing unavailable'),
			el('small', null, labels[attributes.kind]),
			el(
				Button,
				{
					icon: 'no-alt',
					label: 'Remove listing',
					onClick: () => wp.data.dispatch('core/block-editor').removeBlock(clientId)
				},
				null
			)
		);
	}
	window.kbHomepageCollection = { CollectionBlock, ItemBlock, tokens };
})(window.wp);
