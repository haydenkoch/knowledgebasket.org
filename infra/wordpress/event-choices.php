<?php
// Vocabulary is native WordPress; assignments live in revisioned _kb_data.
if (!defined('ABSPATH')) { exit; }

function kb_event_vocabularies() {
    return array(
        'eventTypeIds' => array('taxonomy' => 'kb_event_type', 'label' => 'Event types', 'legacy' => 'types'),
        'audienceIds' => array('taxonomy' => 'kb_event_audience', 'label' => 'Audiences', 'legacy' => 'audience'),
        'topicIds' => array('taxonomy' => 'kb_event_topic', 'label' => 'Topics', 'legacy' => 'tags'),
        'regionIds' => array('taxonomy' => 'kb_event_region', 'label' => 'Regions', 'legacy' => 'region'),
    );
}

add_action('init', function () {
    foreach (kb_event_vocabularies() as $config) {
        $singular = array('kb_event_type' => 'Event type', 'kb_event_audience' => 'Audience', 'kb_event_topic' => 'Topic', 'kb_event_region' => 'Region')[$config['taxonomy']];
        register_taxonomy($config['taxonomy'], array('kb_events'), array(
            'label' => $config['label'], 'public' => false, 'show_ui' => true,
            'labels' => array('name' => $config['label'], 'singular_name' => $singular, 'search_items' => 'Search ' . strtolower($config['label']), 'all_items' => 'All ' . strtolower($config['label']), 'edit_item' => 'Edit ' . strtolower($singular), 'update_item' => 'Update ' . strtolower($singular), 'add_new_item' => 'Add ' . strtolower($singular), 'new_item_name' => 'New ' . strtolower($singular) . ' name', 'parent_item' => 'Parent group', 'parent_item_colon' => 'Parent group:', 'menu_name' => $config['label']),
            'show_in_rest' => false, 'show_in_menu' => false, 'show_admin_column' => in_array($config['taxonomy'], array('kb_event_type', 'kb_event_audience'), true),
            'hierarchical' => $config['taxonomy'] === 'kb_event_type', 'meta_box_cb' => false,
            'rewrite' => false, 'query_var' => false,
            // Retire, do not delete: saved revisions must still resolve their IDs.
            'capabilities' => array('manage_terms' => 'edit_others_kb_records', 'edit_terms' => 'edit_others_kb_records', 'delete_terms' => 'do_not_allow', 'assign_terms' => 'edit_kb_records'),
        ));
    }
}, 0); // SCF builds its field definitions during init priority 5.

function kb_event_terms($taxonomy) {
    $terms = get_terms(array('taxonomy' => $taxonomy, 'hide_empty' => false, 'orderby' => 'name'));
    return is_wp_error($terms) ? array() : $terms;
}

function kb_event_choices_validate($data, $old = array()) {
    foreach (kb_event_vocabularies() as $field => $config) {
        if (!array_key_exists($field, $data) || $data[$field] === null) { continue; }
        if (!is_array($data[$field]) || count($data[$field]) > ($field === 'regionIds' ? 1 : 100)) { return new WP_Error('kb_event_choices', 'Choose valid ' . strtolower($config['label']) . '.'); }
        foreach ($data[$field] as $id) {
            $term = is_string($id) && ctype_digit($id) ? get_term((int) $id, $config['taxonomy']) : null;
            if (!$term || is_wp_error($term)) { return new WP_Error('kb_event_choice_missing', 'A selected ' . strtolower($config['label']) . ' value no longer exists. Reload the editor.'); }
            if (get_term_meta($term->term_id, '_kb_retired', true) && !in_array($id, $old[$field] ?? array(), true)) { return new WP_Error('kb_event_choice_retired', '“' . $term->name . '” is retired. Choose an active value.'); }
        }
    }
    return true;
}

function kb_event_resolve_choices($row, $data) {
    foreach (kb_event_vocabularies() as $field => $config) {
        // An absent field means an unmigrated legacy record, not an empty selection.
        if (!isset($data[$field])) { continue; }
        $labels = array();
        foreach (array_unique($data[$field]) as $id) {
            $term = get_term((int) $id, $config['taxonomy']);
            if ($term && !is_wp_error($term)) { $labels[] = $term->name; }
        }
        if ($field === 'eventTypeIds') {
            $row['types'] = $labels; $row['type'] = implode(' / ', $labels);
            $groups = array();
            foreach ($data[$field] as $id) {
                $term = get_term((int) $id, $config['taxonomy']);
                if (!$term || is_wp_error($term)) { continue; }
                $ancestors = get_ancestors($term->term_id, $config['taxonomy'], 'taxonomy');
                $extra = array_filter(array_map('intval', (array) get_term_meta($term->term_id, '_kb_additional_groups', true)));
                $group_ids = array_merge($extra, $ancestors ? array(end($ancestors)) : ($extra ? array() : array($term->term_id)));
                foreach ($group_ids as $group_id) {
                    $group = get_term($group_id, $config['taxonomy']);
                    if ($group && !is_wp_error($group)) { $groups[] = $group->name; }
                }
            }
            $row['typeGroups'] = array_values(array_unique($groups));
        }
        if ($field === 'audienceIds') { $row['audiences'] = $labels; $row['audience'] = implode(', ', $labels); }
        if ($field === 'topicIds') { $row['tags'] = $labels; }
        if ($field === 'regionIds') { $row['region'] = $labels[0] ?? null; }
    }
    return $row;
}

