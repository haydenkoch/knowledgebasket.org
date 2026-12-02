<?php
// Native editorial storage. Public reads use the indexed, visibility-checked API below.
if (!defined('ABSPATH')) { exit; }

function kb_content_contract() {
    static $contract;
    if (!$contract) { $contract = json_decode(file_get_contents(__DIR__ . '/content-contract.json'), true, 512, JSON_THROW_ON_ERROR); }
    return $contract['entities'];
}

function kb_content_install() {
    global $wpdb;
    require_once ABSPATH . 'wp-admin/includes/upgrade.php';
    $charset = $wpdb->get_charset_collate();
    dbDelta("CREATE TABLE {$wpdb->prefix}kb_records (
        id char(36) NOT NULL,
        post_id bigint unsigned NOT NULL,
        kind varchar(24) NOT NULL,
        slug varchar(191) NOT NULL,
        organization_id char(36) DEFAULT NULL,
        venue_id char(36) DEFAULT NULL,
        redpage_org char(36) DEFAULT NULL,
        unlisted tinyint NOT NULL DEFAULT 0,
        visibility varchar(16) NOT NULL DEFAULT 'public',
        start_at datetime DEFAULT NULL,
        end_at datetime DEFAULT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY post_id (post_id),
        UNIQUE KEY kind_slug (kind,slug),
        UNIQUE KEY redpage_org (redpage_org),
        KEY public_kind (kind,visibility,unlisted),
        KEY organization_id (organization_id),
        KEY venue_id (venue_id),
        KEY active_window (kind,end_at,start_at)
    ) $charset;");
    update_option('kb_content_schema_version', 1, false);
    foreach (array('administrator', 'editor') as $role_name) {
        $role = get_role($role_name);
        if (!$role) { continue; }
        foreach (array('edit_kb_records', 'edit_others_kb_records', 'edit_private_kb_records', 'edit_published_kb_records', 'publish_kb_records', 'read_private_kb_records', 'delete_kb_records', 'delete_private_kb_records', 'delete_published_kb_records', 'delete_others_kb_records') as $cap) { $role->add_cap($cap); }
    }
}
add_action('admin_init', function () {
    if (get_option('kb_content_schema_version') !== '1' && (int) get_option('kb_content_schema_version') !== 1) { kb_content_install(); }
});

function kb_content_register() {
    foreach (kb_content_contract() as $kind => $config) {
        $singular = array('organizations' => 'Organization', 'venues' => 'Venue', 'events' => 'Event', 'funding' => 'Funding opportunity', 'jobs' => 'Job', 'toolbox' => 'Resource', 'redpages' => 'Business listing')[$kind];
        register_post_type($config['postType'], array(
            'label' => $config['label'], 'public' => false, 'show_ui' => true,
            'labels' => array('name' => $config['label'], 'singular_name' => $singular, 'add_new' => 'Add new', 'add_new_item' => 'Add ' . strtolower($singular), 'edit_item' => 'Edit ' . strtolower($singular), 'search_items' => 'Search ' . strtolower($config['label']), 'all_items' => $config['label']),
            'show_in_menu' => 'knowledge-basket', 'show_in_rest' => true, 'publicly_queryable' => false,
            'exclude_from_search' => true, 'rewrite' => false,
            'supports' => array('title', 'editor', 'revisions', 'thumbnail', 'custom-fields', 'author'),
            'capability_type' => array('kb_record', 'kb_records'), 'map_meta_cap' => true,
            'menu_icon' => $kind === 'events' ? 'dashicons-calendar-alt' : 'dashicons-database',
        ));
        register_post_meta($config['postType'], '_kb_data', array(
            'type' => 'object', 'single' => true, 'revisions_enabled' => true,
            'show_in_rest' => array('schema' => kb_editor_meta_schema($kind)),
            'auth_callback' => function ($allowed, $key, $id) { return current_user_can('edit_post', $id); },
        ));
    }
    foreach (array('rejected', 'cancelled', 'closed') as $state) {
        register_post_status('kb_' . $state, array('label' => ucfirst($state), 'public' => false, 'show_in_admin_all_list' => true, 'show_in_admin_status_list' => true));
    }
}
add_action('init', 'kb_content_register');

