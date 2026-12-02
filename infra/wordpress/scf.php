<?php
// SCF authors the existing contract. No duplicate field storage or destructive backfill.
if (!defined('ABSPATH')) { exit; }

function kb_scf_enabled($post_id) {
    return function_exists('acf_add_local_field_group') && get_post_type($post_id) === 'kb_events';
}

function kb_scf_key($name) { return 'field_kb_event_' . $name; }

function kb_scf_fields() {
    $sections = array(
        'Essentials' => array('eventTypeIds', 'audienceIds', 'topicIds', 'eventFormat', 'organizationId', 'hostOrg', 'eventUrl', 'parentEventId'),
        'Schedule' => array('timezone', 'isAllDay', 'startDate', 'endDate', 'startDay', 'endDay', 'doorsOpenAt'),
        'Location' => array('regionIds', 'venueId', 'overrideVenueDetails', 'location', 'address', 'virtualEventUrl', 'lat', 'lng', 'accessibilityNotes'),
        'Registration' => array('cost', 'pricingMode', 'priceMin', 'priceMax', 'pricingTiers', 'registrationRequired', 'registrationUrl', 'registrationDeadline', 'capacity', 'soldOut', 'waitlistUrl', 'ageRestriction', 'contactName', 'contactEmail', 'contactPhone'),
        'Images' => array('imageUrl', 'imageUrls'),
        'Editorial' => array('visibility', 'featured', 'unlisted', 'adminNotes', 'rejectionReason'),
    );
    $contract = kb_content_contract()['events']['fields'];
    $fields = array();
    foreach ($sections as $section => $names) {
        $fields[] = array('key' => kb_scf_key('tab_' . sanitize_key($section)), 'label' => $section, 'type' => 'tab', 'placement' => 'top', 'kb_staff' => $section === 'Editorial');
        foreach ($names as $name) {
            $spec = $contract[$name] ?? array('type' => 'string');
            $field = array('key' => kb_scf_key($name), 'name' => 'kb_event_' . $name, 'label' => kb_editor_label($name), 'type' => 'text', 'kb_name' => $name, 'kb_staff' => $name === 'visibility' || kb_editor_staff_field($name, $spec), 'wrapper' => array('width' => '50'), 'required' => 0);
            $labels = array('eventTypeIds' => 'Event types', 'audienceIds' => 'Intended audiences', 'topicIds' => 'Topics', 'regionIds' => 'Region', 'organizationId' => 'Hosting organization', 'hostOrg' => 'Hosting organization name (not in directory)', 'timezone' => 'Event timezone', 'virtualEventUrl' => 'Online attendance link', 'eventFormat' => 'Attendance format', 'parentEventId' => 'Parent event or series', 'cost' => 'Admission details', 'priceMin' => 'Minimum ticket price', 'priceMax' => 'Maximum ticket price', 'pricingTiers' => 'Ticket options', 'registrationRequired' => 'Registration or booking required', 'overrideVenueDetails' => 'Use a different location for this event', 'venueId' => 'Venue from directory', 'startDay' => 'Start date', 'endDay' => 'End date');
            $labels += array('registrationUrl' => 'Registration link', 'registrationDeadline' => 'Registration deadline', 'waitlistUrl' => 'Waitlist link', 'capacity' => 'Maximum attendees', 'ageRestriction' => 'Age requirements', 'contactName' => 'Contact name', 'contactEmail' => 'Contact email address', 'contactPhone' => 'Contact phone number', 'doorsOpenAt' => 'Doors open', 'accessibilityNotes' => 'Accessibility information', 'soldOut' => 'Sold out');
            $field['label'] = $labels[$name] ?? $field['label'];
            if ($spec['type'] === 'boolean') { $field['type'] = 'true_false'; $field['ui'] = 1; }
            elseif ($spec['type'] === 'number') { $field['type'] = 'number'; $field['step'] = 'any'; }
            elseif ($spec['type'] === 'date') {
                $field['type'] = 'date_time_picker'; $field['display_format'] = 'M j, Y g:i a'; $field['return_format'] = 'Y-m-d H:i:s';
                $field['instructions'] = 'Time in the event timezone selected above. Stored as a UTC instant.';
            } elseif (isset($spec['reference'])) {
                $field['type'] = 'post_object'; $field['post_type'] = array(kb_content_contract()[$spec['reference']]['postType']);
                $field['return_format'] = 'id'; $field['allow_null'] = 1; $field['ui'] = 1;
            } elseif ($spec['type'] === 'array' || in_array($name, array('imageUrls', 'pricingTiers'), true)) {
                $field['type'] = 'repeater'; $field['layout'] = 'table'; $field['max'] = 100; $field['pagination'] = 0; $field['button_label'] = 'Add row'; $field['wrapper']['width'] = '100';
                $field['sub_fields'] = array();
                foreach ($name === 'pricingTiers' ? array('label' => 'text', 'price' => 'number') : array('value' => $name === 'imageUrls' ? 'url' : 'text') as $column => $type) {
                    $field['sub_fields'][] = array('key' => kb_scf_key($name . '_' . $column), 'name' => $column, 'label' => $column === 'value' ? ($name === 'imageUrls' ? 'Image URL' : 'Value') : ucfirst($column), 'type' => $type, 'min' => 0, 'step' => 'any');
                }
            } elseif (str_ends_with($name, 'Url')) { $field['type'] = 'url'; }
            elseif ($name === 'contactEmail') { $field['type'] = 'email'; }
            elseif (in_array($name, array('adminNotes', 'rejectionReason', 'accessibilityNotes', 'address'), true)) { $field['type'] = 'textarea'; $field['rows'] = 3; $field['wrapper']['width'] = '100'; }
            if ($name === 'timezone') {
                $field['type'] = 'select'; $field['ui'] = 1; $field['allow_null'] = 1;
                $field['choices'] = array_combine(DateTimeZone::listIdentifiers(), DateTimeZone::listIdentifiers());
                $field['choices']['UTC'] = 'UTC';
                $field['instructions'] = 'Choose the event timezone before entering times. Blank uses the WordPress timezone: ' . wp_timezone_string() . '.';
            }
            if ($name === 'eventFormat' || $name === 'visibility') {
                $field['type'] = 'select'; $field['allow_null'] = $name !== 'visibility';
                $field['choices'] = $name === 'eventFormat' ? array('in_person' => 'In person', 'online' => 'Online', 'hybrid' => 'Hybrid') : array('public' => 'Public when published', 'private' => 'Private');
            }
            $vocabulary = kb_event_vocabularies()[$name] ?? null;
            if ($vocabulary) {
                $field['type'] = 'select'; $field['multiple'] = $name !== 'regionIds'; $field['ui'] = 1; $field['allow_null'] = 1;
                $field['choices'] = array(); unset($field['sub_fields']);
                foreach (kb_event_terms($vocabulary['taxonomy']) as $term) {
                    if (get_term_meta($term->term_id, '_kb_retired', true)) { continue; }
                    $parent = $term->parent ? get_term($term->parent, $vocabulary['taxonomy']) : null;
                    $field['choices'][(string) $term->term_id] = ($parent && !is_wp_error($parent) ? $parent->name . ' — ' : '') . $term->name;
                }
                $field['instructions'] = $name === 'eventTypeIds' ? 'Select the most specific types. Parent groups power the public filters; no separate primary type is needed.' : 'Choose existing options. Editors can add, rename or retire options in Event options.';
                if (current_user_can('edit_others_kb_records')) { $field['instructions'] .= ' <a href="' . esc_url(admin_url('edit-tags.php?taxonomy=' . $vocabulary['taxonomy'] . '&post_type=kb_events')) . '">Manage ' . esc_html(strtolower($vocabulary['label'])) . '</a>'; }
            }
            if ($name === 'eventFormat') { $field['instructions'] = 'Changing format hides irrelevant controls but preserves their values. Clear an old location or virtual link before switching if it should no longer appear publicly.'; }
            if (in_array($name, array('venueId', 'location', 'address', 'lat', 'lng'), true)) { $field['conditional_logic'] = array(array(array('field' => kb_scf_key('eventFormat'), 'operator' => '!=', 'value' => 'online'))); }
            if ($name === 'hostOrg') { $field['conditional_logic'] = array(array(array('field' => kb_scf_key('organizationId'), 'operator' => '==empty'))); }
            if ($name === 'organizationId') { $field['instructions'] = 'Use a directory organization when available. Its name and link stay up to date on the public event.'; }
            if ($name === 'venueId') { $field['instructions'] = 'The public event uses this venue’s name, address and coordinates unless you choose a different location below.'; }
            if ($name === 'overrideVenueDetails') {
                $field['conditional_logic'] = array(array(array('field' => kb_scf_key('venueId'), 'operator' => '!=empty'), array('field' => kb_scf_key('eventFormat'), 'operator' => '!=', 'value' => 'online')));
            }
            if (in_array($name, array('location', 'address', 'lat', 'lng'), true)) {
                $not_online = array('field' => kb_scf_key('eventFormat'), 'operator' => '!=', 'value' => 'online');
                $field['conditional_logic'] = array(array($not_online, array('field' => kb_scf_key('venueId'), 'operator' => '==empty')), array($not_online, array('field' => kb_scf_key('overrideVenueDetails'), 'operator' => '==', 'value' => '1')));
            }
            if (in_array($name, array('registrationUrl', 'registrationDeadline', 'waitlistUrl'), true)) { $field['conditional_logic'] = array(array(array('field' => kb_scf_key('registrationRequired'), 'operator' => '==', 'value' => '1'))); }
            if ($name === 'registrationRequired') { $field['instructions'] = 'Turning this off hides registration details on the public event. Values are kept if you turn it back on.'; }
            if ($name === 'pricingMode') {
                $field['type'] = 'select'; $field['label'] = 'Price display';
                $field['choices'] = array('none' => 'Admission description only', 'range' => 'Price or price range', 'tickets' => 'Individual ticket options');
                $field['instructions'] = 'Ticket options calculate the public price range automatically. Switching modes preserves the other values for later use.';
            }
            if (in_array($name, array('priceMin', 'priceMax', 'pricingTiers'), true)) { $field['conditional_logic'] = array(array(array('field' => kb_scf_key('pricingMode'), 'operator' => '==', 'value' => $name === 'pricingTiers' ? 'tickets' : 'range'))); }
            if (in_array($name, array('startDate', 'endDate'), true)) { $field['conditional_logic'] = array(array(array('field' => kb_scf_key('isAllDay'), 'operator' => '!=', 'value' => '1'))); }
            if (in_array($name, array('startDay', 'endDay'), true)) {
                $field['type'] = 'date_picker'; $field['display_format'] = 'M j, Y'; $field['return_format'] = 'Y-m-d';
                $field['conditional_logic'] = array(array(array('field' => kb_scf_key('isAllDay'), 'operator' => '==', 'value' => '1')));
                $field['instructions'] = 'Calendar date in the event timezone. End date is inclusive.';
            }
            if ($name === 'virtualEventUrl') {
                $field['conditional_logic'] = array(array(array('field' => kb_scf_key('eventFormat'), 'operator' => '==', 'value' => 'online')), array(array('field' => kb_scf_key('eventFormat'), 'operator' => '==', 'value' => 'hybrid')));
            }
            if ($name === 'doorsOpenAt') { $field['conditional_logic'] = array(array(array('field' => kb_scf_key('isAllDay'), 'operator' => '!=', 'value' => '1'))); }
            if ($name === 'imageUrl') { $field['instructions'] = 'Choose an image from the Media Library or retain the existing external URL. Existing media has not been imported yet.'; $field['wrapper']['width'] = '100'; }
            if ($name === 'adminNotes' || $name === 'rejectionReason') { $field['instructions'] = 'Only editorial staff can read this. It is not shown to the submitter or public.'; }
            $fields[] = $field;
        }
    }
    return $fields;
}

