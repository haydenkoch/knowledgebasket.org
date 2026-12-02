<?php
// Native block editing without exposing the internal REST representation publicly.
if (!defined('ABSPATH')) { exit; }

function kb_editor_meta_schema($kind) {
    $properties = array('visibility' => array('type' => 'string', 'enum' => array('public', 'private')));
    foreach (kb_content_contract()[$kind]['fields'] as $name => $field) {
        $type = $field['type'] === 'date' ? 'string' : $field['type'];
        if ($type === 'json') { $type = $name === 'socialLinks' ? 'object' : 'array'; }
        $schema = array('type' => array($type, 'null'));
        if ($type === 'array') { $schema['items'] = array('type' => $field['type'] === 'array' || $name === 'imageUrls' ? 'string' : 'object'); }
        if ($name === 'pricingTiers') { $schema['items'] = array('type' => 'object', 'properties' => array('label' => array('type' => 'string'), 'price' => array('type' => 'number')), 'required' => array('label', 'price')); }
        if ($name === 'businessHours') { $schema['items'] = array('type' => 'object', 'properties' => array('day' => array('type' => 'string'), 'open' => array('type' => 'string'), 'close' => array('type' => 'string')), 'required' => array('day', 'open', 'close')); }
        if ($type === 'object') { $schema['additionalProperties'] = array('type' => 'string'); }
        $properties[$name] = $schema;
    }
    // Status is native post status, not editable metadata.
    $properties['status'] = array('type' => array('string', 'null'));
    return array('type' => 'object', 'properties' => $properties, 'additionalProperties' => false);
}

function kb_editor_staff_field($name, $field) {
    return !empty($field['private']) || in_array($name, array('featured', 'verified', 'verifiedAt', 'verifiedById', 'unlisted', 'source', 'publishedAt', 'cancelledAt', 'rejectedAt', 'lastReviewedAt'), true);
}

// Even published native REST posts are private to their owner and editorial staff.
// Public readers must use /kb/v1/content, which checks visibility and parent organizations.
add_filter('rest_pre_dispatch', function ($result, $server, $request) {
    if (!preg_match('~^/wp/v2/(kb_[a-z]+)(?:/(\d+))?(?:/|$)~', $request->get_route(), $match) || !kb_content_kind($match[1])) { return $result; }
    if (!current_user_can('edit_kb_records')) { return new WP_Error('kb_editor_only', 'Sign in to manage your submissions.', array('status' => is_user_logged_in() ? 403 : 401)); }
    if (!empty($match[2]) && !current_user_can('edit_post', (int) $match[2])) { return new WP_Error('kb_owner_only', 'You cannot access this record.', array('status' => 403)); }
    return $result;
// SCF's priority-10 REST initializer returns null, including for an earlier WP_Error.
// Run the access gate last so plugin initialization cannot erase a denial.
}, PHP_INT_MAX, 3);