function kb_content_kind($post_type) {
    foreach (kb_content_contract() as $kind => $config) { if ($config['postType'] === $post_type) { return $kind; } }
    return null;
}

function kb_content_uuid($value) {
    return is_string($value) && preg_match('/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/D', $value);
}

function kb_content_validate($kind, $input) {
    $config = kb_content_contract()[$kind] ?? null;
    if (!$config || !is_array($input)) { return new WP_Error('kb_invalid_record', 'Unknown record type.'); }
    $result = array();
    foreach ($input as $key => $value) {
        // Organizations and venues did not have a legacy moderation column.
        if ($key === 'status') {
            if (!in_array($value, array('published', 'pending', 'draft', 'rejected', 'cancelled', 'closed'), true)) { return new WP_Error('kb_invalid_status', 'Invalid publication status.'); }
            $result[$key] = $value;
            continue;
        }
        if ($key === 'visibility') {
            if (!in_array($value, array('public', 'private'), true)) { return new WP_Error('kb_invalid_field', 'Invalid visibility.'); }
            $result[$key] = $value;
            continue;
        }
        $field = $config['fields'][$key] ?? null;
        if (!$field) { return new WP_Error('kb_invalid_field', 'Unknown field: ' . $key); }
        if ($value === null || $value === '') { $result[$key] = null; continue; }
        $type = $field['type'];
        $valid = ($type === 'string' && is_string($value)) || ($type === 'number' && is_numeric($value)) ||
            ($type === 'boolean' && is_bool($value)) || ($type === 'date' && is_string($value) && strtotime($value) !== false) ||
            ($type === 'array' && is_array($value) && array_is_list($value) && count(array_filter($value, 'is_string')) === count($value)) ||
            ($type === 'json' && (is_array($value) || is_object($value)));
        if (!$valid || (($field['format'] ?? null) === 'uuid' && !kb_content_uuid($value))) {
            return new WP_Error('kb_invalid_field', 'Invalid value for ' . $key);
        }
        if ($type === 'string') {
            $value = in_array($key, array('description', 'body', 'qualifications', 'applicationInstructions'), true) ? wp_kses_post($value) : sanitize_textarea_field($value);
            if (preg_match('/(Url|website)$/i', $key)) {
                if ($kind === 'jobs' && $key === 'applyUrl' && preg_match('~^mailto:~i', $value)) {
                    $address = rawurldecode(explode('?', substr($value, 7), 2)[0]);
                    if (!is_email($address)) { return new WP_Error('kb_invalid_url', 'Use a valid application email address.'); }
                    $value = esc_url_raw($value, array('mailto'));
                } else {
                    if (!preg_match('~^https?://~i', $value)) { return new WP_Error('kb_invalid_url', 'Use an absolute HTTP(S) URL for ' . $key); }
                    $value = esc_url_raw($value, array('http', 'https'));
                }
            }
        }
        if ($type === 'date') { $value = gmdate('c', strtotime($value)); }
        if ($type === 'number') { $value = 0 + $value; }
        if ($type === 'array') { $value = array_map('sanitize_text_field', $value); }
        if ($type === 'json') {
            $shape = kb_content_json($key, $value);
            if (is_wp_error($shape)) { return $shape; }
            $value = $shape;
        }
        $result[$key] = $value;
    }
    return $result;
}