add_action('acf/init', function () {
    acf_add_local_field_group(array('key' => 'group_kb_event_details', 'title' => 'Event details', 'fields' => kb_scf_fields(), 'location' => array(array(array('param' => 'post_type', 'operator' => '==', 'value' => 'kb_events'))), 'position' => 'normal', 'style' => 'default', 'label_placement' => 'top', 'instruction_placement' => 'label', 'show_in_rest' => 0, 'menu_order' => 0));
});

add_filter('acf/prepare_field', function ($field) {
    if (!str_starts_with($field['key'] ?? '', 'field_kb_event_')) { return $field; }
    if (!empty($field['kb_staff']) && !current_user_can('edit_others_kb_records')) { return false; }
    if (isset(kb_event_vocabularies()[$field['kb_name'] ?? ''])) {
        $taxonomy = kb_event_vocabularies()[$field['kb_name']]['taxonomy'];
        // SCF may load definitions before init; populate choices at render time too.
        $field['choices'] = array();
        foreach (kb_event_terms($taxonomy) as $term) {
            if (get_term_meta($term->term_id, '_kb_retired', true)) { continue; }
            $parent = $term->parent ? get_term($term->parent, $taxonomy) : null;
            $field['choices'][(string) $term->term_id] = ($parent && !is_wp_error($parent) ? $parent->name . ' — ' : '') . $term->name;
        }
        foreach ((array) ($field['value'] ?? array()) as $id) {
            if (!$id || isset($field['choices'][$id])) { continue; }
            $term = get_term((int) $id, $taxonomy);
            $field['choices'][$id] = $term && !is_wp_error($term) ? $term->name . ' (retired — existing selection)' : 'Missing option — review selection';
        }
        return $field;
    }
    // Keep historical nonstandard choices visible and round-trippable.
    if ($field['type'] === 'select' && is_string($field['value'] ?? null) && $field['value'] !== '' && !isset($field['choices'][$field['value']])) { $field['choices'][$field['value']] = $field['value'] . ' (existing value)'; }
    return $field;
});

