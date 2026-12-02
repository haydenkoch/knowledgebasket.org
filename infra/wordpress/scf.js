(function ($, acf, wp) {
    'use strict';
    if (!acf) return;
    function addMediaPicker() {
        if (!window.kbScf?.canUpload || !wp.media) return;
        const field = acf.getField('field_kb_event_imageUrl');
        if (!field || field.$el.find('.kb-scf-media').length) return;
        const button = $('<button type="button" class="button kb-scf-media">Choose from Media Library</button>');
        button.on('click', function () {
            const frame = wp.media({ title: 'Choose event cover', library: { type: 'image' }, multiple: false });
            frame.on('select', function () {
                field.$input().val(frame.state().get('selection').first().toJSON().url).trigger('change');
            });
            frame.open();
        });
        field.$el.find('.acf-input').append(button);
    }
    acf.addAction('ready', addMediaPicker);
    acf.addAction('append', addMediaPicker);
    wp.domReady(function () {
        wp.data.dispatch('core/notices').createInfoNotice('Event details are below the description. Use the tabs for schedule, location, registration and images.', { id: 'kb-scf-location', isDismissible: true });
        setTimeout(function () {
            const frame = document.querySelector('iframe[name="editor-canvas"]');
            if (frame && !frame.contentDocument) wp.data.dispatch('core/notices').createWarningNotice('The writing canvas could not load in this browser. Open this editor in Chrome, Safari, or Firefox.', { id: 'kb-editor-frame', isDismissible: true });
        }, 6000);
    });
})(window.jQuery, window.acf, window.wp);