function kb_content_json($key, $value) {
    $invalid = new WP_Error('kb_invalid_json', 'Invalid structured field: ' . $key);
    if ($key === 'socialLinks') {
        if (is_object($value)) { $value = (array) $value; }
        if (!is_array($value) || (count($value) && array_is_list($value))) { return $invalid; }
        foreach ($value as $name => $url) {
            if (!is_string($url) || !preg_match('~^https?://~i', $url)) { return $invalid; }
            $value[$name] = esc_url_raw($url, array('http', 'https'));
        }
        return $value;
    }
    if (!is_array($value) || !array_is_list($value) || count($value) > 100) { return $invalid; }
    foreach ($value as $entry) {
        if ($key === 'imageUrls') {
            if (!is_string($entry) || !preg_match('~^https?://~i', $entry)) { return $invalid; }
        } elseif ($key === 'pricingTiers') {
            if (!is_array($entry) || !is_string($entry['label'] ?? null) || !is_numeric($entry['price'] ?? null) || $entry['price'] < 0) { return $invalid; }
        } elseif ($key === 'businessHours') {
            if (!is_array($entry)) { return $invalid; }
            foreach (array('day', 'open', 'close') as $field) { if (!is_string($entry[$field] ?? null)) { return $invalid; } }
        }
    }
    return $value;
}

function kb_content_record($post_id, $public = false) {
    global $wpdb;
    $post = get_post($post_id);
    $kind = $post ? kb_content_kind($post->post_type) : null;
    if (!$kind) { return null; }
    $config = kb_content_contract()[$kind];
    $data = get_post_meta($post_id, '_kb_data', true);
    $data = is_array($data) ? $data : array();
    $row = array();
    foreach ($config['fields'] as $key => $field) { $row[$key] = $data[$key] ?? $field['default'] ?? null; }
    $row['id'] = get_post_meta($post_id, '_kb_id', true);
    $row['slug'] = $post->post_name;
    $row[$config['titleField']] = $post->post_title;
    $row['description'] = kb_editor_render_content($post->post_content);
    $row['status'] = $post->post_status === 'publish' ? 'published' : preg_replace('/^kb_/', '', $post->post_status);
    $row['visibility'] = $data['visibility'] ?? 'public';
    $row['createdAt'] = $data['createdAt'] ?? get_post_time('c', true, $post);
    $row['updatedAt'] = get_post_modified_time('c', true, $post);
    if ($kind === 'events') { $row = kb_event_resolve_choices($row, $data); }
    if ($public) {
        if ($kind === 'events') {
            if (isset($data['registrationRequired']) && !$data['registrationRequired']) {
                foreach (array('registrationUrl', 'registrationDeadline', 'waitlistUrl') as $field) { $row[$field] = null; }
            }
            if (($data['pricingMode'] ?? null) === 'tickets') {
                $prices = array_column($data['pricingTiers'] ?? array(), 'price');
                $row['priceMin'] = $prices ? min($prices) : null; $row['priceMax'] = $prices ? max($prices) : null;
            } elseif (isset($data['pricingMode'])) {
                $row['pricingTiers'] = array();
                if ($data['pricingMode'] === 'none') { $row['priceMin'] = null; $row['priceMax'] = null; }
            }
        }
        foreach ($config['fields'] as $key => $field) { if ($field['private']) { $row[$key] = null; } }
        foreach (array('organization' => 'organizations', 'venue' => 'venues') as $relation => $target) {
            $uuid = $row[$relation . 'Id'] ?? null;
            if (!$uuid) { continue; }
            // Relation labels must not reveal a private record or its private parent.
            $related = $wpdb->get_row($wpdb->prepare("SELECT p.post_title,p.post_name FROM {$wpdb->prefix}kb_records r JOIN {$wpdb->posts} p ON p.ID=r.post_id LEFT JOIN {$wpdb->prefix}kb_records o ON o.id=r.organization_id AND o.kind='organizations' LEFT JOIN {$wpdb->posts} op ON op.ID=o.post_id WHERE r.id=%s AND r.kind=%s AND p.post_status='publish' AND p.post_password='' AND r.visibility='public' AND r.unlisted=0 AND (r.organization_id IS NULL OR (o.id IS NOT NULL AND op.post_status='publish' AND op.post_password='' AND o.visibility='public' AND o.unlisted=0))", $uuid, $target));
            if ($related) {
                $row[$relation . 'Name'] = $related->post_title;
                $row[$relation . 'Slug'] = $related->post_name;
                if ($kind === 'events' && $relation === 'organization') { $row['hostOrg'] = $related->post_title; }
                if ($kind === 'events' && $relation === 'venue' && isset($data['overrideVenueDetails']) && !$data['overrideVenueDetails']) {
                    $venue_id = $wpdb->get_var($wpdb->prepare("SELECT post_id FROM {$wpdb->prefix}kb_records WHERE id=%s AND kind='venues'", $uuid));
                    $venue = get_post_meta($venue_id, '_kb_data', true);
                    $row['location'] = $related->post_title;
                    foreach (array('address', 'lat', 'lng') as $field) { $row[$field] = $venue[$field] ?? null; }
                }
            }
        }
    }
    return $row;
}

