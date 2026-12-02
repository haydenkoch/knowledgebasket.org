<?php
if (!defined('ABSPATH')) { exit; }

function kb_admin_view_filters($input) {
    $filters = array();
    foreach (array('s', 'post_status', 'kb_access', 'kb_org', 'kb_window', 'orderby', 'order') as $key) {
        if (isset($input[$key]) && is_scalar($input[$key]) && (string) $input[$key] !== '') { $filters[$key] = sanitize_text_field((string) $input[$key]); }
    }
    $allowed = array('post_status' => array('all', 'publish', 'draft', 'pending', 'future', 'private', 'trash', 'kb_rejected', 'kb_cancelled', 'kb_closed'), 'kb_access' => array('public', 'private', 'unlisted', 'featured'), 'kb_window' => array('upcoming', 'past', 'undated'), 'orderby' => array('title', 'date', 'modified', 'kb_start'), 'order' => array('ASC', 'DESC', 'asc', 'desc'));
    foreach ($allowed as $key => $values) { if (isset($filters[$key]) && !in_array($filters[$key], $values, true)) { unset($filters[$key]); } }
    if (isset($filters['kb_org']) && !kb_content_uuid($filters['kb_org'])) { unset($filters['kb_org']); }
    return $filters;
}

function kb_admin_save_view() {
    if (!current_user_can('edit_kb_records')) { wp_die('Not allowed.', '', array('response' => 403)); }
    check_admin_referer('kb_save_view');
    $type = sanitize_key($_POST['post_type'] ?? '');
    if (!kb_content_kind($type)) { wp_die('Unknown content type.', '', array('response' => 400)); }
    $key = '_kb_views_' . $type;
    $views = get_user_meta(get_current_user_id(), $key, true);
    $views = is_array($views) ? $views : array();
    $name = sanitize_text_field(wp_unslash($_POST['kb_view_name'] ?? ''));
    $name = mb_substr($name, 0, 60);
    if (isset($_POST['kb_delete_view'])) { unset($views[sanitize_key($_POST['kb_delete_view'])]); }
    elseif ($name !== '') {
        $id = substr(hash('sha256', $name), 0, 16);
        if (!isset($views[$id]) && count($views) >= 12) { wp_die('Keep up to 12 saved views per content type. Remove a view first.'); }
        $views[$id] = array('name' => $name, 'filters' => kb_admin_view_filters(wp_unslash($_POST)));
    }
    update_user_meta(get_current_user_id(), $key, $views);
    wp_safe_redirect(add_query_arg(array_merge(array('post_type' => $type), kb_admin_view_filters(wp_unslash($_POST))), admin_url('edit.php')));
    exit;
}
add_action('admin_post_kb_save_view', 'kb_admin_save_view');

add_action('all_admin_notices', function () {
    $screen = get_current_screen();
    if (!$screen || $screen->base !== 'edit' || !kb_content_kind($screen->post_type) || !current_user_can('edit_kb_records')) { return; }
    $base = add_query_arg('post_type', $screen->post_type, admin_url('edit.php'));
    $presets = array('Needs review' => array('post_status' => 'pending'), 'Publicly listed' => array('kb_access' => 'public'));
    if ($screen->post_type === 'kb_events') { $presets = array_merge(array('Upcoming / ongoing' => array('kb_window' => 'upcoming', 'orderby' => 'kb_start', 'order' => 'ASC'), 'Past events' => array('kb_window' => 'past'), 'Missing dates' => array('kb_window' => 'undated')), $presets); }
    echo '<div class="notice kb-saved-views"><p><strong>Views</strong> ';
    foreach ($presets as $label => $filters) { echo '<a class="button button-small" href="' . esc_url(add_query_arg($filters, $base)) . '">' . esc_html($label) . '</a> '; }
    echo '</p>';
    $views = get_user_meta(get_current_user_id(), '_kb_views_' . $screen->post_type, true);
    foreach (is_array($views) ? $views : array() as $id => $view) {
        echo '<form method="post" action="' . esc_url(admin_url('admin-post.php')) . '" style="display:inline-block;margin:0 8px 8px 0">';
        wp_nonce_field('kb_save_view');
        echo '<input type="hidden" name="action" value="kb_save_view"><input type="hidden" name="post_type" value="' . esc_attr($screen->post_type) . '"><a class="button button-small" href="' . esc_url(add_query_arg(kb_admin_view_filters($view['filters']), $base)) . '">' . esc_html($view['name']) . '</a> <button class="button-link-delete" name="kb_delete_view" value="' . esc_attr($id) . '" aria-label="Remove saved view ' . esc_attr($view['name']) . '">Remove</button></form>';
    }
    echo '<form method="post" action="' . esc_url(admin_url('admin-post.php')) . '"><p>';
    wp_nonce_field('kb_save_view');
    echo '<input type="hidden" name="action" value="kb_save_view"><input type="hidden" name="post_type" value="' . esc_attr($screen->post_type) . '">';
    foreach (kb_admin_view_filters(wp_unslash($_GET)) as $key => $value) { echo '<input type="hidden" name="' . esc_attr($key) . '" value="' . esc_attr($value) . '">'; }
    echo '<label for="kb-view-name">Save current filters </label><input id="kb-view-name" name="kb_view_name" type="text" maxlength="60" required placeholder="Name this view"> <button class="button">Save view</button> <span class="description">Only you can see your saved views.</span></p></form></div>';
});

add_action('admin_menu', function () {
    add_menu_page('Directory', 'Directory', 'edit_kb_records', 'kb-directory', function () { kb_admin_header('Directory', 'Manage the organizations and venues linked to your listings.'); echo '<p><a class="button button-primary" href="' . esc_url(admin_url('edit.php?post_type=kb_organizations')) . '">Organizations</a> <a class="button" href="' . esc_url(admin_url('edit.php?post_type=kb_venues')) . '">Venues</a></p></div>'; }, 'dashicons-location-alt', 4);
    foreach (array('organizations', 'venues') as $kind) {
        $config = kb_content_contract()[$kind]; $slug = 'edit.php?post_type=' . $config['postType'];
        remove_submenu_page('knowledge-basket', $slug);
        add_submenu_page('kb-directory', $config['label'], $config['label'], 'edit_kb_records', $slug);
    }
}, 110);
add_filter('parent_file', function ($parent) { $screen = get_current_screen(); return $screen && in_array($screen->post_type, array('kb_organizations', 'kb_venues'), true) ? 'kb-directory' : $parent; });