function kb_editor_prepare_save($prepared, $request) {
    global $wpdb;
    $kind = kb_content_kind($prepared->post_type);
    if (!$kind) { return $prepared; }
    $id = (int) $request['id'];
    // Core 7.1's draft slug path expects both properties even for a new REST post.
    if (!$id) { $prepared->id = 0; $prepared->post_parent = $prepared->post_parent ?? 0; }
    $old = $id ? get_post_meta($id, '_kb_data', true) : array();
    $old = is_array($old) ? $old : array();
    $input = $request->get_param('meta')['_kb_data'] ?? array();
    if (!is_array($input)) { return new WP_Error('kb_invalid_fields', 'Invalid listing details.', array('status' => 400)); }
    $staff = current_user_can('edit_others_kb_records');
    $fields = kb_content_contract()[$kind]['fields'];
    foreach ($input as $name => $value) {
        $field = $fields[$name] ?? null;
        if (!$staff && ($name === 'visibility' || !$field || !$field['editable'] || kb_editor_staff_field($name, $field))) {
            if ($value !== ($old[$name] ?? $field['default'] ?? null)) { return new WP_Error('kb_staff_field', 'Only editors can change ' . $name . '.', array('status' => 403)); }
            unset($input[$name]);
        }
    }
    $data = kb_content_validate($kind, array_merge($old, $input));
    if (is_wp_error($data)) { $data->add_data(array('status' => 400)); return $data; }
    if ($kind === 'events') {
        $choices = kb_event_choices_validate($data, $old);
        if (is_wp_error($choices)) { $choices->add_data(array('status' => 400)); return $choices; }
        $details = kb_event_details_validate($data, $old);
        if (is_wp_error($details)) { $details->add_data(array('status' => 400)); return $details; }
    }
    $state = $prepared->post_status ?? ($id ? get_post_status($id) : 'draft');
    $content = $prepared->post_content ?? ($id ? get_post_field('post_content', $id) : '');
    $valid_blocks = function ($blocks) use (&$valid_blocks) {
        foreach ($blocks as $block) {
            if (($block['blockName'] && !in_array($block['blockName'], kb_editor_allowed_blocks(), true)) || !empty($block['attrs']['metadata']['bindings']) || !$valid_blocks($block['innerBlocks'])) { return false; }
        }
        return true;
    };
    if (!$valid_blocks(parse_blocks($content))) { return new WP_Error('kb_unsupported_block', 'Use the supported description blocks. Dynamic queries, embeds and data bindings are not supported on the public site.', array('status' => 400)); }
    if (in_array($state, array('publish', 'pending', 'future'), true)) {
        $title = $prepared->post_title ?? ($id ? get_the_title($id) : '');
        if (!trim($title)) { return new WP_Error('kb_required_title', 'Add a title before submitting.', array('status' => 400)); }
        foreach ($fields as $name => $field) {
            if (!$field['editable'] || !$field['required']) { continue; }
            $value = $data[$name] ?? $field['default'] ?? null;
            if ($value === null || $value === '') { return new WP_Error('kb_required_field', 'Complete ' . kb_editor_label($name) . ' before submitting.', array('status' => 400)); }
        }
    }
    foreach (array('organizationId' => 'organizations', 'venueId' => 'venues', 'parentEventId' => 'events') as $field => $target) {
        if (empty($data[$field])) { continue; }
        $related = $wpdb->get_row($wpdb->prepare("SELECT r.post_id,p.post_status,r.visibility,r.unlisted,p.post_password,r.organization_id,op.post_status parent_status,o.visibility parent_visibility,o.unlisted parent_unlisted,op.post_password parent_password FROM {$wpdb->prefix}kb_records r JOIN {$wpdb->posts} p ON p.ID=r.post_id LEFT JOIN {$wpdb->prefix}kb_records o ON o.id=r.organization_id LEFT JOIN {$wpdb->posts} op ON op.ID=o.post_id WHERE r.id=%s AND r.kind=%s", $data[$field], $target));
        $public = $related && $related->post_status === 'publish' && $related->visibility === 'public' && !$related->unlisted && !$related->post_password && (!$related->organization_id || ($related->parent_status === 'publish' && $related->parent_visibility === 'public' && !$related->parent_unlisted && !$related->parent_password));
        if (!$related || (int) $related->post_id === $id || (!$staff && !$public)) { return new WP_Error('kb_invalid_relation', 'Choose an available ' . $target . ' record.', array('status' => 400)); }
    }
    if ($kind === 'redpages' && !empty($data['organizationId'])) {
        $duplicate = $wpdb->get_var($wpdb->prepare("SELECT post_id FROM {$wpdb->prefix}kb_records WHERE redpage_org=%s AND post_id<>%d", $data['organizationId'], $id));
        if ($duplicate) { return new WP_Error('kb_duplicate_org', 'This organization already has a Red Pages listing.', array('status' => 400)); }
    }
    if ($kind === 'redpages' && empty($data['organizationId']) && in_array($state, array('publish', 'pending'), true)) { return new WP_Error('kb_required_org', 'Choose an organization before submitting.', array('status' => 400)); }
    $meta = $request->get_param('meta') ?? array();
    $meta['_kb_data'] = $data ?: (object) array();
    $request->set_param('meta', $meta);
    return $prepared;
}