function kb_content_index($post_id) {
    global $wpdb;
    $post = get_post($post_id);
    $kind = $post ? kb_content_kind($post->post_type) : null;
    if (!$kind || wp_is_post_revision($post_id) || $post->post_status === 'auto-draft') { return true; }
    $id = get_post_meta($post_id, '_kb_id', true);
    if (!$id) { $id = wp_generate_uuid4(); update_post_meta($post_id, '_kb_id', $id); }
    $data = kb_content_record($post_id);
    if ($post->post_status === 'publish') {
        foreach (kb_content_contract()[$kind]['fields'] as $key => $field) {
            if ($field['required'] && ($data[$key] === null || $data[$key] === '')) { return new WP_Error('kb_required_field', 'Required for publication: ' . $key); }
        }
    }
    foreach (array('organizationId' => 'organizations', 'venueId' => 'venues', 'parentEventId' => 'events') as $field => $target) {
        if (empty($data[$field])) { continue; }
        $exists = $wpdb->get_var($wpdb->prepare("SELECT id FROM {$wpdb->prefix}kb_records WHERE id = %s AND kind = %s", $data[$field], $target));
        if (!$exists || $data[$field] === $id) { return new WP_Error('kb_invalid_relation', 'Missing or invalid relation: ' . $field); }
    }
    if ($kind === 'redpages' && empty($data['organizationId']) && in_array($post->post_status, array('publish', 'pending'), true)) { return new WP_Error('kb_missing_organization', 'Red Pages requires an organization.'); }
    $record = array(
        'id' => $id, 'post_id' => $post_id, 'kind' => $kind, 'slug' => $post->post_name,
        'organization_id' => $data['organizationId'] ?? null, 'venue_id' => $data['venueId'] ?? null,
        'redpage_org' => $kind === 'redpages' ? $data['organizationId'] : null,
        'unlisted' => empty($data['unlisted']) ? 0 : 1, 'visibility' => $data['visibility'],
        'start_at' => empty($data['startDate']) ? null : gmdate('Y-m-d H:i:s', strtotime($data['startDate'])),
        'end_at' => empty($data['endDate']) ? null : gmdate('Y-m-d H:i:s', strtotime($data['endDate'])),
    );
    $existing = $wpdb->get_row($wpdb->prepare("SELECT id,post_id FROM {$wpdb->prefix}kb_records WHERE id = %s", $id));
    if ($existing && (int) $existing->post_id !== (int) $post_id) { return new WP_Error('kb_duplicate_id', 'This content ID is already in use.'); }
    $ok = $existing ? $wpdb->update($wpdb->prefix . 'kb_records', $record, array('id' => $id)) : $wpdb->insert($wpdb->prefix . 'kb_records', $record);
    if ($ok === false) { return new WP_Error('kb_index_failed', 'Content ID, slug or organization already exists, or the index is unavailable.'); }
    return $kind === 'events' ? kb_event_sync_terms($post_id) : true;
}