function kb_event_sync_terms($post_id) {
    $data = get_post_meta($post_id, '_kb_data', true);
    $valid = kb_event_choices_validate(is_array($data) ? $data : array(), is_array($data) ? $data : array());
    if (is_wp_error($valid)) { return $valid; }
    foreach (kb_event_vocabularies() as $field => $config) {
        // Derived only. Restoring a pre-migration revision clears stale relationships.
        $result = wp_set_object_terms($post_id, array_map('intval', $data[$field] ?? array()), $config['taxonomy']);
        if (is_wp_error($result)) { return $result; }
    }
    return true;
}

function kb_event_details_validate($data, $old) {
    if (isset($data['pricingMode']) && !in_array($data['pricingMode'], array('none', 'range', 'tickets'), true)) { return new WP_Error('kb_event_pricing', 'Choose a valid pricing display.'); }
    // Do not block unrelated edits to historical records; validate changed details.
    foreach (array('lat' => array(-90, 90), 'lng' => array(-180, 180), 'capacity' => array(0, PHP_INT_MAX), 'priceMin' => array(0, PHP_INT_MAX), 'priceMax' => array(0, PHP_INT_MAX)) as $field => $bounds) {
        if (($data[$field] ?? null) === ($old[$field] ?? null) || !isset($data[$field])) { continue; }
        $value = $data[$field];
        if ($value < $bounds[0] || $value > $bounds[1] || ($field === 'capacity' && floor($value) != $value)) { return new WP_Error('kb_event_number', 'Check ' . kb_editor_label($field) . '.'); }
    }
    if (($data['timezone'] ?? null) !== ($old['timezone'] ?? null) && !empty($data['timezone'])) {
        try { new DateTimeZone($data['timezone']); } catch (Exception $e) { return new WP_Error('kb_event_timezone', 'Choose a valid event timezone.'); }
    }
    foreach (array(array('startDate', 'endDate'), array('priceMin', 'priceMax')) as [$start, $end]) {
        if (($data[$start] ?? null) === ($old[$start] ?? null) && ($data[$end] ?? null) === ($old[$end] ?? null)) { continue; }
        if (!isset($data[$start], $data[$end])) { continue; }
        $a = $start === 'startDate' ? strtotime($data[$start]) : $data[$start];
        $b = $end === 'endDate' ? strtotime($data[$end]) : $data[$end];
        if ($b < $a) { return new WP_Error('kb_event_range', kb_editor_label($end) . ' must not be before or below ' . strtolower(kb_editor_label($start)) . '.'); }
    }
    return true;
}

function kb_event_options() {
    $result = array('typeGroups' => array());
    foreach (kb_event_vocabularies() as $field => $config) {
        $terms = kb_event_terms($config['taxonomy']);
        // No counts, post IDs or unpublished content in the public vocabulary API.
        $result[$field] = array_map(function ($term) {
            return array('id' => (string) $term->term_id, 'label' => $term->name, 'retired' => (bool) get_term_meta($term->term_id, '_kb_retired', true));
        }, $terms);
        if ($field !== 'eventTypeIds') { continue; }
        foreach ($terms as $group) {
            if ($group->parent || get_term_meta($group->term_id, '_kb_additional_groups', true)) { continue; }
            $labels = array($group->name);
            foreach ($terms as $term) {
                $ancestors = get_ancestors($term->term_id, $config['taxonomy'], 'taxonomy');
                $extra = array_map('intval', (array) get_term_meta($term->term_id, '_kb_additional_groups', true));
                if (in_array($group->term_id, $ancestors, true) || in_array($group->term_id, $extra, true)) { $labels[] = $term->name; }
            }
            $result['typeGroups'][] = array('id' => (string) $group->term_id, 'label' => $group->name, 'tags' => array_values(array_unique($labels)));
        }
    }
    return $result;
}