function kb_scf_timezone($value) {
    try { return new DateTimeZone($value ?: wp_timezone_string()); }
    catch (Exception $e) { return new WP_Error('kb_timezone', 'Choose a valid event timezone.'); }
}

function kb_scf_load($value, $post_id, $field) {
    $name = $field['kb_name'] ?? null;
    if (!$name || !kb_scf_enabled($post_id)) { return $value; }
    if (!current_user_can('edit_post', $post_id) || (!empty($field['kb_staff']) && !current_user_can('edit_others_kb_records'))) { return false; }
    $data = get_post_meta($post_id, '_kb_data', true);
    if (in_array($name, array('startDay', 'endDay'), true)) {
        $date = $data[$name === 'startDay' ? 'startDate' : 'endDate'] ?? null;
        $zone = kb_scf_timezone($data['timezone'] ?? null);
        return $date ? (new DateTimeImmutable($date))->setTimezone(is_wp_error($zone) ? new DateTimeZone('UTC') : $zone)->format('Y-m-d') : '';
    }
    $spec = kb_content_contract()['events']['fields'][$name] ?? array('type' => 'string', 'default' => 'public');
    $value = $data[$name] ?? $spec['default'] ?? '';
    if ($name === 'regionIds') { return $value[0] ?? ''; }
    if ($name === 'pricingMode' && !isset($data[$name])) { return !empty($data['pricingTiers']) ? 'tickets' : (isset($data['priceMin']) || isset($data['priceMax']) ? 'range' : 'none'); }
    if ($name === 'registrationRequired' && !array_key_exists($name, $data)) { return !empty($data['registrationUrl']) || !empty($data['registrationDeadline']) || !empty($data['waitlistUrl']); }
    if ($name === 'overrideVenueDetails' && !array_key_exists($name, $data)) { return !empty($data['location']) || !empty($data['address']) || isset($data['lat']) || isset($data['lng']); }
    if (isset($spec['reference'])) {
        global $wpdb;
        if ($value && !current_user_can('edit_others_kb_records')) {
            $request = new WP_REST_Request('GET', '/kb/v1/content/' . $spec['reference']);
            $request->set_param('kind', $spec['reference']); $request->set_param('id', $value);
            $public = kb_content_public($request);
            if (is_wp_error($public) || !$public->get_data()['total']) { return false; }
        }
        return $value ? (int) $wpdb->get_var($wpdb->prepare("SELECT post_id FROM {$wpdb->prefix}kb_records WHERE id=%s AND kind=%s", $value, $spec['reference'])) : false;
    }
    if ($spec['type'] === 'date' && $value) {
        $zone = kb_scf_timezone($data['timezone'] ?? null);
        if (is_wp_error($zone)) { $zone = new DateTimeZone('UTC'); }
        return (new DateTimeImmutable($value))->setTimezone($zone)->format('Y-m-d H:i:s');
    }
    if ($field['type'] === 'repeater') {
        $rows = array();
        foreach (is_array($value) ? $value : array() as $entry) {
            $row = array();
            foreach ($field['sub_fields'] as $sub) { $row[$sub['key']] = $name === 'pricingTiers' ? ($entry[$sub['name']] ?? '') : $entry; }
            $rows[] = $row;
        }
        return $rows;
    }
    return $value === null ? '' : $value;
}
add_filter('acf/pre_load_value', 'kb_scf_load', 10, 3);
// update_field() cannot silently create a second, unvalidated source of truth.
add_filter('acf/pre_update_value', function ($result, $value, $post_id, $field) { return str_starts_with($field['key'] ?? '', 'field_kb_event_') ? false : $result; }, 10, 4);