function kb_content_boxes($post_type, $post) {
    if (!kb_content_kind($post_type)) { return; }
    add_meta_box('kb-structured', 'Knowledge Basket fields', 'kb_content_fields_box', $post_type, 'normal', 'high');
}
// Gutenberg owns structured editing; the legacy box is retained only for import diagnostics.

function kb_content_fields_box($post) {
    $kind = kb_content_kind($post->post_type);
    $row = kb_content_record($post->ID);
    wp_nonce_field('kb_save_content', 'kb_content_nonce');
    echo '<p>Stable content ID: <code>' . esc_html($row['id'] ?: 'Assigned on save') . '</code></p>';
    echo '<p><label>Visibility <select name="kb_visibility"><option value="public">Public</option><option value="private" ' . selected($row['visibility'], 'private', false) . '>Private</option></select></label></p>';
    echo '<table class="form-table">';
    foreach (kb_content_contract()[$kind]['fields'] as $name => $field) {
        if (!$field['editable']) { continue; }
        if ($field['private'] && !current_user_can('edit_others_kb_records')) { continue; }
        $value = $row[$name] ?? '';
        $label = ucfirst(preg_replace('/([a-z])([A-Z])/', '$1 $2', $name));
        echo '<tr><th><label for="kb-' . esc_attr($name) . '">' . esc_html($label) . '</label></th><td>';
        $attrs = ' id="kb-' . esc_attr($name) . '" name="kb_fields[' . esc_attr($name) . ']"';
        if ($field['type'] === 'boolean') {
            echo '<input type="hidden" name="kb_fields[' . esc_attr($name) . ']" value="0"><input type="checkbox"' . $attrs . ' value="1" ' . checked((bool) $value, true, false) . '>';
        } elseif (isset($field['reference'])) {
            $choices = get_posts(array('post_type' => kb_content_contract()[$field['reference']]['postType'], 'post_status' => array('publish', 'draft', 'pending'), 'numberposts' => 500, 'orderby' => 'title', 'order' => 'ASC'));
            echo '<select' . $attrs . '><option value="">None</option>';
            foreach ($choices as $choice) {
                $uuid = get_post_meta($choice->ID, '_kb_id', true);
                if (!$uuid || $choice->ID === $post->ID) { continue; }
                echo '<option value="' . esc_attr($uuid) . '" ' . selected($value, $uuid, false) . '>' . esc_html($choice->post_title) . '</option>';
            }
            echo '</select>';
        } elseif (in_array($field['type'], array('array', 'json'), true)) {
            echo '<textarea class="large-text code" rows="3"' . $attrs . '>' . esc_textarea($value === '' ? '' : wp_json_encode($value, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES)) . '</textarea><p class="description">JSON ' . esc_html($field['type']) . '.</p>';
        } else {
            $type = $field['type'] === 'number' ? 'number' : 'text';
            echo '<input class="regular-text" type="' . $type . '" step="any"' . $attrs . ' value="' . esc_attr($value) . '">';
            if ($field['type'] === 'date') { echo '<p class="description">ISO date and time, including timezone. Example: 2027-06-01T09:00:00-07:00</p>'; }
        }
        echo '</td></tr>';
    }
    echo '</table>';
}

