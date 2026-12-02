<?php
if (!defined('ABSPATH')) { exit; }

add_action('init', function () {
    if ((int) get_option('kb_editor_version') >= 1) { return; }
    kb_content_install();
    // Registered members may submit their own records, never publish or edit others.
    foreach (array('subscriber', 'contributor', 'author') as $name) {
        $role = get_role($name);
        if ($role) { $role->add_cap('edit_kb_records'); $role->add_cap('delete_kb_records'); }
    }
    update_option('kb_editor_version', 1, false);
}, 20);

function kb_admin_public_url($post) {
    $kind = kb_content_kind($post->post_type);
    if (!$kind || $post->post_status !== 'publish') { return ''; }
    $paths = array('organizations' => 'o', 'venues' => 'v', 'redpages' => 'red-pages');
    if ($kind === 'redpages') {
        global $wpdb;
        $data = get_post_meta($post->ID, '_kb_data', true);
        $slug = $wpdb->get_var($wpdb->prepare("SELECT slug FROM {$wpdb->prefix}kb_records WHERE id=%s AND kind='organizations'", $data['organizationId'] ?? ''));
        return $slug ? kb_frontend_origin() . '/o/' . rawurlencode($slug) : '';
    }
    return kb_frontend_origin() . '/' . ($paths[$kind] ?? $kind) . '/' . rawurlencode($post->post_name);
}

add_action('admin_menu', function () {
    add_menu_page('Knowledge Basket', 'Knowledge Basket', 'edit_kb_records', 'knowledge-basket', 'kb_admin_dashboard', 'dashicons-networking', 3);
    add_submenu_page('knowledge-basket', 'Overview', 'Overview', 'edit_kb_records', 'knowledge-basket', 'kb_admin_dashboard');
    add_submenu_page('knowledge-basket', 'Submissions', 'Submissions', 'edit_kb_records', 'kb-submissions', 'kb_admin_submissions');
    // The public site is Svelte, not the installed WordPress theme.
    foreach (array('edit.php', 'edit.php?post_type=page', 'edit-comments.php', 'themes.php') as $slug) { remove_menu_page($slug); }
}, 99);

function kb_admin_header($title, $description) {
    echo '<div class="wrap kb-admin"><h1>' . esc_html($title) . '</h1><p class="description">' . esc_html($description) . '</p>';
    echo '<p><a class="button" href="' . esc_url(kb_frontend_origin()) . '">Open public site ↗</a> ';
    if (current_user_can('list_users')) { echo '<a class="button" href="' . esc_url(admin_url('users.php')) . '">Manage users</a> '; }
    echo '<a class="button" href="' . esc_url(admin_url('profile.php')) . '">My profile</a></p>';
}

function kb_admin_dashboard() {
    kb_admin_header('Knowledge Basket', 'Write in the block editor, add listing details, and submit for review or publish. Use Homepage to arrange sections and Design to manage shared styles.');
    echo '<div class="kb-admin-grid">';
    foreach (kb_content_contract() as $kind => $config) {
        $counts = wp_count_posts($config['postType'], 'readable');
        $base = admin_url('edit.php?post_type=' . $config['postType']);
        echo '<section class="card"><h2>' . esc_html($config['label']) . '</h2>';
        if (current_user_can('edit_others_kb_records')) {
            $request = new WP_REST_Request('GET', '/kb/v1/content/' . $kind); $request->set_param('kind', $kind); $request->set_param('per_page', 1);
            $public = kb_content_public($request);
            $live = is_wp_error($public) ? 'Unavailable' : (int) $public->get_data()['total'];
            echo '<p><strong>' . esc_html($live) . '</strong> on public site · ' . (int) ($counts->publish ?? 0) . ' published<br><a href="' . esc_url($base . '&post_status=pending') . '">' . (int) ($counts->pending ?? 0) . ' awaiting review</a> · ' . (int) ($counts->draft ?? 0) . ' drafts</p>';
        } else { echo '<p>Your drafts and submissions. An editor reviews listings before they appear publicly.</p>'; }
        echo '<p><a class="button button-primary" href="' . esc_url(admin_url('post-new.php?post_type=' . $config['postType'])) . '">Add new</a> <a class="button" href="' . esc_url($base) . '">' . (current_user_can('edit_others_kb_records') ? 'Browse all' : 'My submissions') . '</a></p></section>';
    }
    echo '</div><div class="card"><h2>How this site works</h2><p>WordPress manages content, accounts, media, revisions, and review. Use <strong>Listing details</strong> in the editor for dates, relationships, images, and other fields. Use blocks for the description.</p><p>Design controls shared colors, fonts, spacing and card shapes. Styles and Font Library manage the WordPress design presets. Public page composition remains in Homepage; WordPress templates do not replace Svelte routes. Drafts, private listings, and records attached to a draft organization are not public.</p></div></div>';
}