function kb_scf_prepare($post_id, $values) {
    if (!kb_scf_enabled($post_id) || !current_user_can('edit_post', $post_id)) { return new WP_Error('kb_scf_forbidden', 'You cannot edit this event.'); }
    if (!is_array($values)) { return new WP_Error('kb_scf_input', 'Invalid event fields.'); }
    $post = get_post($post_id);
    $old = get_post_meta($post_id, '_kb_data', true);
    $old = is_array($old) ? $old : array();
    $definitions = array();
    foreach (kb_scf_fields() as $field) { if (isset($field['kb_name'])) { $definitions[$field['key']] = $field; } }
    $input = array();
    foreach ($values as $key => $value) {
        if (!isset($definitions[$key])) { return new WP_Error('kb_scf_unknown', 'Unrecognized event field. Reload the editor.'); }
        $field = $definitions[$key]; $name = $field['kb_name'];
        if (!empty($field['kb_staff']) && !current_user_can('edit_others_kb_records')) { return new WP_Error('kb_scf_staff', 'Only editorial staff can change ' . $field['label'] . '.'); }
        $spec = kb_content_contract()['events']['fields'][$name] ?? array('type' => 'string');
        if (isset(kb_event_vocabularies()[$name])) {
            if ($value === '' || $value === null || $value === false) { $value = array(); }
            if ($name === 'regionIds' && is_scalar($value)) { $value = array((string) $value); }
            if (!is_array($value) || count($value) > 100 || count(array_filter($value, function ($id) { return (is_string($id) || is_int($id)) && ctype_digit((string) $id) && (int) $id > 0; })) !== count($value)) { return new WP_Error('kb_scf_choices', 'Choose valid ' . strtolower($field['label']) . '.'); }
            $input[$name] = array_values(array_unique(array_map('strval', $value)));
            continue;
        }
        if ($field['type'] === 'repeater') {
            if ($value === '') { $value = array(); }
            if (!is_array($value) || count($value) > 100) { return new WP_Error('kb_scf_rows', 'Use at most 100 rows per field.'); }
            $rows = array();
            foreach ($value as $row_key => $row) {
                if ($row_key === 'acfcloneindex') { continue; }
                if (!is_array($row)) { return new WP_Error('kb_scf_row', 'Invalid row.'); }
                $entry = array();
                foreach ($field['sub_fields'] as $sub) {
                    $cell = $row[$sub['key']] ?? '';
                    if (!is_scalar($cell)) { return new WP_Error('kb_scf_cell', 'Invalid row value.'); }
                    $entry[$sub['name']] = $sub['type'] === 'number' && is_numeric($cell) ? 0 + $cell : $cell;
                }
                $rows[] = $name === 'pricingTiers' ? $entry : $entry['value'];
            }
            $input[$name] = $rows;
            continue;
        }
        if (!is_scalar($value) && $value !== null) { return new WP_Error('kb_scf_scalar', 'Invalid value for ' . $field['label'] . '.'); }
        if (isset($spec['reference']) && $value === false) { $value = ''; }
        // A concealed selected value renders blank; that is not consent to remove it.
        if (isset($spec['reference']) && ($value === '' || $value === null) && !empty($old[$name]) && !current_user_can('edit_others_kb_records') && kb_scf_load(null, $post_id, $field) === false) {
            return new WP_Error('kb_scf_restricted_relation', 'An editor must review a linked record before you can save. The existing link has not been removed.');
        }
        if (isset($spec['reference']) && $value !== '' && $value !== null && $value !== false) {
            if (!ctype_digit((string) $value) || get_post_type((int) $value) !== kb_content_contract()[$spec['reference']]['postType']) { return new WP_Error('kb_scf_relation', 'Choose an available ' . $field['label'] . '.'); }
            $value = get_post_meta((int) $value, '_kb_id', true);
            if (!$value) { return new WP_Error('kb_scf_relation', 'This related record has not been indexed.'); }
        }
        if ($spec['type'] === 'boolean') {
            if (!in_array($value, array('1', '0', 1, 0, true, false, ''), true)) { return new WP_Error('kb_scf_boolean', 'Invalid toggle value.'); }
            $value = in_array($value, array('1', 1, true), true);
        }
        $input[$name] = $value;
    }
    $zone = kb_scf_timezone($input['timezone'] ?? $old['timezone'] ?? null);
    if (is_wp_error($zone)) { return $zone; }
    foreach (array('startDay' => 'startDate', 'endDay' => 'endDate') as $day => $date_field) {
        if (array_key_exists($day, $input) && !empty($input['isAllDay'] ?? $old['isAllDay'] ?? false)) {
            $input[$date_field] = $input[$day] ? $input[$day] . ($day === 'startDay' ? ' 00:00:00' : ' 23:59:59') : '';
        }
        unset($input[$day]);
    }
    foreach (kb_content_contract()['events']['fields'] as $name => $spec) {
        if ($spec['type'] !== 'date' || empty($input[$name])) { continue; }
        $date = DateTimeImmutable::createFromFormat('!Y-m-d H:i:s', $input[$name], $zone);
        if (!$date || $date->format('Y-m-d H:i:s') !== $input[$name]) { return new WP_Error('kb_scf_date', 'Check ' . kb_editor_label($name) . '. This date/time does not exist in the selected timezone.'); }
        $input[$name] = $date->format('c');
    }
    // Match the REST path, including staff fields, references, block safety and publication rules.
    $request = new WP_REST_Request('POST', '/wp/v2/kb_events/' . $post_id);
    $request->set_param('id', $post_id); $request->set_param('meta', array('_kb_data' => $input));
    $prepared = kb_editor_prepare_save((object) array('post_type' => 'kb_events', 'post_status' => $post->post_status, 'post_title' => $post->post_title, 'post_content' => $post->post_content), $request);
    return is_wp_error($prepared) ? $prepared : $request->get_param('meta')['_kb_data'];
}