function kb_content_save($post_id, $post) {
    $kind = kb_content_kind($post->post_type);
    if (!$kind || wp_is_post_revision($post_id) || (defined('DOING_AUTOSAVE') && DOING_AUTOSAVE)) { return; }
    // Core REST persists metadata after save_post. Index only once that metadata is saved.
    if (defined('REST_REQUEST') && REST_REQUEST) { return; }
    if (isset($_POST['kb_content_nonce'])) {
        if (!wp_verify_nonce(sanitize_text_field(wp_unslash($_POST['kb_content_nonce'])), 'kb_save_content') || !current_user_can('edit_post', $post_id)) { return; }
        $input = wp_unslash($_POST['kb_fields'] ?? array());
        if (!is_array($input)) { return; }
        $data = get_post_meta($post_id, '_kb_data', true);
        $data = is_array($data) ? $data : array();
        foreach (kb_content_contract()[$kind]['fields'] as $key => $field) {
            if (!$field['editable'] || !array_key_exists($key, $input) || ($field['private'] && !current_user_can('edit_others_kb_records'))) { continue; }
            $value = $input[$key];
            if ($field['type'] === 'boolean') { $value = $value === '1'; }
            elseif (in_array($field['type'], array('array', 'json'), true) && $value !== '') {
                $value = json_decode($value, true);
                if (json_last_error() !== JSON_ERROR_NONE) { kb_content_save_failed($post_id, 'Invalid JSON in ' . $key); return; }
            }
            $data[$key] = $value;
        }
        $data['visibility'] = sanitize_text_field(wp_unslash($_POST['kb_visibility'] ?? 'public'));
        $validated = kb_content_validate($kind, $data);
        if (is_wp_error($validated)) { kb_content_save_failed($post_id, $validated->get_error_message()); return; }
        update_post_meta($post_id, '_kb_data', $validated);
    }
    $result = kb_content_index($post_id);
    if (is_wp_error($result)) { kb_content_save_failed($post_id, $result->get_error_message()); }
}
add_action('save_post', 'kb_content_save', 20, 2);

function kb_content_save_failed($post_id, $message) {
    global $wpdb;
    // Fail closed: a partially edited post must never become public.
    $wpdb->update($wpdb->posts, array('post_status' => 'draft'), array('ID' => $post_id));
    clean_post_cache($post_id);
    set_transient('kb_content_error_' . get_current_user_id(), $message, 60);
}
add_action('admin_notices', function () {
    $key = 'kb_content_error_' . get_current_user_id();
    $message = get_transient($key);
    if ($message) { delete_transient($key); echo '<div class="notice notice-error"><p>Saved as draft: ' . esc_html($message) . '</p></div>'; }
});
add_action('before_delete_post', function ($id) { global $wpdb; $wpdb->delete($wpdb->prefix . 'kb_records', array('post_id' => $id)); });