function kb_admin_submissions() {
    $staff = current_user_can('edit_others_kb_records');
    kb_admin_header($staff ? 'Review submissions' : 'My submissions', $staff ? 'Review a listing, check its details, then use Publish. Keep unfinished or rejected listings as drafts with private editorial notes.' : 'Save drafts here. When a listing is ready, use Submit for Review in the editor.');
    $args = array('post_type' => array_column(kb_content_contract(), 'postType'), 'post_status' => $staff ? 'pending' : array('draft', 'pending', 'publish'), 'posts_per_page' => 30, 'paged' => max(1, (int) ($_GET['paged'] ?? 1)), 'orderby' => 'modified', 'order' => 'DESC');
    if (!$staff) { $args['author'] = get_current_user_id(); }
    $query = new WP_Query($args);
    echo '<table class="widefat striped"><thead><tr><th>Listing</th><th>Type</th><th>Status</th><th>Submitted by</th><th>Updated</th></tr></thead><tbody>';
    foreach ($query->posts as $post) {
        $config = kb_content_contract()[kb_content_kind($post->post_type)];
        $edit = current_user_can('edit_post', $post->ID) ? get_edit_post_link($post->ID) : '';
        echo '<tr><td>' . ($edit ? '<a href="' . esc_url($edit) . '">' : '') . esc_html($post->post_title ?: '(Untitled)') . ($edit ? '</a>' : '') . '</td><td>' . esc_html($config['label']) . '</td><td>' . esc_html(ucfirst($post->post_status)) . '</td><td>' . esc_html(get_the_author_meta('display_name', $post->post_author)) . '</td><td>' . esc_html(get_the_modified_date('', $post)) . '</td></tr>';
    }
    if (!$query->post_count) { echo '<tr><td colspan="5">No submissions here yet.</td></tr>'; }
    echo '</tbody></table><p>' . wp_kses_post(paginate_links(array('base' => add_query_arg('paged', '%#%'), 'format' => '', 'current' => $args['paged'], 'total' => $query->max_num_pages))) . '</p></div>';
}

add_action('admin_enqueue_scripts', function () { wp_enqueue_style('kb-admin', plugins_url('admin.css', __FILE__), array(), filemtime(__DIR__ . '/admin.css')); });
add_action('admin_init', function () {
    global $pagenow;
    if ($pagenow === 'index.php' && current_user_can('edit_kb_records')) { wp_safe_redirect(admin_url('admin.php?page=knowledge-basket')); exit; }
    if ($pagenow === 'site-editor.php' && get_stylesheet() === 'knowledge-basket' && current_user_can('edit_theme_options')) { return; }
    if (in_array($pagenow, array('site-editor.php', 'themes.php', 'customize.php', 'theme-editor.php'), true)) { wp_safe_redirect(admin_url('admin.php?page=knowledge-basket')); exit; }
});
add_action('template_redirect', function () {
    if (kb_frontend_origin() && !is_admin() && !(defined('REST_REQUEST') && REST_REQUEST)) {
        // There is no second public theme site. Never forward arbitrary query strings or paths.
        wp_redirect(kb_frontend_origin(), 302, 'Knowledge Basket'); exit;
    }
});
add_action('admin_bar_menu', function ($bar) {
    $bar->remove_node('comments'); $bar->remove_node('customize'); $bar->remove_node('themes'); $bar->remove_node('site-editor');
    $bar->add_node(array('id' => 'view-site', 'title' => 'Visit Knowledge Basket', 'href' => kb_frontend_origin()));
}, 100);
add_filter('post_row_actions', function ($actions, $post) {
    if (!kb_content_kind($post->post_type)) { return $actions; }
    unset($actions['view'], $actions['inline hide-if-no-js']);
    $url = kb_admin_public_url($post);
    if ($url) { $actions['kb_view'] = '<a href="' . esc_url($url) . '">View on public site</a>'; }
    return $actions;
}, 10, 2);