foreach (kb_content_contract() as $kind => $config) {
    add_filter('rest_pre_insert_' . $config['postType'], 'kb_editor_prepare_save', 10, 2);
    add_filter('rest_' . $config['postType'] . '_query', function ($args) {
        if (!current_user_can('edit_others_kb_records')) { $args['author'] = get_current_user_id(); }
        return $args;
    });
    add_filter('rest_prepare_' . $config['postType'], function ($response, $post) use ($kind) {
        if (!current_user_can('edit_others_kb_records') && isset($response->data['meta']['_kb_data'])) {
            $fields = kb_content_contract()[$kind]['fields'];
            $response->data['meta']['_kb_data'] = array_filter((array) $response->data['meta']['_kb_data'], function ($name) use ($fields) {
                return isset($fields[$name]) && $fields[$name]['editable'] && !kb_editor_staff_field($name, $fields[$name]);
            }, ARRAY_FILTER_USE_KEY);
            if (!$response->data['meta']['_kb_data']) { $response->data['meta']['_kb_data'] = (object) array(); }
        }
        $response->header('Cache-Control', 'private, no-store');
        return $response;
    }, 10, 2);
    add_action('rest_after_insert_' . $config['postType'], function ($post) {
        $result = kb_content_index($post->ID);
        if (is_wp_error($result)) { kb_content_save_failed($post->ID, $result->get_error_message()); }
        else { wp_save_post_revision($post->ID); } // Include the first REST-created version, after metadata is persisted.
    });
}
add_action('wp_restore_post_revision', function ($id) { kb_content_index($id); });

// Revisions and autosaves have their own core controllers; scrub their meta too.
add_filter('rest_post_dispatch', function ($response, $server, $request) {
    if (current_user_can('edit_others_kb_records') || !preg_match('~^/wp/v2/(kb_[a-z]+)(?:/|$)~', $request->get_route(), $match)) { return $response; }
    $kind = kb_content_kind($match[1]);
    if (!$kind || is_wp_error($response)) { return $response; }
    $fields = kb_content_contract()[$kind]['fields'];
    $scrub = function ($value) use (&$scrub, $fields) {
        if (!is_array($value)) { return $value; }
        foreach ($value as $key => &$item) {
            if ($key === '_kb_data') {
                $item = array_filter((array) $item, function ($name) use ($fields) { return isset($fields[$name]) && $fields[$name]['editable'] && !kb_editor_staff_field($name, $fields[$name]); }, ARRAY_FILTER_USE_KEY);
                if (!$item) { $item = (object) array(); }
            } else { $item = $scrub($item); }
        }
        return $value;
    };
    $response->set_data($scrub($response->get_data()));
    $response->header('Cache-Control', 'private, no-store');
    return $response;
}, 10, 3);

function kb_editor_label($name) {
    $labels = array('organizationId' => 'Organization', 'venueId' => 'Venue', 'parentEventId' => 'Parent event', 'imageUrl' => 'Cover image', 'imageUrls' => 'Additional images', 'logoUrl' => 'Logo', 'lat' => 'Latitude', 'lng' => 'Longitude', 'zip' => 'Postal code', 'isAllDay' => 'All-day event', 'eventUrl' => 'Event website', 'applyUrl' => 'Application link', 'unlisted' => 'Hide from public listings', 'adminNotes' => 'Private editorial notes', 'startDate' => 'Starts', 'endDate' => 'Ends');
    return $labels[$name] ?? ucfirst(preg_replace('/([a-z])([A-Z])/', '$1 $2', preg_replace('/Id$/', '', $name)));
}

function kb_editor_group($name) {
    if (preg_match('/^(submittedById|reviewedById|verifiedById|publishedAt|cancelledAt|rejectedAt|verifiedAt|source)$/', $name)) { return null; }
    if (preg_match('/^(organizationId|venueId|parentEventId|hostOrg|funderName|employerName|sourceName|ownerName|author)$/', $name)) { return 'Connections'; }
    if (preg_match('/(image|logo|socialLinks|website|externalUrl|fileUrl)/i', $name)) { return 'Images & links'; }
    if (preg_match('/(Date|deadline|timezone|doorsOpen|isAllDay|businessHours|fundingCycle|Recurring|recurringSchedule)/i', $name)) { return 'Dates & hours'; }
    if (preg_match('/(location|address|region|city|state|zip|^lat$|^lng$|geographic|serviceArea|virtualEventUrl)/i', $name)) { return 'Location'; }
    if (preg_match('/(contact|^email$|^phone$|registration|applyUrl|application|pricing|price|cost|capacity|soldOut|waitlist|compensation|benefits|amount|fundingTerm|match|eligibleCosts)/i', $name)) { return 'Access & applications'; }
    if (preg_match('/(Notes|rejectionReason|featured|unlisted|verified|lastReviewedAt)/', $name) && !in_array($name, array('accessibilityNotes'), true)) { return 'Editorial'; }
    return 'Details';
}