function kb_content_public($request) {
    global $wpdb;
    $kind = $request['kind'];
    if (!isset(kb_content_contract()[$kind])) { return new WP_Error('kb_unknown_kind', 'Unknown content type.', array('status' => 404)); }
    $page = max(1, (int) $request->get_param('page'));
    $limit = max(1, min(100, (int) ($request->get_param('per_page') ?: 50)));
    if ($page > 10000) { return new WP_Error('kb_page_limit', 'Page limit exceeded.', array('status' => 400)); }
    $where = array("r.kind = %s", "p.post_status = 'publish'", "p.post_password = ''", "r.unlisted = 0", "r.visibility = 'public'");
    $args = array($kind);
    // Parent organization visibility is enforced even when the child's index is unchanged.
    $where[] = "(r.organization_id IS NULL OR (o.id IS NOT NULL AND op.post_status = 'publish' AND op.post_password = '' AND o.visibility = 'public' AND o.unlisted = 0))";
    foreach (array('id' => 'id', 'slug' => 'slug', 'organization_id' => 'organization_id', 'venue_id' => 'venue_id') as $param => $column) {
        $value = $request->get_param($param);
        if ($value !== null) {
            if (!is_string($value) || strlen($value) > 191) { return new WP_Error('kb_invalid_filter', 'Invalid filter.', array('status' => 400)); }
            $where[] = "r.$column = %s"; $args[] = $value;
        }
    }
    if ($request->get_param('future') === '1' && $kind === 'events') { $where[] = 'COALESCE(r.end_at,r.start_at) >= UTC_TIMESTAMP()'; }
    $query = $request->get_param('q');
    if ($query !== null) {
        if (!is_string($query) || strlen($query) > 200) { return new WP_Error('kb_invalid_query', 'Invalid query.', array('status' => 400)); }
        $where[] = '(p.post_title LIKE %s OR p.post_content LIKE %s)';
        $pattern = '%' . $wpdb->esc_like($query) . '%'; $args[] = $pattern; $args[] = $pattern;
    }
    $from = "FROM {$wpdb->prefix}kb_records r JOIN {$wpdb->posts} p ON p.ID=r.post_id LEFT JOIN {$wpdb->prefix}kb_records o ON o.id=r.organization_id AND o.kind='organizations' LEFT JOIN {$wpdb->posts} op ON op.ID=o.post_id WHERE " . implode(' AND ', $where);
    $total = (int) $wpdb->get_var($wpdb->prepare("SELECT COUNT(*) $from", $args));
    if ($wpdb->last_error) { return new WP_Error('kb_content_unavailable', 'Content index unavailable.', array('status' => 503)); }
    $ids = $wpdb->get_col($wpdb->prepare("SELECT r.post_id $from ORDER BY r.id ASC LIMIT %d OFFSET %d", array_merge($args, array($limit, ($page - 1) * $limit))));
    if ($wpdb->last_error) { return new WP_Error('kb_content_unavailable', 'Content index unavailable.', array('status' => 503)); }
    $rows = array_map(function ($id) { return kb_content_record($id, true); }, $ids);
    return new WP_REST_Response(array('items' => $rows, 'page' => $page, 'total' => $total, 'pages' => (int) ceil($total / $limit)), 200, array('Cache-Control' => 'no-store'));
}
add_action('rest_api_init', function () {
    register_rest_route('kb/v1', '/content/(?P<kind>[a-z]+)', array('methods' => 'GET', 'callback' => 'kb_content_public', 'permission_callback' => '__return_true'));
});

