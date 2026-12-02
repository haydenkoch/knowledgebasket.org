(function (wp) {
	'use strict';
	const {
		createElement: el,
		createPortal,
		Fragment,
		useEffect,
		useLayoutEffect,
		useRef,
		useState
	} = wp.element;
	const { RichText, MediaUpload, MediaUploadCheck } = wp.blockEditor;
	const { Button, Spinner, Notice } = wp.components;
	const landscapes = [
		'carson-pass-2-winnemucca-lk-2',
		'easter-sierra-winter-2014-11',
		'eastern-sierra-summer-2012-3123-edit',
		'kiva-beach-sunset-9',
		'mt-muir-from-trail-crest-6539',
		'sierra-fall-8937',
		'tahoe-summer-2013-8533',
		'tunnel-view-5282',
		'tunnel-view-edit-2',
		'volcanic-tablelands-spring-2014-1',
		'yosemite-may-2015-4010',
		'yosemite-spring-2016-1'
	];
	const landscape = (index) =>
		window.kbHomepage.assetBaseUrl +
		'/placeholders/landscapes/960/' +
		landscapes[index % landscapes.length] +
		'.webp';
	function mediaUrl(value) {
		if (!value) return '';
		try {
			const url = new URL(value, window.kbHomepage.frontendUrl);
			if (!['http:', 'https:'].includes(url.protocol)) return '';
			if (
				(url.hostname === 'localhost' ||
					url.hostname === '127.0.0.1' ||
					url.hostname.endsWith('.local')) &&
				url.pathname.startsWith('/kb-uploads/')
			) {
				return window.kbHomepage.assetBaseUrl + url.pathname.slice('/kb-uploads'.length);
			}
			return url.href;
		} catch {
			return '';
		}
	}
	function text(html) {
		const document = new DOMParser().parseFromString(html || '', 'text/html');
		return document.body.textContent || '';
	}
	function date(value) {
		const parsed = new Date(value);
		return value && Number.isFinite(parsed.getTime())
			? parsed.toLocaleDateString('en-US', {
					month: 'short',
					day: 'numeric',
					year: 'numeric',
					timeZone: 'America/Los_Angeles'
				})
			: '';
	}
	function Image({ src, fallback, className = '', alt = '' }) {
		const [failed, setFailed] = useState(false);
		const [fallbackFailed, setFallbackFailed] = useState(false);
		useEffect(() => {
			setFailed(false);
			setFallbackFailed(false);
		}, [src, fallback]);
		const original = mediaUrl(src);
		const resolved = failed || !original ? fallback : original;
		return el(
			Fragment,
			null,
			resolved &&
				!fallbackFailed &&
				el('img', {
					src: resolved,
					alt,
					className,
					draggable: false,
					onError: () => (original && !failed ? setFailed(true) : setFallbackFailed(true))
				}),
			(failed || fallbackFailed) &&
				el('span', { className: 'kb-image-warning', role: 'status' }, 'Image unavailable')
		);
	}
	const requests = new Map();
	function useRecords(kind, id, refresh) {
		const [state, setState] = useState({ loading: true, rows: [], failed: false });
		useEffect(() => {
			let active = true;
			if (!kind) {
				setState({ loading: false, rows: [], failed: false });
				return;
			}
			const key = [kind, id || '', refresh].join(':');
			setState({ loading: true, rows: [], failed: false });
			if (!requests.has(key))
				requests.set(
					key,
					(async () => {
						const rows = [];
						let pages = 1;
						for (let page = 1; page <= pages; page++) {
							const result = await wp.apiFetch({
								path:
									'/kb/v1/content/' +
									kind +
									'?per_page=100&page=' +
									page +
									(id ? '&id=' + encodeURIComponent(id) : '')
							});
							if (
								!Array.isArray(result.items) ||
								!Number.isInteger(result.pages) ||
								result.pages > 100
							)
								throw new Error('Invalid collection');
							pages = result.pages;
							rows.push(...result.items);
						}
						return rows;
					})()
				);
			requests
				.get(key)
				.then((rows) => {
					if (active) setState({ loading: false, rows, failed: false });
				})
				.catch(() => {
					requests.delete(key);
					if (active) setState({ loading: false, rows: [], failed: true });
				});
			return () => {
				active = false;
			};
		}, [kind, id, refresh]);
		return state;
	}
	function Hero({ attributes: a, setAttributes, showLegacySearch }) {
		const host = useRef(null);
		const instance = useRef(null);
		const [targets, setTargets] = useState({});
		const [counts, setCounts] = useState(null);
		const [countsFailed, setCountsFailed] = useState(false);
		const [mountFailed, setMountFailed] = useState(false);
		useLayoutEffect(() => {
			// Each mount owns a child, including React Strict Mode's temporary mount.
			const target = host.current.ownerDocument.createElement('div');
			host.current.appendChild(target);
			let mounted;
			try {
				mounted = window.kbHomepageSvelte.mountHero(target, {
					attributes: a,
					counts,
					assetBaseUrl: window.kbHomepage.assetBaseUrl
				});
				instance.current = mounted;
				setTargets(
					Object.fromEntries(
						Array.from(target.querySelectorAll('[data-kb-hero-field]')).map((node) => [
							node.dataset.kbHeroField,
							node
						])
					)
				);
			} catch (error) {
				setMountFailed(true);
			}
			return () => {
				instance.current = null;
				// Let React remove its portals before Svelte removes their host elements.
				queueMicrotask(() => {
					if (mounted) mounted.destroy();
					target.remove();
				});
			};
		}, []);
		useLayoutEffect(() => {
			instance.current?.update({ attributes: a, counts });
		}, [a, counts]);
		useEffect(() => {
			if (!a.showStats) return;
			const controller = new AbortController();
			setCountsFailed(false);
			Promise.all(
				['events', 'funding', 'jobs', 'redpages', 'toolbox'].map(async (kind) => {
					const result = await wp.apiFetch({
						path: '/kb/v1/content/' + kind + '?per_page=1',
						signal: controller.signal
					});
					if (!Number.isInteger(result.total) || result.total < 0) throw new Error('Invalid count');
					return [kind, result.total];
				})
			)
				.then((values) => {
					if (!controller.signal.aborted) setCounts(Object.fromEntries(values));
				})
				.catch(() => {
					if (!controller.signal.aborted) setCountsFailed(true);
				});
			return () => controller.abort();
		}, [a.showStats]);
		const fields = [
			['eyebrow', 'p', 'kb-shared-eyebrow', 'Eyebrow'],
			['title', 'h1', 'kb-shared-title', 'Homepage heading'],
			['description', 'p', 'kb-shared-description', 'Introduce the site']
		];
		return el(
			Fragment,
			null,
			el(
				'div',
				{ className: 'kb-svelte-hero' },
				el('div', { ref: host }),
				fields.map(
					([field, tagName, className, placeholder]) =>
						targets[field] &&
						createPortal(
							el(RichText, {
								tagName,
								className,
								placeholder,
								'aria-label': placeholder,
								value: (a[field] || '')
									.replace(/&/g, '&amp;')
									.replace(/</g, '&lt;')
									.replace(/>/g, '&gt;'),
								allowedFormats: [],
								disableLineBreaks: true,
								onChange: (value) => setAttributes({ [field]: text(value) })
							}),
							targets[field],
							field
						)
				),
				el(
					'div',
					{ className: 'kb-hero-image-action' },
					el(
						MediaUploadCheck,
						null,
						el(MediaUpload, {
							allowedTypes: ['image'],
							onSelect: (image) => setAttributes({ imageUrl: image.url }),
							render: ({ open }) =>
								el(
									Button,
									{ variant: 'secondary', icon: 'format-image', onClick: open },
									a.imageUrl ? 'Replace image' : 'Choose image'
								)
						})
					)
				)
			),
			mountFailed &&
				el(
					Notice,
					{ status: 'error', isDismissible: false },
					'The hero preview could not load. You can still edit the text in Section settings.'
				),
			countsFailed &&
				el(
					Notice,
					{ status: 'warning', isDismissible: false },
					'Content counts could not load. Hide and show content counts to try again.'
				),
			showLegacySearch && el(Search, {})
		);
	}
	function Search({ attributes }) {
		const definition = window.kbHomepage.blocks.find(
			(block) => block.name === 'kb/homepage-search'
		);
		const defaults = Object.fromEntries(
			Object.entries(definition.attributes).map(([key, schema]) => [key, schema.default])
		);
		const a = attributes || defaults;
		return el(
			'div',
			{ className: 'kb-search-preview', 'data-background': a.background },
			el(
				'div',
				{
					className: 'kb-search-preview-inner',
					style: { maxWidth: { compact: 560, standard: 720, wide: 960 }[a.width] }
				},
				a.heading && el('h2', { className: 'kb-search-preview-heading' }, a.heading),
				el(
					'div',
					{ className: 'kb-search-field', 'aria-label': 'Search preview' },
					el('span', { className: 'kb-search-scope' }, 'All resources⌄'),
					el('span', null, a.placeholder || defaults.placeholder),
					el('span', { className: 'kb-search-submit', 'aria-hidden': true }, '›')
				),
				a.description && el('p', null, a.description)
			)
		);
	}

	function Card({ row, kind, index }) {
		const funding = kind === 'funding';
		const image = mediaUrl(row.imageUrl);
		return el(
			'article',
			{ className: 'kb-preview-card kb-preview-' + kind },
			el(
				'div',
				{ className: 'kb-card-media' },
				funding &&
					image &&
					el('div', {
						className: 'kb-card-blur',
						style: { backgroundImage: 'url(' + JSON.stringify(image) + ')' }
					}),
				image || funding
					? el(Image, {
							src: image,
							fallback: landscape(index),
							className: funding && image ? 'kb-card-logo' : 'kb-card-photo'
						})
					: el('span', {
							className: 'dashicons dashicons-calendar-alt kb-card-placeholder',
							'aria-hidden': true
						}),
				el(
					'span',
					{ className: 'kb-card-date' },
					funding ? (row.applicationStatus || '').replaceAll('_', ' ') : date(row.startDate)
				)
			),
			el(
				'div',
				{ className: 'kb-card-copy' },
				(row.type || row.fundingType) &&
					el(
						'span',
						{ className: 'kb-card-tag' },
						(row.type || row.fundingType).replaceAll('_', ' ')
					),
				el('h3', null, row.title),
				el(
					'p',
					{ className: 'kb-card-meta' },
					funding ? row.amountDescription : row.location || row.region
				),
				el('p', { className: 'kb-card-meta' }, funding ? row.funderName : row.organizationName),
				funding &&
					row.deadline &&
					el('p', { className: 'kb-card-meta' }, 'Deadline: ' + date(row.deadline)),
				el('p', { className: 'kb-card-description' }, text(row.description)),
				el('span', { className: 'kb-card-cta' }, funding ? 'View Opportunity' : 'View event')
			)
		);
	}
	function EventRow({ row }) {
		return el(
			'article',
			{ className: 'kb-event-row' },
			el(
				'div',
				{ className: 'kb-event-row-image' },
				row.imageUrl
					? el(Image, { src: row.imageUrl })
					: el('span', { className: 'dashicons dashicons-calendar-alt', 'aria-hidden': true })
			),
			el(
				'div',
				{ className: 'kb-event-row-copy' },
				el(
					'div',
					{ className: 'kb-event-row-meta' },
					el('span', null, date(row.startDate)),
					row.type && el('span', { className: 'kb-card-tag' }, row.type),
					row.region && el('span', { className: 'kb-card-tag' }, row.region)
				),
				el('h3', null, row.title),
				el('p', { className: 'kb-card-meta' }, row.location),
				el('p', { className: 'kb-card-description' }, text(row.description).slice(0, 150))
			)
		);
	}
	function Collection({ kind, attributes: a, refresh }) {
		const { rows, loading, failed } = useRecords(kind, null, refresh);
		if (loading)
			return el(
				'div',
				{ className: 'kb-preview-message', role: 'status' },
				el(Spinner),
				'Loading current listings…'
			);
		if (failed)
			return el(
				Notice,
				{ status: 'warning', isDismissible: false },
				'Could not load listings. Use Refresh listings in the block toolbar.'
			);
		const query = (a.searchQuery || '').trim().toLowerCase();
		const items = rows
			.filter((row) => {
				const end = row.endDate || row.startDate || row.deadline;
				return (
					(!a.featuredOnly || row.featured) &&
					(!a.futureOnly || !end || new Date(end).getTime() >= Date.now()) &&
					(!query || JSON.stringify(row).toLowerCase().includes(query))
				);
			})
			.sort(
				(a, b) =>
					new Date(a.startDate || a.deadline || 0).getTime() -
					new Date(b.startDate || b.deadline || 0).getTime()
			)
			.slice(0, a.limit);
		if (!items.length)
			return el(
				'div',
				{ className: 'kb-preview-message' },
				el('strong', null, 'No matching listings'),
				el(
					'p',
					null,
					'Change the filters in Section settings. This section stays hidden on the public homepage until listings match.'
				)
			);
		return el(
			'div',
			{ className: 'kb-preview-grid kb-layout-' + a.layout },
			items.map((row, index) =>
				el(kind === 'events' && a.layout === 'list' ? EventRow : Card, {
					row,
					kind,
					index,
					key: row.id
				})
			)
		);
	}
	function Organization({ attributes: a, refresh }) {
		const { rows, loading, failed } = useRecords(
			a.organizationId ? 'organizations' : null,
			a.organizationId,
			refresh
		);
		if (loading) return el('div', { className: 'kb-preview-message' }, el(Spinner));
		const row = rows[0];
		if (!row)
			return el(
				'div',
				{ className: 'kb-preview-message' },
				el('strong', null, failed ? 'Could not load organization' : 'Choose an organization'),
				el(
					'p',
					null,
					'Select a public organization in Section settings to show its logo and introduction here.'
				)
			);
		return el(
			'article',
			{ className: 'kb-org-preview' },
			row.logoUrl && el(Image, { src: row.logoUrl, className: 'kb-org-logo' }),
			el('h3', null, row.name),
			el('p', null, text(row.description).slice(0, 400)),
			el('span', { className: 'kb-org-link' }, 'Explore organization →')
		);
	}
	function Section({ kind, attributes: a, setAttributes, refresh, showLegacySearch }) {
		if (kind === 'hero') return el(Hero, { attributes: a, setAttributes, showLegacySearch });
		if (kind === 'search') return el(Search, { attributes: a });
		return el(
			'div',
			{ className: 'kb-visual-section' },
			el(
				'div',
				{ className: 'kb-section-header' },
				el(
					'div',
					null,
					el(RichText, {
						tagName: 'h2',
						value: a.heading,
						allowedFormats: [],
						placeholder: 'Section heading',
						onChange: (heading) => setAttributes({ heading })
					}),
					el(RichText, {
						tagName: 'p',
						className: 'kb-section-intro',
						value: a.description,
						allowedFormats: [],
						placeholder: 'Add an introduction…',
						onChange: (description) => setAttributes({ description })
					})
				),
				kind !== 'organization' &&
					el('span', { className: 'kb-browse-link' }, 'Browse all ' + kind + ' →')
			),
			kind === 'organization'
				? el(Organization, { attributes: a, refresh })
				: el(Collection, { kind, attributes: a, refresh })
		);
	}
	window.kbHomepageViews = { Section };
})(window.wp);