function kb_scf_persist($post_id, $values, $nonce) {
    if (!is_string($nonce) || !wp_verify_nonce($nonce, 'post')) { return new WP_Error('kb_scf_nonce', 'The editor session expired. Reload before saving.'); }
    $data = kb_scf_prepare($post_id, $values);
    if (is_wp_error($data)) { return $data; }
    $old = get_post_meta($post_id, '_kb_data', true);
    update_post_meta($post_id, '_kb_data', wp_slash($data));
    if (get_post_meta($post_id, '_kb_data', true) !== $data) { return new WP_Error('kb_scf_storage', 'The event details could not be saved. Please try again.'); }
    $result = kb_content_index($post_id);
    if (is_wp_error($result)) { update_post_meta($post_id, '_kb_data', wp_slash($old)); kb_content_index($post_id); kb_content_save_failed($post_id, $result->get_error_message()); return $result; }
    wp_save_post_revision($post_id);
    return true;
}

add_filter('acf/form-post/skip_save', function ($skip, $post_id) {
    if (!kb_scf_enabled($post_id) || empty($_POST['acf'])) { return $skip; }
    $result = kb_scf_persist($post_id, wp_unslash($_POST['acf']), wp_unslash($_POST['_acf_nonce'] ?? ''));
    if (is_wp_error($result) && $result->get_error_code() !== 'kb_scf_nonce' && current_user_can('edit_post', $post_id)) { kb_content_save_failed($post_id, $result->get_error_message()); }
    return true;
}, 10, 2);