// Explicit staff operation. Each completed record remains consistent on interruption;
// the source is retired only after all records succeed, so a partial run can be retried.
function kb_event_replace_choice($field, $from, $to) {
    if (!current_user_can('edit_others_kb_records')) { return new WP_Error('kb_forbidden', 'Only editors can reassign event options.'); }
    $config = kb_event_vocabularies()[$field] ?? null;
    $source = $config ? get_term($from, $config['taxonomy']) : null;
    $target = $config ? get_term($to, $config['taxonomy']) : null;
    if (!$source || !$target || is_wp_error($source) || is_wp_error($target) || $from === $to || get_term_meta($to, '_kb_retired', true)) { return new WP_Error('kb_replace_choice', 'Choose two different options in the same vocabulary, with an active replacement.'); }
    global $wpdb;
    $ids = $wpdb->get_col("SELECT ID FROM {$wpdb->posts} WHERE post_type='kb_events' AND post_status<>'auto-draft' ORDER BY ID");
    $count = 0;
    foreach ($ids as $id) {
        $old = get_post_meta($id, '_kb_data', true);
        if (!in_array((string) $from, $old[$field] ?? array(), true)) { continue; }
        wp_save_post_revision($id);
        $data = $old;
        $data[$field] = array_values(array_unique(array_map(function ($value) use ($from, $to) { return $value === (string) $from ? (string) $to : $value; }, $old[$field])));
        // Compare-and-swap: never overwrite a concurrent editor's metadata.
        if (!update_post_meta($id, '_kb_data', wp_slash($data), $old)) { return new WP_Error('kb_replace_conflict', $count . ' events reassigned. An event changed during this operation; reload and try again. Source not retired.'); }
        $result = kb_content_index($id);
        if (is_wp_error($result)) {
            update_post_meta($id, '_kb_data', wp_slash($old), $data); kb_content_index($id);
            return new WP_Error('kb_replace_index', $count . ' events reassigned. Reindex failed; source not retired. ' . $result->get_error_message());
        }
        wp_save_post_revision($id); $count++;
    }
    update_term_meta($from, '_kb_retired', true);
    return $count;
}

add_action('admin_post_kb_event_replace', function () {
    if (!current_user_can('edit_others_kb_records')) { wp_die('Only editors can reassign event options.', '', array('response' => 403)); }
    check_admin_referer('kb_event_replace');
    if (empty($_POST['confirm'])) { wp_die('Confirm the reassignment first.'); }
    $result = kb_event_replace_choice(sanitize_text_field(wp_unslash($_POST['vocabulary'] ?? '')), absint($_POST['from'] ?? 0), absint($_POST['to'] ?? 0));
    if (is_wp_error($result)) { wp_die(esc_html($result->get_error_message()), 'Event options', array('back_link' => true)); }
    wp_safe_redirect(add_query_arg(array('page' => 'kb-event-options', 'reassigned' => $result), admin_url('admin.php'))); exit;
});

add_action('rest_api_init', function () {
    register_rest_route('kb/v1', '/event-options', array('methods' => 'GET', 'permission_callback' => '__return_true', 'callback' => function () {
        $response = rest_ensure_response(kb_event_options());
        $response->header('Cache-Control', 'no-store');
        return $response;
    }));
});

function kb_event_term_fields($term) {
    $taxonomy = is_object($term) ? $term->taxonomy : $term;
    $id = is_object($term) ? $term->term_id : 0;
    $edit = (bool) $id;
    $open = $edit ? '<tr class="form-field"><th scope="row">Availability</th><td>' : '<div class="form-field">';
    echo $open;
    wp_nonce_field('kb_event_vocabulary', 'kb_event_vocabulary_nonce');
    echo '<label><input type="checkbox" name="kb_retired" value="1" ' . checked((bool) get_term_meta($id, '_kb_retired', true), true, false) . '> Retire this option</label><p class="description">Retired options remain on existing events and in revisions, but cannot be selected for new assignments. Clear this checkbox to restore the option.</p>';
    if ($taxonomy === 'kb_event_type') {
        echo '<p><strong>Also include in these filter groups</strong></p><p class="description">Optional additional groups, beyond the Parent selected above. Existing Festival events belong to both celebration and film groups.</p>';
        $selected = array_map('intval', (array) get_term_meta($id, '_kb_additional_groups', true));
        foreach (kb_event_terms($taxonomy) as $group) {
            if ($group->parent || $group->term_id === $id) { continue; }
            echo '<label style="display:block"><input type="checkbox" name="kb_additional_groups[]" value="' . esc_attr($group->term_id) . '" ' . checked(in_array($group->term_id, $selected, true), true, false) . '> ' . esc_html($group->name) . '</label>';
        }
    }
    echo $edit ? '</td></tr>' : '</div>';
}

