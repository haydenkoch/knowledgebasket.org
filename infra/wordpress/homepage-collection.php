<?php
if (!defined('ABSPATH')) { exit; }

// Derived query fields keep filtering and sorting in SQL, before the result limit.
function kb_collection_index($post_id) {
    $kind = kb_content_kind(get_post_type($post_id));
    if (!in_array($kind, array('events', 'jobs', 'funding'), true) || wp_is_post_revision($post_id)) { return; }
    $data = get_post_meta($post_id, '_kb_data', true);
    $data = is_array($data) ? $data : array();
    $date = $kind === 'events' ? ($data['endDate'] ?? $data['startDate'] ?? '') : ($kind === 'funding' ? ($data['deadline'] ?? '') : ($data['applicationDeadline'] ?? ''));
    $sort_date = $kind === 'events' ? ($data['startDate'] ?? '') : $date;
    foreach (array('_kb_collection_date' => $date, '_kb_collection_sort' => $sort_date) as $key => $value) {
        $time = is_string($value) && $value ? strtotime($value) : false;
        if ($time === false) { delete_post_meta($post_id, $key); }
        else { update_post_meta($post_id, $key, gmdate('Y-m-d H:i:s', $time)); }
    }
    update_post_meta($post_id, '_kb_collection_featured', !empty($data['featured']) ? '1' : '0');
    update_post_meta($post_id, '_kb_collection_open', ($kind === 'funding' && ($data['applicationStatus'] ?? '') === 'closed') ? '0' : '1');
}
add_action('save_post', 'kb_collection_index', 100);
foreach (array('added_post_meta', 'updated_post_meta', 'deleted_post_meta') as $hook) {
    add_action($hook, function ($meta_id, $post_id, $key) { if ($key === '_kb_data') { kb_collection_index($post_id); } }, 100, 3);
}
function kb_collection_attributes($input) {
    if (!is_array($input)) { return new WP_Error('kb_collection_attributes', 'Invalid collection.', array('status' => 400)); }
    $schema = json_decode(file_get_contents(__DIR__ . '/blocks/homepage-collection/block.json'), true)['attributes'];
    $attrs = array();
    foreach ($schema as $key => $rule) {
        $value = $input[$key] ?? $rule['default'];
        if (is_wp_error(rest_validate_value_from_schema($value, $rule, $key)) || (is_string($value) && strlen($value) > ($key === 'description' ? 1500 : 200))) { return new WP_Error('kb_collection_attributes', 'Check collection field: ' . $key, array('status' => 400)); }
        $attrs[$key] = is_string($value) ? sanitize_text_field($value) : $value;
    }
    return $attrs;
}
function kb_collection_references($references) {
    if (!is_array($references) || count($references) > 12) { return false; }
    $seen = array();
    foreach ($references as $reference) {
        if (!is_array($reference) || !in_array($reference['kind'] ?? '', array('events', 'jobs', 'funding'), true) || !kb_content_uuid($reference['recordId'] ?? null)) { return false; }
        $key = $reference['kind'] . ':' . $reference['recordId'];
        if (isset($seen[$key])) { return false; }
        $seen[$key] = true;
    }
    return true;
}
function kb_collection_query($a, $references = null, $page = 1, $limit = 12, $exclude = array()) {
    global $wpdb;
    $where = array("p.post_status='publish'", "p.post_password=''", "r.visibility='public'", 'r.unlisted=0', 'c.meta_value IS NOT NULL', "(r.organization_id IS NULL OR (o.id IS NOT NULL AND op.post_status='publish' AND op.post_password='' AND o.visibility='public' AND o.unlisted=0))");
    $args = array();
    if ($references !== null) {
        if (!$references) { return array('items' => array(), 'hasMore' => false); }
        $terms = array();
        foreach ($references as $ref) { $terms[] = '(r.id=%s AND r.kind=%s)'; $args[] = $ref['recordId']; $args[] = $ref['kind']; }
        $where[] = '(' . implode(' OR ', $terms) . ')';
    } else {
        if (!$a['kinds']) { return array('items' => array(), 'hasMore' => false); }
        $where[] = 'r.kind IN (' . implode(',', array_fill(0, count($a['kinds']), '%s')) . ')'; $args = array_merge($args, $a['kinds']);
        if ($a['query'] !== '') { $where[] = '(p.post_title LIKE %s OR p.post_content LIKE %s)'; $pattern = '%' . $wpdb->esc_like($a['query']) . '%'; $args[] = $pattern; $args[] = $pattern; }
        if ($a['featuredOnly']) { $where[] = "f.meta_value='1'"; }
        if ($exclude) { $where[] = 'r.id NOT IN (' . implode(',', array_fill(0, count($exclude), '%s')) . ')'; $args = array_merge($args, $exclude); }
    }
    if ($a['futureOnly']) { $where[] = "(d.meta_value IS NULL OR d.meta_value >= UTC_TIMESTAMP()) AND COALESCE(c.meta_value,'1')='1'"; }
    $from = "FROM {$wpdb->prefix}kb_records r JOIN {$wpdb->posts} p ON p.ID=r.post_id LEFT JOIN {$wpdb->prefix}kb_records o ON o.id=r.organization_id AND o.kind='organizations' LEFT JOIN {$wpdb->posts} op ON op.ID=o.post_id LEFT JOIN {$wpdb->postmeta} d ON d.post_id=p.ID AND d.meta_key='_kb_collection_date' LEFT JOIN {$wpdb->postmeta} s ON s.post_id=p.ID AND s.meta_key='_kb_collection_sort' LEFT JOIN {$wpdb->postmeta} f ON f.post_id=p.ID AND f.meta_key='_kb_collection_featured' LEFT JOIN {$wpdb->postmeta} c ON c.post_id=p.ID AND c.meta_key='_kb_collection_open' WHERE " . implode(' AND ', $where);
    $sort = array('soonest' => 's.meta_value IS NULL ASC, s.meta_value ASC', 'newest' => 'p.post_date_gmt DESC', 'title' => 'p.post_title ASC')[$a['sort']];
    $rows = $wpdb->get_results($wpdb->prepare("SELECT DISTINCT r.id,r.kind,r.post_id,p.post_date_gmt,p.post_title,s.meta_value $from ORDER BY $sort,r.id ASC LIMIT %d OFFSET %d", array_merge($args, array($limit + 1, ($page - 1) * $limit))));
    if ($wpdb->last_error) { return new WP_Error('kb_collection_unavailable', 'Collection is temporarily unavailable.', array('status' => 503)); }
    $more = count($rows) > $limit; $rows = array_slice($rows, 0, $limit);
    if ($references !== null) {
        $order = array_flip(array_column($references, 'recordId'));
        usort($rows, function ($left, $right) use ($order) { return $order[$left->id] <=> $order[$right->id]; });
    }
    $items = array();
    foreach ($rows as $row) {
        $record = kb_content_record($row->post_id, true);
        $date = $row->kind === 'events' ? ($record['startDate'] ?? '') : ($row->kind === 'funding' ? ($record['deadline'] ?? '') : ($record['applicationDeadline'] ?? ''));
        $image = $record['imageUrl'] ?? '';
        $items[] = array('id' => $row->id, 'kind' => $row->kind, 'slug' => $record['slug'], 'title' => wp_strip_all_tags($record['title'] ?? ''), 'excerpt' => wp_html_excerpt(wp_strip_all_tags($record['description'] ?? ''), 240, '…'), 'imageUrl' => is_string($image) && preg_match('~^https?://[^\s]+$~iD', $image) ? $image : '', 'organization' => $record['organizationName'] ?? '', 'date' => $date ? gmdate('Y-m-d', strtotime($date)) : '', 'featured' => (bool) ($record['featured'] ?? false));
    }
    return array('items' => $items, 'hasMore' => $more);
}
function kb_collection_resolve($attrs, $references) {
    $a = kb_collection_attributes($attrs);
    if (is_wp_error($a)) { return $a; }
    if (!kb_collection_references($references)) { return new WP_Error('kb_collection_references', 'Choose up to 12 unique listings.', array('status' => 400)); }
    $pinned = $a['mode'] === 'auto' ? array('items' => array()) : kb_collection_query($a, $references, 1, 12);
    if (is_wp_error($pinned)) { return $pinned; }
    $items = array_slice($pinned['items'], 0, $a['limit']);
    if ($a['mode'] !== 'manual' && count($items) < $a['limit']) {
        $automatic = kb_collection_query($a, null, 1, $a['limit'] - count($items), array_column($items, 'id'));
        if (is_wp_error($automatic)) { return $automatic; }
        $items = array_merge($items, $automatic['items']);
    }
    return array('items' => $items, 'unavailable' => $a['mode'] === 'auto' ? 0 : count($references) - count($pinned['items']));
}
add_action('rest_api_init', function () {
    register_rest_route('kb/v1', '/homepage/collection', array('methods' => 'POST', 'permission_callback' => '__return_true', 'callback' => function ($request) {
        if (strlen($request->get_body()) > 16384) { return new WP_Error('kb_collection_size', 'Collection request too large.', array('status' => 400)); }
        $result = kb_collection_resolve($request->get_param('attributes'), $request->get_param('references') ?? array());
        return is_wp_error($result) ? $result : new WP_REST_Response($result, 200, array('Cache-Control' => 'no-store'));
    }));
    register_rest_route('kb/v1', '/homepage/picker', array('methods' => 'GET', 'permission_callback' => '__return_true', 'callback' => function ($request) {
        $a = kb_collection_attributes(array('kinds' => array($request->get_param('kind') ?? 'events'), 'query' => $request->get_param('q') ?? '', 'futureOnly' => false, 'sort' => 'newest'));
        if (is_wp_error($a)) { return $a; }
        $page = max(1, (int) $request->get_param('page'));
        if ($page > 1000) { return new WP_Error('kb_collection_page', 'Page limit exceeded.', array('status' => 400)); }
        $result = kb_collection_query($a, null, $page, 20);
        return is_wp_error($result) ? $result : new WP_REST_Response($result, 200, array('Cache-Control' => 'no-store'));
    }));
});