add_action('acf/validate_save_post', function () {
    $id = absint($_POST['_acf_post_id'] ?? $_POST['post_ID'] ?? 0);
    if (!kb_scf_enabled($id) || empty($_POST['acf'])) { return; }
    $result = kb_scf_prepare($id, wp_unslash($_POST['acf']));
    if (is_wp_error($result)) { acf_add_validation_error('', $result->get_error_message()); }
}, 20);

add_filter('acf/fields/post_object/query', function ($args, $field, $post_id) {
    if (!isset($field['kb_name']) || !str_starts_with($field['key'], 'field_kb_event_')) { return $args; }
    $reference = kb_content_contract()['events']['fields'][$field['kb_name']]['reference'] ?? null;
    if (!$reference || !kb_scf_enabled($post_id) || !current_user_can('edit_post', $post_id)) { $args['post__in'] = array(0); return $args; }
    $args['post_type'] = kb_content_contract()[$reference]['postType'];
    $args['post_status'] = current_user_can('edit_others_kb_records') ? array('publish', 'draft', 'pending') : array('publish');
    $args['post__not_in'] = array((int) $post_id);
    $args['kb_scf_relation'] = $reference; $args['suppress_filters'] = false;
    return $args;
}, 10, 3);

add_filter('posts_clauses', function ($clauses, $query) {
    if (!$query->get('kb_scf_relation')) { return $clauses; }
    global $wpdb;
    $clauses['join'] .= " INNER JOIN {$wpdb->prefix}kb_records scfr ON scfr.post_id={$wpdb->posts}.ID";
    if (!current_user_can('edit_others_kb_records')) {
        $clauses['where'] .= " AND {$wpdb->posts}.post_password='' AND scfr.visibility='public' AND scfr.unlisted=0 AND (scfr.organization_id IS NULL OR EXISTS (SELECT 1 FROM {$wpdb->prefix}kb_records o JOIN {$wpdb->posts} op ON op.ID=o.post_id WHERE o.id=scfr.organization_id AND op.post_status='publish' AND op.post_password='' AND o.visibility='public' AND o.unlisted=0))";
    }
    return $clauses;
}, 20, 2);

add_action('enqueue_block_editor_assets', function () {
    global $post;
    if (!$post || !kb_scf_enabled($post->ID)) { return; }
    wp_dequeue_script('kb-editor'); wp_dequeue_style('kb-editor');
    wp_enqueue_style('kb-scf', plugins_url('scf.css', __FILE__), array(), filemtime(__DIR__ . '/scf.css'));
    wp_enqueue_script('kb-scf', plugins_url('scf.js', __FILE__), array('jquery', 'acf-input', 'wp-data', 'wp-dom-ready', 'wp-notices'), filemtime(__DIR__ . '/scf.js'), true);
    wp_add_inline_script('kb-scf', 'window.kbScf=' . wp_json_encode(array('canUpload' => current_user_can('upload_files'))) . ';', 'before');
}, 100);
