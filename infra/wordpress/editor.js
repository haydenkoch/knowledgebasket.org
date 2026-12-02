/* Native WordPress components; no build step or parallel editor framework. */
(function (wp, config) {
    'use strict';
    if (!config) return;
    const h = wp.element.createElement;
    const { useState, useEffect } = wp.element;
    const { PanelBody, TextControl, TextareaControl, ToggleControl, SelectControl, ComboboxControl, FormTokenField, Button, Notice } = wp.components;
    const { PluginSidebar, PluginSidebarMoreMenuItem, PluginDocumentSettingPanel } = wp.editor;
    const { MediaUpload, MediaUploadCheck } = wp.blockEditor;
    const presets = {
        eventFormat: ['in_person', 'online', 'hybrid'], workArrangement: ['in-office', 'remote', 'hybrid'],
        jobType: ['full-time', 'part-time', 'contract', 'temporary', 'fellowship', 'internship', 'volunteer', 'other'],
        seniority: ['entry', 'mid', 'senior', 'director'],
        applicationStatus: ['Open', 'Rolling / Ongoing', 'Coming Soon', 'Closed'],
        audience: ['General Public', 'Indigenous Only', 'By Profession'],
        cost: ['Free', 'Free, registration required', 'Suggested donation / pay what you can', 'Sliding scale', 'Paid', 'Cost varies'],
        fundingType: ['Federal', 'State', 'Local / County', 'Private Foundation', 'NGO', 'Corporate', 'Tribal', 'Other'],
        visibility: ['public', 'private']
    };
    function title(value) { return value.replace(/[_-]/g, ' ').replace(/^./, c => c.toUpperCase()); }
    function Relation({ name, field, value, onChange }) {
        const [query, setQuery] = useState('');
        const [options, setOptions] = useState([]);
        const [failed, setFailed] = useState(false);
        useEffect(() => {
            let active = true;
            const timer = setTimeout(() => {
                wp.apiFetch({ path: '/kb/v1/editor/relations/' + field.reference + '?q=' + encodeURIComponent(query) + '&selected=' + encodeURIComponent(value || '') })
                    .then(rows => { if (active) { setOptions(rows); setFailed(false); } })
                    .catch(() => { if (active) setFailed(true); });
            }, 200);
            return () => { active = false; clearTimeout(timer); };
        }, [query, value]);
        return h(ComboboxControl, { label: field.label, value: value || '', options, onChange, onFilterValueChange: setQuery, help: failed ? 'Could not load choices. Try again.' : 'Search by name. Leave blank if none applies.', __next40pxDefaultSize: true, __nextHasNoMarginBottom: true });
    }
    function ImageField({ label, value, onChange }) {
        return h('div', { className: 'kb-image-field' },
            value && h('img', { src: value, alt: '', loading: 'lazy' }),
            h(TextControl, { label: label + ' URL', value: value || '', onChange: v => onChange(v || null), type: 'url', __next40pxDefaultSize: true, __nextHasNoMarginBottom: true }),
            config.canUpload && h(MediaUploadCheck, null, h(MediaUpload, { value: undefined, allowedTypes: ['image'], onSelect: media => onChange(media.url), render: ({ open }) => h(Button, { variant: 'secondary', onClick: open }, 'Choose from media library') })),
            value && h(Button, { variant: 'tertiary', isDestructive: true, onClick: () => onChange(null) }, 'Remove image'));
    }
    function Repeater({ name, field, value, onChange }) {
        const social = name === 'socialLinks';
        const rows = social ? Object.entries(value || {}).map(([network, url]) => ({ network, url })) : (Array.isArray(value) ? value : []);
        const columns = social ? ['network', 'url'] : name === 'pricingTiers' ? ['label', 'price'] : name === 'businessHours' ? ['day', 'open', 'close'] : ['url'];
        const commit = next => onChange(social ? Object.fromEntries(next.map(row => [row.network, row.url])) : next);
        return h('fieldset', { className: 'kb-repeater' }, h('legend', null, field.label),
            ...rows.map((row, i) => h('div', { className: 'kb-repeat-row', key: i },
                ...columns.map(column => h(TextControl, {
                    key: column, label: title(column), value: typeof row === 'string' ? row : row[column] ?? '',
                    type: column === 'price' ? 'number' : ['open', 'close'].includes(column) ? 'time' : column === 'url' ? 'url' : 'text',
                    min: column === 'price' ? 0 : undefined,
                    onChange: v => {
                        const next = [...rows];
                        next[i] = name === 'imageUrls' ? v : { ...row, [column]: column === 'price' ? Number(v) : v };
                        commit(next);
                    }, __next40pxDefaultSize: true, __nextHasNoMarginBottom: true
                })),
                h(Button, { variant: 'tertiary', isDestructive: true, onClick: () => commit(rows.filter((_, index) => index !== i)), 'aria-label': 'Remove ' + field.label + ' row ' + (i + 1) }, 'Remove'))),
            h(Button, { variant: 'secondary', onClick: () => commit([...rows, name === 'imageUrls' ? '' : Object.fromEntries(columns.map(c => [c, c === 'price' ? 0 : c === 'network' ? 'link-' + (rows.length + 1) : '']))]) }, 'Add ' + (name === 'businessHours' ? 'hours' : name === 'pricingTiers' ? 'price tier' : 'link')));
    }
    function Field({ name, field, value, onChange }) {
        const props = { label: field.label + (field.required ? ' *' : ''), value: value ?? '', onChange: v => onChange(v === '' ? null : v), __next40pxDefaultSize: true, __nextHasNoMarginBottom: true };
        if (field.reference) return h(Relation, { name, field, value, onChange });
        if (['imageUrl', 'logoUrl'].includes(name)) return h(ImageField, { label: field.label, value, onChange });
        if (field.type === 'boolean') return h(ToggleControl, { label: field.label, checked: !!value, onChange, __nextHasNoMarginBottom: true });
        if (field.type === 'array') return h(FormTokenField, { label: field.label, value: value || [], onChange, help: 'Type a value and press Enter.', __next40pxDefaultSize: true, __nextHasNoMarginBottom: true });
        if (field.type === 'json') return h(Repeater, { name, field, value, onChange });
        if (presets[name]) return h(SelectControl, { ...props, options: [{ value: '', label: 'Select…' }, ...Array.from(new Set([...presets[name], ...(value ? [value] : [])])).map(v => ({ value: v, label: title(v) }))] });
        if (field.type === 'date') {
            // Preserve the stored instant; label the editing timezone instead of silently changing it.
            let date = '';
            if (value && !Number.isNaN(Date.parse(value))) {
                const instant = new Date(value);
                date = new Date(instant.getTime() - instant.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
            }
            return h(TextControl, { ...props, type: 'datetime-local', value: date, help: 'Time in ' + Intl.DateTimeFormat().resolvedOptions().timeZone + ' (this browser).', onChange: v => { const d = new Date(v); if (!v) onChange(null); else if (!Number.isNaN(d.getTime())) onChange(d.toISOString()); } });
        }
        if (field.type === 'number') return h(TextControl, { ...props, type: 'number', step: 'any', onChange: v => onChange(v === '' ? null : Number(v)) });
        if (/(Description|Notes|Instructions|qualifications|body|benefits|Requirements|eligibleCosts|rejectionReason)/i.test(name)) return h(TextareaControl, { ...props, rows: 4 });
        return h(TextControl, { ...props, type: /email/i.test(name) ? 'email' : /phone/i.test(name) ? 'tel' : 'text' });
    }
    function ListingDetails() {
        const meta = wp.data.useSelect(select => select('core/editor').getEditedPostAttribute('meta') || {}, []);
        const { editPost } = wp.data.useDispatch('core/editor');
        const data = meta._kb_data || {};
        const [search, setSearch] = useState('');
        useEffect(() => {
            // Make the structured fields discoverable on desktop. Small screens keep the canvas first.
            if (window.matchMedia('(min-width: 960px)').matches) wp.data.dispatch('core/interface').enableComplementaryArea('core', 'kb-listing-details/listing-details');
            const timer = setTimeout(() => {
                const frame = document.querySelector('iframe[name="editor-canvas"]');
                if (frame && !frame.contentDocument) wp.data.dispatch('core/notices').createWarningNotice('The writing canvas could not load in this browser. Open this editor in Chrome, Safari, or Firefox. Listing details can still be saved here.', { id: 'kb-editor-frame', isDismissible: true });
            }, 6000);
            return () => clearTimeout(timer);
        }, []);
        const update = (name, value) => {
            // Read the current store for each edit so quick changes to adjacent fields cannot overwrite one another.
            const current = wp.data.select('core/editor').getEditedPostAttribute('meta') || {};
            editPost({ meta: { ...current, _kb_data: { ...(current._kb_data || {}), [name]: value } } });
        };
        const groups = ['Details', 'Dates & hours', 'Connections', 'Location', 'Access & applications', 'Images & links', 'Editorial'];
        return h(wp.element.Fragment, null,
            h(PluginDocumentSettingPanel, { name: 'kb-details-shortcut', title: 'Listing details' },
                h('p', null, 'Dates, location, images, connections and review fields.'),
                h(Button, { variant: 'secondary', onClick: () => wp.data.dispatch('core/interface').enableComplementaryArea('core', 'kb-listing-details/listing-details') }, 'Edit listing details')),
            h(PluginSidebarMoreMenuItem, { target: 'listing-details' }, 'Listing details'),
            h(PluginSidebar, { name: 'listing-details', title: 'Listing details', icon: 'index-card' },
                h('div', { className: 'kb-editor-intro' }, h('p', null, 'Write the description with blocks. Add structured details here.'),
                    !config.staff && h(Notice, { status: 'info', isDismissible: false }, 'Save a draft, then Submit for Review. Only editors can publish.'),
                    h(TextControl, { label: 'Find a field', placeholder: 'Dates, venue, image…', value: search, onChange: setSearch, type: 'search', __next40pxDefaultSize: true, __nextHasNoMarginBottom: true })),
                ...groups.map(group => {
                    const entries = Object.entries(config.fields).filter(([name, f]) => f.group === group && (!search || (name + ' ' + f.label).toLowerCase().includes(search.toLowerCase())));
                    if (!entries.length && !(group === 'Editorial' && config.staff)) return null;
                    return h(PanelBody, { key: group + (search ? '-search' : ''), title: group, initialOpen: !!search || group === (config.kind === 'events' ? 'Dates & hours' : 'Details') },
                        group === 'Editorial' && config.staff && h(SelectControl, { label: 'Public access', value: data.visibility || 'public', options: [{ label: 'Public when published', value: 'public' }, { label: 'Private — never on public site', value: 'private' }], onChange: value => update('visibility', value), __next40pxDefaultSize: true, __nextHasNoMarginBottom: true }),
                        ...entries.map(([name, field]) => h('div', { className: 'kb-editor-field', key: name }, h(Field, { name, field, value: data[name] ?? field.default, onChange: value => update(name, value) }))));
                }),
                h(PanelBody, { title: 'Record & preview', initialOpen: false }, h('p', null, 'Record ID: ', config.id || 'Assigned on save'), h('p', null, 'Drafts are private. The public site updates after publication.'), config.publicUrl && h(Button, { href: config.publicUrl, target: '_blank', rel: 'noopener noreferrer', variant: 'secondary' }, 'View published page'))));
    }
    wp.plugins.registerPlugin('kb-listing-details', { render: ListingDetails, icon: 'index-card' });
})(window.wp, window.kbEditor);
