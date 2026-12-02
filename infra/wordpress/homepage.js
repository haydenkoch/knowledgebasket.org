(function (wp) {
	'use strict';
	const { createElement: el, Fragment, useEffect, useState } = wp.element;
	const { InspectorControls, BlockControls, useBlockProps } = wp.blockEditor;
	const {
		PanelBody,
		TextControl,
		ToggleControl,
		RangeControl,
		Button,
		ComboboxControl,
		ToolbarGroup,
		ToolbarButton,
		Notice
	} = wp.components;

	const { ChoiceControl, HeroSettings, SearchSettings } = window.kbHomepageControls;

	function OrganizationPicker({ value, onChange }) {
		const [query, setQuery] = useState('');
		const [options, setOptions] = useState([]);
		const [failed, setFailed] = useState(false);
		useEffect(() => {
			const controller = new AbortController();
			const timer = setTimeout(async () => {
				try {
					const path = '/kb/v1/content/organizations?per_page=20&q=' + encodeURIComponent(query);
					const results = await wp.apiFetch({ path, signal: controller.signal });
					let rows = results.items;
					if (value && !rows.some((row) => row.id === value)) {
						const selected = await wp.apiFetch({
							path: '/kb/v1/content/organizations?id=' + encodeURIComponent(value),
							signal: controller.signal
						});
						rows = rows.concat(selected.items);
					}
					if (!controller.signal.aborted) {
						setOptions(rows.map((row) => ({ value: row.id, label: row.name })));
						setFailed(false);
					}
				} catch (error) {
					if (!controller.signal.aborted) setFailed(true);
				}
			}, 200);
			return () => {
				clearTimeout(timer);
				controller.abort();
			};
		}, [query, value]);
		return el(
			Fragment,
			null,
			el(ComboboxControl, {
				label: 'Public organization',
				value: value || null,
				options,
				onChange: (next) => onChange(next || ''),
				onFilterValueChange: setQuery,
				help: 'Search by name. A withdrawn or hidden organization will disappear from the public homepage.'
			}),
			failed &&
				el(
					Notice,
					{ status: 'error', isDismissible: false },
					'The directory could not be loaded. Try searching again.'
				)
		);
	}

	function HomepageBlock({ attributes: a, setAttributes, name, clientId }) {
		const [refresh, setRefresh] = useState(0);
		const kind = name.replace('kb/homepage-', '');
		const hero = kind === 'hero';
		const feed = kind === 'events' || kind === 'funding';
		const hasSearch = wp.data.useSelect(
			(select) =>
				select('core/block-editor')
					.getBlocks()
					.some((block) => block.name === 'kb/homepage-search'),
			[]
		);
		const showLegacySearch = hero && a.searchMode === 'attached' && !hasSearch;
		const props = useBlockProps({
			className: 'kb-homepage-editor kb-homepage-' + kind,
			style: window.kbHomepageCollection.tokens()
		});
		return el(
			Fragment,
			null,
			el(
				BlockControls,
				null,
				el(
					ToolbarGroup,
					null,
					el(ToolbarButton, {
						icon: 'list-view',
						label: 'Reorder sections',
						onClick: () => wp.data.dispatch('core/editor').setIsListViewOpened(true)
					}),
					feed &&
						el(ToolbarButton, {
							icon: 'screenoptions',
							label: 'Convert to flexible Collection',
							onClick: () =>
								wp.data.dispatch('core/block-editor').replaceBlock(
									clientId,
									wp.blocks.createBlock('kb/homepage-collection', {
										heading: a.heading,
										description: a.description,
										mode: 'auto',
										kinds: [kind],
										query: a.searchQuery,
										limit: a.limit,
										featuredOnly: a.featuredOnly,
										futureOnly: a.futureOnly,
										layout: a.layout === 'list' ? 'rows' : 'grid',
										columns: 4
									})
								)
						}),
					(feed || kind === 'organization') &&
						el(ToolbarButton, {
							icon: 'update',
							label: 'Refresh listings',
							onClick: () => setRefresh((value) => value + 1)
						})
				)
			),
			el(
				InspectorControls,
				null,
				hero && el(HeroSettings, { attributes: a, setAttributes, clientId }),
				kind === 'search' && el(SearchSettings, { attributes: a, setAttributes }),
				(feed || kind === 'organization') &&
					el(
						PanelBody,
						{ title: 'Section settings', initialOpen: true },
						feed &&
							el(
								Fragment,
								null,
								el(RangeControl, {
									label: 'Number of listings',
									value: a.limit,
									min: 1,
									max: 12,
									onChange: (limit) => setAttributes({ limit })
								}),
								el(ChoiceControl, {
									label: 'Layout',
									value: a.layout,
									options: [
										{ label: 'Cards', value: 'cards' },
										{ label: 'List', value: 'list' }
									],
									onChange: (layout) => setAttributes({ layout })
								}),
								el(TextControl, {
									label: 'Search within listings',
									value: a.searchQuery,
									onChange: (searchQuery) => setAttributes({ searchQuery }),
									help: 'Leave blank to include all matching listings.'
								}),
								el(ToggleControl, {
									label:
										kind === 'events'
											? 'Upcoming and ongoing only'
											: 'Open or undated deadlines only',
									checked: a.futureOnly,
									onChange: (futureOnly) => setAttributes({ futureOnly })
								}),
								el(ToggleControl, {
									label: 'Featured listings only',
									checked: a.featuredOnly,
									onChange: (featuredOnly) => setAttributes({ featuredOnly })
								})
							),
						kind === 'organization' &&
							el(OrganizationPicker, {
								value: a.organizationId,
								onChange: (organizationId) => setAttributes({ organizationId })
							})
					)
			),
			el(
				'div',
				props,
				el(window.kbHomepageViews.Section, {
					kind,
					attributes: a,
					setAttributes,
					refresh,
					showLegacySearch
				})
			)
		);
	}

	window.kbHomepage.blocks.forEach((definition) => {
		wp.blocks.registerBlockType(definition.name, {
			...definition,
			edit: (props) =>
				definition.name === 'kb/homepage-collection'
					? el(window.kbHomepageCollection.CollectionBlock, props)
					: definition.name === 'kb/homepage-item'
						? el(window.kbHomepageCollection.ItemBlock, props)
						: el(HomepageBlock, { ...props, name: definition.name }),
			save: () =>
				definition.name === 'kb/homepage-collection' ? el(wp.blockEditor.InnerBlocks.Content) : null
		});
	});

	function HomepagePreview() {
		const postType = wp.data.useSelect((select) => select('core/editor').getCurrentPostType(), []);
		const [busy, setBusy] = useState(false);
		const [failed, setFailed] = useState(false);
		useEffect(() => {
			if (postType === 'kb_homepage') wp.data.dispatch('core/editor').setIsListViewOpened(true);
		}, [postType]);
		if (postType !== 'kb_homepage') return null;
		return el(
			wp.editor.PluginDocumentSettingPanel,
			{ name: 'kb-homepage-preview', title: 'Homepage editing', initialOpen: true },
			el(
				'p',
				null,
				'Click a heading to edit it. Drag sections in List View or use the block mover arrows. Keep the hero first. Select a section to adjust its settings.'
			),
			el(
				Button,
				{
					variant: 'tertiary',
					icon: 'list-view',
					onClick: () => wp.data.dispatch('core/editor').setIsListViewOpened(true)
				},
				'Reorder sections'
			),
			el(
				'p',
				null,
				'Preview saves your draft and opens the full page. Publish applies it to the homepage.'
			),
			el(
				Button,
				{
					variant: 'secondary',
					disabled: busy,
					onClick: async () => {
						const preview = window.open('about:blank', '_blank');
						if (preview) preview.opener = null;
						setBusy(true);
						setFailed(false);
						try {
							await wp.data.dispatch('core/editor').savePost({ isAutosave: true });
							if (!wp.data.select('core/editor').didPostSaveRequestSucceed())
								throw new Error('Save failed');
							if (preview) preview.location.href = window.kbHomepage.previewUrl;
							else window.location.href = window.kbHomepage.previewUrl;
						} catch (error) {
							if (preview) preview.close();
							setFailed(true);
						} finally {
							setBusy(false);
						}
					}
				},
				busy ? 'Saving preview…' : 'Preview homepage'
			),
			failed &&
				el(
					Notice,
					{ status: 'error', isDismissible: false },
					'Preview could not be saved. Resolve the editor errors and try again.'
				)
		);
	}
	wp.plugins.registerPlugin('kb-homepage-preview', { render: HomepagePreview });
})(window.wp);