foreach (kb_event_vocabularies() as $config) {
    add_action($config['taxonomy'] . '_edit_form_fields', 'kb_event_term_fields');
    add_action($config['taxonomy'] . '_add_form_fields', 'kb_event_term_fields');
    add_filter('manage_edit-' . $config['taxonomy'] . '_columns', function ($columns) { $columns['kb_availability'] = 'Availability'; return $columns; });
    add_filter('manage_' . $config['taxonomy'] . '_custom_column', function ($value, $column, $id) { return $column === 'kb_availability' ? (get_term_meta($id, '_kb_retired', true) ? 'Retired' : 'Active') : $value; }, 10, 3);
}
add_action('saved_term', function ($id, $tt_id, $taxonomy) {
    if (!in_array($taxonomy, array_column(kb_event_vocabularies(), 'taxonomy'), true) || !current_user_can('edit_others_kb_records') || !wp_verify_nonce(sanitize_text_field(wp_unslash($_POST['kb_event_vocabulary_nonce'] ?? '')), 'kb_event_vocabulary')) { return; }
    update_term_meta($id, '_kb_retired', !empty($_POST['kb_retired']));
    if ($taxonomy === 'kb_event_type') {
        $groups = array();
        foreach ((array) ($_POST['kb_additional_groups'] ?? array()) as $group_id) {
            $group = get_term(absint($group_id), $taxonomy);
            if ($group && !is_wp_error($group) && !$group->parent && $group->term_id !== $id) { $groups[] = (string) $group->term_id; }
        }
        update_term_meta($id, '_kb_additional_groups', array_values(array_unique($groups)));
    }
}, 10, 3);

add_action('admin_menu', function () {
    add_submenu_page('knowledge-basket', 'Event options', 'Event options', 'edit_others_kb_records', 'kb-event-options', function () {
        echo '<div class="wrap"><h1>Event options</h1><p>Manage the choices shared by the event editor and public filters. Rename an option without relinking events. Retire an option instead of deleting its history.</p><ul>';
        foreach (kb_event_vocabularies() as $config) {
            echo '<li><a class="button" href="' . esc_url(admin_url('edit-tags.php?taxonomy=' . $config['taxonomy'] . '&post_type=kb_events')) . '">' . esc_html($config['label']) . '</a></li>';
        }
        echo '</ul><h2>Event type groups</h2><p>Top-level event types become public filter groups. Add child types using the native Parent control. Select the most specific types on an event; there is no separate primary type field. Additional group membership handles types that belong in more than one group.</p><p>Vocabulary assignments are included in event revisions. Restoring a revision restores its selections, using the current option names.</p>';
        if (isset($_GET['reassigned'])) { echo '<div class="notice notice-success"><p>' . absint($_GET['reassigned']) . ' events reassigned; the old option is retired.</p></div>'; }
        echo '<h2>Reassign and retire an option</h2><p>Moves current event selections to a replacement. Historical revisions are preserved. This does not merge or delete records. Each completed event is saved separately; if interrupted, resolve the error and retry.</p>';
        foreach (kb_event_vocabularies() as $field => $config) {
            echo '<form method="post" action="' . esc_url(admin_url('admin-post.php')) . '"><h3>' . esc_html($config['label']) . '</h3>';
            wp_nonce_field('kb_event_replace');
            echo '<input type="hidden" name="action" value="kb_event_replace"><input type="hidden" name="vocabulary" value="' . esc_attr($field) . '">';
            foreach (array('from' => 'Replace', 'to' => 'With') as $key => $label) {
                echo '<label>' . esc_html($label) . ' <select name="' . esc_attr($key) . '" required><option value="">Choose an option</option>';
                foreach (kb_event_terms($config['taxonomy']) as $term) {
                    $retired = get_term_meta($term->term_id, '_kb_retired', true);
                    if ($key === 'to' && $retired) { continue; }
                    echo '<option value="' . esc_attr($term->term_id) . '">' . esc_html($term->name . ($retired ? ' (retired)' : '')) . '</option>';
                }
                echo '</select></label> ';
            }
            echo '<p><label><input type="checkbox" name="confirm" value="1" required> Reassign current selections and retire the old option.</label></p>';
            submit_button('Reassign ' . strtolower($config['label']), 'secondary', 'kb-reassign-' . $field, false);
            echo '</form>';
        }
        echo '</div>';
    });
}, 111);

add_filter('parent_file', function ($parent) { $screen = get_current_screen(); return $screen && in_array($screen->taxonomy, array_column(kb_event_vocabularies(), 'taxonomy'), true) ? 'knowledge-basket' : $parent; });
add_filter('submenu_file', function ($submenu) { $screen = get_current_screen(); return $screen && in_array($screen->taxonomy, array_column(kb_event_vocabularies(), 'taxonomy'), true) ? 'kb-event-options' : $submenu; });