// Import is deliberately CLI-only. It cannot be called by anonymous REST clients.
function kb_content_import_record($kind, $input) {
    global $wpdb;
    $data = kb_content_validate($kind, $input);
    if (is_wp_error($data)) { return $data; }
    $config = kb_content_contract()[$kind];
    if (!kb_content_uuid($data['id'] ?? null) || empty($data['slug']) || empty($data[$config['titleField']])) { return new WP_Error('kb_missing_identity', 'An ID, slug and title/name are required.'); }
    $statuses = array('published' => 'publish', 'pending' => 'pending', 'draft' => 'draft', 'rejected' => 'kb_rejected', 'cancelled' => 'kb_cancelled', 'closed' => 'kb_closed');
    $state = $data['status'] ?? 'draft';
    if (!isset($statuses[$state])) { return new WP_Error('kb_invalid_status', 'Unsupported content status.'); }
    $existing = $wpdb->get_row($wpdb->prepare("SELECT * FROM {$wpdb->prefix}kb_records WHERE id=%s", $data['id']));
    if ($existing && $existing->kind !== $kind) { return new WP_Error('kb_kind_conflict', 'Existing ID belongs to another content type.'); }
    // Recover a draft left by an interrupted or failed import before creating another post.
    if (!$existing) {
        $drafts = get_posts(array('post_type' => $config['postType'], 'post_status' => array('publish', 'draft', 'pending', 'private', 'trash', 'kb_rejected', 'kb_cancelled', 'kb_closed'), 'meta_key' => '_kb_id', 'meta_value' => $data['id'], 'numberposts' => 2));
        if (count($drafts) > 1) { return new WP_Error('kb_duplicate_identity', 'Multiple native records have this ID. Repair them before import.'); }
        if ($drafts) { $existing = (object) array('post_id' => $drafts[0]->ID, 'kind' => $kind); }
    }
    if ($state === 'published') {
        foreach ($config['fields'] as $key => $field) {
            if (in_array($key, array('createdAt', 'updatedAt'), true)) { continue; }
            $value = $data[$key] ?? $field['default'] ?? null;
            if ($field['required'] && ($value === null || $value === '')) { return new WP_Error('kb_required_field', 'Required for publication: ' . $key); }
        }
    }
    foreach (array('organizationId' => 'organizations', 'venueId' => 'venues', 'parentEventId' => 'events') as $field => $target) {
        if (empty($data[$field])) { continue; }
        if ($data[$field] === $data['id'] || !$wpdb->get_var($wpdb->prepare("SELECT id FROM {$wpdb->prefix}kb_records WHERE id=%s AND kind=%s", $data[$field], $target))) { return new WP_Error('kb_invalid_relation', 'Missing or invalid relation: ' . $field); }
    }
    if ($kind === 'redpages') {
        if (empty($data['organizationId'])) { return new WP_Error('kb_missing_organization', 'Red Pages requires an organization.'); }
        if ($wpdb->get_var($wpdb->prepare("SELECT id FROM {$wpdb->prefix}kb_records WHERE redpage_org=%s AND id<>%s", $data['organizationId'], $data['id']))) { return new WP_Error('kb_duplicate_organization', 'Organization already has a Red Pages extension.'); }
    }
    $slug_conflict = $wpdb->get_var($wpdb->prepare("SELECT id FROM {$wpdb->prefix}kb_records WHERE kind=%s AND slug=%s AND id<>%s", $kind, $data['slug'], $data['id']));
    if ($slug_conflict) { return new WP_Error('kb_slug_conflict', 'Slug already belongs to another ID.'); }
    $post = array('post_type' => $config['postType'], 'post_title' => $data[$config['titleField']], 'post_name' => $data['slug'], 'post_content' => $data['description'] ?? '', 'post_status' => 'draft');
    if ($existing) { $post['ID'] = (int) $existing->post_id; }
    $post['meta_input'] = array('_kb_id' => $data['id'], '_kb_data' => $data);
    $id = wp_insert_post(wp_slash($post), true);
    if (is_wp_error($id)) { return $id; }
    $indexed = kb_content_index($id);
    if (is_wp_error($indexed)) { return $indexed; }
    if (get_post($id)->post_name !== $data['slug']) { return new WP_Error('kb_slug_changed', 'WordPress changed the slug. Record remains a draft.'); }
    $updated = wp_update_post(array('ID' => $id, 'post_status' => $statuses[$state]), true);
    if (is_wp_error($updated)) { return $updated; }
    $final = get_post($id);
    $indexed = kb_content_index($id);
    if (!$final || $final->post_name !== $data['slug'] || $final->post_status !== $statuses[$state] || is_wp_error($indexed)) {
        kb_content_save_failed($id, 'Import could not preserve publication state, slug or index.');
        return new WP_Error('kb_import_verification_failed', 'Final import verification failed. Record remains a draft; review its slug and required fields.');
    }
    return array('id' => $data['id'], 'postId' => $id, 'kind' => $kind, 'slug' => $final->post_name);
}

if (defined('WP_CLI') && WP_CLI) {
    WP_CLI::add_command('kb content-import', function ($args) {
        kb_content_install();
        $manifest = json_decode(file_get_contents($args[0] ?? ''), true);
        if (!is_array($manifest) || ($manifest['version'] ?? null) !== 1 || !is_array($manifest['records'] ?? null)) { WP_CLI::error('Invalid version 1 content manifest.'); }
        $result = array();
        foreach ($manifest['records'] as $record) {
            $imported = kb_content_import_record($record['kind'] ?? '', $record['data'] ?? null);
            if (is_wp_error($imported)) { WP_CLI::error($imported->get_error_message() . ' Earlier records may already be imported; rerun after repair.'); }
            $result[] = $imported;
        }
        WP_CLI::line(wp_json_encode(array('imported' => count($result), 'records' => $result)));
    });
}