add_action('enqueue_block_editor_assets', function () {
    global $post;
    $kind = $post ? kb_content_kind($post->post_type) : null;
    if (!$kind) { return; }
    $config = kb_content_contract()[$kind];
    $staff = current_user_can('edit_others_kb_records');
    $fields = array();
    foreach ($config['fields'] as $name => $field) {
        $group = kb_editor_group($name);
        if (!$field['editable'] || !$group || (!$staff && kb_editor_staff_field($name, $field))) { continue; }
        $fields[$name] = array_merge($field, array('label' => kb_editor_label($name), 'group' => $group));
    }
    wp_enqueue_media();
    wp_enqueue_script('kb-editor', plugins_url('editor.js', __FILE__), array('wp-element', 'wp-components', 'wp-data', 'wp-plugins', 'wp-editor', 'wp-block-editor', 'wp-api-fetch'), filemtime(__DIR__ . '/editor.js'), true);
    wp_add_inline_script('kb-editor', 'window.kbEditor=' . wp_json_encode(array('kind' => $kind, 'fields' => $fields, 'staff' => $staff, 'canUpload' => current_user_can('upload_files'), 'frontend' => kb_frontend_origin(), 'publicUrl' => kb_admin_public_url($post), 'id' => get_post_meta($post->ID, '_kb_id', true))) . ';', 'before');
    wp_enqueue_style('kb-editor', plugins_url('editor.css', __FILE__), array('wp-components'), filemtime(__DIR__ . '/editor.css'));
});

function kb_editor_allowed_blocks() {
    return array('core/paragraph', 'core/heading', 'core/list', 'core/list-item', 'core/quote', 'core/pullquote', 'core/image', 'core/gallery', 'core/table', 'core/separator', 'core/file', 'core/code', 'core/preformatted', 'core/freeform');
}
function kb_editor_render_content($content) {
    $safe = function ($block) use (&$safe) {
        if ($block['blockName'] && !in_array($block['blockName'], kb_editor_allowed_blocks(), true)) { return null; }
        unset($block['attrs']['metadata']['bindings']);
        foreach ($block['innerBlocks'] as $index => $child) {
            $block['innerBlocks'][$index] = $safe($child) ?? array('blockName' => null, 'attrs' => array(), 'innerBlocks' => array(), 'innerHTML' => '', 'innerContent' => array(''));
        }
        return $block;
    };
    $html = '';
    foreach (parse_blocks($content) as $block) { $block = $safe($block); if ($block) { $html .= render_block($block); } }
    return wp_kses_post($html);
}
add_filter('allowed_block_types_all', function ($allowed, $context) {
    if (empty($context->post) || !kb_content_kind($context->post->post_type)) { return $allowed; }
    // Semantic blocks survive the public site's sanitizer. Theme layout/style blocks do not.
    return kb_editor_allowed_blocks();
}, 10, 2);
add_action('add_meta_boxes', function ($type) { if (kb_content_kind($type)) { remove_meta_box('postcustom', $type, 'normal'); } }, 99);

add_action('rest_api_init', function () {
    register_rest_route('kb/v1', '/editor/relations/(?P<kind>organizations|venues|events)', array(
        'methods' => 'GET', 'permission_callback' => function () { return current_user_can('edit_kb_records'); },
        'callback' => function ($request) {
            global $wpdb;
            $kind = $request['kind'];
            $q = sanitize_text_field((string) $request->get_param('q'));
            $staff = current_user_can('edit_others_kb_records');
            $where = $staff ? "p.post_status IN ('publish','draft','pending')" : "p.post_status='publish' AND r.visibility='public' AND r.unlisted=0 AND (r.organization_id IS NULL OR (op.post_status='publish' AND o.visibility='public' AND o.unlisted=0))";
            $selected = sanitize_text_field((string) $request->get_param('selected'));
            $rows = $wpdb->get_results($wpdb->prepare("SELECT r.id,p.post_title,p.post_status FROM {$wpdb->prefix}kb_records r JOIN {$wpdb->posts} p ON p.ID=r.post_id LEFT JOIN {$wpdb->prefix}kb_records o ON o.id=r.organization_id LEFT JOIN {$wpdb->posts} op ON op.ID=o.post_id WHERE r.kind=%s AND p.post_password='' AND $where AND (p.post_title LIKE %s OR r.id=%s) ORDER BY (r.id=%s) DESC,p.post_title LIMIT 50", $kind, '%' . $wpdb->esc_like($q) . '%', $selected, $selected));
            return new WP_REST_Response(array_map(function ($row) { return array('value' => $row->id, 'label' => $row->post_title . ($row->post_status === 'publish' ? '' : ' — ' . $row->post_status)); }, $rows), 200, array('Cache-Control' => 'private, no-store'));
        }
    ));
});