add_action('pre_get_posts', function ($query) {
    if (!is_admin() || !$query->is_main_query() || !kb_content_kind($query->get('post_type'))) { return; }
    if (!current_user_can('edit_others_kb_records')) { $query->set('author', get_current_user_id()); }
});
foreach (kb_content_contract() as $kind => $config) {
    add_filter('manage_' . $config['postType'] . '_posts_columns', function ($columns) use ($kind) {
        $result = array('cb' => $columns['cb'], 'title' => $columns['title']);
        if ($kind !== 'organizations') { $result['kb_organization'] = 'Organization'; }
        if ($kind === 'events') { $result['kb_start'] = 'Event date'; }
        $result['kb_visibility'] = 'Public access'; $result['author'] = 'Author'; $result['date'] = 'Updated / published';
        return $result;
    });
    add_action('manage_' . $config['postType'] . '_posts_custom_column', function ($column, $id) {
        $data = kb_content_record($id);
        if ($column === 'kb_start') { echo empty($data['startDate']) ? '—' : esc_html(wp_date('M j, Y · H:i', strtotime($data['startDate']))); }
        if ($column === 'kb_organization') {
            global $wpdb;
            $org = empty($data['organizationId']) ? 0 : (int) $wpdb->get_var($wpdb->prepare("SELECT post_id FROM {$wpdb->prefix}kb_records WHERE id=%s", $data['organizationId']));
            if ($org) { echo esc_html(get_the_title($org)) . (get_post_status($org) === 'publish' ? '' : ' (draft / hidden)'); } else { echo '—'; }
        }
        if ($column === 'kb_visibility') {
            $state = $data['visibility'] === 'private' ? 'Private' : (!empty($data['unlisted']) ? 'Unlisted' : ($data['status'] === 'published' ? 'Public' : 'Not published'));
            if ($state === 'Public' && !empty($data['organizationId'])) {
                global $wpdb;
                $parent = $wpdb->get_row($wpdb->prepare("SELECT p.post_status,p.post_password,r.visibility,r.unlisted FROM {$wpdb->prefix}kb_records r JOIN {$wpdb->posts} p ON p.ID=r.post_id WHERE r.id=%s AND r.kind='organizations'", $data['organizationId']));
                if (!$parent || $parent->post_status !== 'publish' || $parent->post_password || $parent->visibility !== 'public' || $parent->unlisted) { $state = 'Hidden — organization not public'; }
            }
            if (get_post_field('post_password', $id)) { $state = 'Password protected'; }
            echo esc_html($state);
            if (!empty($data['featured'])) { echo '<br><span class="dashicons dashicons-star-filled" aria-label="Featured"></span> Featured'; }
        }
    }, 10, 2);
    add_filter('manage_edit-' . $config['postType'] . '_sortable_columns', function ($columns) { $columns['kb_start'] = 'kb_start'; return $columns; });
}
add_action('restrict_manage_posts', function ($type) {
    if (!kb_content_kind($type)) { return; }
    echo '<label class="screen-reader-text" for="kb-access-filter">Public access</label><select id="kb-access-filter" name="kb_access"><option value="">All access levels</option>';
    foreach (array('public' => 'Publicly listed', 'private' => 'Private', 'unlisted' => 'Unlisted', 'featured' => 'Featured') as $value => $label) { echo '<option value="' . esc_attr($value) . '" ' . selected(sanitize_key($_GET['kb_access'] ?? ''), $value, false) . '>' . esc_html($label) . '</option>'; }
    echo '</select>';
    if ($type !== 'kb_organizations' && current_user_can('edit_others_kb_records')) {
        echo '<label class="screen-reader-text" for="kb-org-filter">Organization</label><select id="kb-org-filter" name="kb_org"><option value="">All organizations</option>';
        $orgs = get_posts(array('post_type' => 'kb_organizations', 'post_status' => array('publish', 'draft', 'pending'), 'numberposts' => 500, 'orderby' => 'title', 'order' => 'ASC'));
        foreach ($orgs as $org) { $uuid = get_post_meta($org->ID, '_kb_id', true); if ($uuid) { echo '<option value="' . esc_attr($uuid) . '" ' . selected(sanitize_text_field($_GET['kb_org'] ?? ''), $uuid, false) . '>' . esc_html($org->post_title) . '</option>'; } }
        echo '</select>';
    }
    if ($type === 'kb_events') {
        echo '<label class="screen-reader-text" for="kb-window-filter">Event dates</label><select id="kb-window-filter" name="kb_window"><option value="">All event dates</option><option value="upcoming" ' . selected($_GET['kb_window'] ?? '', 'upcoming', false) . '>Upcoming / ongoing</option><option value="past" ' . selected($_GET['kb_window'] ?? '', 'past', false) . '>Past events</option><option value="undated" ' . selected($_GET['kb_window'] ?? '', 'undated', false) . '>Missing dates</option></select>';
    }
});
add_filter('posts_clauses', function ($clauses, $query) {
    if (!is_admin() || !$query->is_main_query() || !kb_content_kind($query->get('post_type'))) { return $clauses; }
    global $wpdb;
    $clauses['join'] .= " LEFT JOIN {$wpdb->prefix}kb_records kb_admin_record ON kb_admin_record.post_id={$wpdb->posts}.ID";
    $access = sanitize_key($_GET['kb_access'] ?? '');
    if ($access === 'public') { $clauses['where'] .= " AND kb_admin_record.visibility='public' AND kb_admin_record.unlisted=0 AND {$wpdb->posts}.post_status='publish' AND {$wpdb->posts}.post_password='' AND (kb_admin_record.organization_id IS NULL OR EXISTS (SELECT 1 FROM {$wpdb->prefix}kb_records o JOIN {$wpdb->posts} op ON op.ID=o.post_id WHERE o.id=kb_admin_record.organization_id AND o.kind='organizations' AND op.post_status='publish' AND op.post_password='' AND o.visibility='public' AND o.unlisted=0))"; }
    elseif ($access === 'private') { $clauses['where'] .= " AND kb_admin_record.visibility='private'"; }
    elseif ($access === 'unlisted') { $clauses['where'] .= ' AND kb_admin_record.unlisted=1'; }
    elseif ($access === 'featured') { $clauses['where'] .= " AND EXISTS (SELECT 1 FROM {$wpdb->postmeta} m WHERE m.post_id={$wpdb->posts}.ID AND m.meta_key='_kb_data' AND m.meta_value LIKE '%s:8:\"featured\";b:1;%')"; }
    if (current_user_can('edit_others_kb_records') && kb_content_uuid($_GET['kb_org'] ?? '')) { $clauses['where'] .= $wpdb->prepare(' AND kb_admin_record.organization_id=%s', $_GET['kb_org']); }
    if ($query->get('post_type') === 'kb_events') {
        $window = sanitize_key($_GET['kb_window'] ?? '');
        if ($window === 'upcoming') { $clauses['where'] .= ' AND COALESCE(kb_admin_record.end_at,kb_admin_record.start_at)>=UTC_TIMESTAMP()'; }
        if ($window === 'past') { $clauses['where'] .= ' AND COALESCE(kb_admin_record.end_at,kb_admin_record.start_at)<UTC_TIMESTAMP()'; }
        if ($window === 'undated') { $clauses['where'] .= ' AND kb_admin_record.start_at IS NULL'; }
    }
    if ($query->get('orderby') === 'kb_start') { $clauses['orderby'] = 'kb_admin_record.start_at ' . ($query->get('order') === 'ASC' ? 'ASC' : 'DESC'); }
    return $clauses;
}, 10, 2);
add_filter('manage_users_columns', function ($columns) { $columns['kb_access'] = 'Account access'; return $columns; });
add_filter('manage_users_custom_column', function ($value, $column, $id) { return $column === 'kb_access' ? (get_user_meta($id, '_kb_disabled', true) ? 'Disabled — sessions revoked' : 'Active') : $value; }, 10, 3);
