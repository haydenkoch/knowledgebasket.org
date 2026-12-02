<?php
// Gutenberg composition for the Svelte homepage. Listing content keeps its own editor rules.
if (!defined('ABSPATH')) { exit; }

function kb_homepage_definitions() {
    static $definitions;
    if ($definitions === null) {
        $definitions = array();
        foreach (glob(__DIR__ . '/blocks/homepage-*/block.json') as $file) {
            $definition = json_decode(file_get_contents($file), true);
            $definitions[$definition['name']] = $definition;
        }
    }
    return $definitions;
}

add_action('init', function () {
    register_post_type('kb_homepage', array(
        'labels' => array('name' => 'Homepage', 'singular_name' => 'Homepage', 'edit_item' => 'Edit homepage'),
        'public' => false, 'show_ui' => true, 'show_in_menu' => false, 'show_in_rest' => true,
        'supports' => array('title', 'editor', 'revisions'),
        'capability_type' => 'page', 'map_meta_cap' => true,
        'capabilities' => array('create_posts' => 'do_not_allow'),
    ));
    wp_register_script('kb-homepage-svelte', plugins_url('build/homepage-hero.js', __FILE__), array(), filemtime(__DIR__ . '/build/homepage-hero.js'), true);
    wp_register_style('kb-homepage-svelte', plugins_url('build/homepage-hero.css', __FILE__), array(), filemtime(__DIR__ . '/build/homepage-hero.css'));
    wp_register_script('kb-homepage-views', plugins_url('homepage-views.js', __FILE__), array('kb-homepage-svelte', 'wp-element', 'wp-components', 'wp-block-editor', 'wp-api-fetch'), filemtime(__DIR__ . '/homepage-views.js'), true);
    wp_register_script('kb-homepage-controls', plugins_url('homepage-controls.js', __FILE__), array('kb-homepage-svelte', 'wp-element', 'wp-components', 'wp-block-editor', 'wp-blocks', 'wp-data'), filemtime(__DIR__ . '/homepage-controls.js'), true);
    wp_register_script('kb-homepage-collection', plugins_url('homepage-collection.js', __FILE__), array('kb-homepage-controls', 'wp-api-fetch'), filemtime(__DIR__ . '/homepage-collection.js'), true);
    wp_register_script('kb-homepage-editor', plugins_url('homepage.js', __FILE__), array('kb-homepage-collection', 'kb-homepage-views', 'kb-homepage-controls', 'wp-blocks', 'wp-element', 'wp-components', 'wp-block-editor', 'wp-data', 'wp-editor', 'wp-plugins', 'wp-api-fetch'), filemtime(__DIR__ . '/homepage.js'), true);
    wp_register_style('kb-homepage-editor', plugins_url('homepage.css', __FILE__), array('kb-homepage-svelte'), filemtime(__DIR__ . '/homepage.css'));
    wp_add_inline_script('kb-homepage-editor', 'window.kbHomepage=' . wp_json_encode(array(
        'blocks' => array_values(kb_homepage_definitions()),
        'frontendUrl' => kb_frontend_origin(),
        'assetBaseUrl' => defined('KB_PUBLIC_ASSET_BASE_URL') ? KB_PUBLIC_ASSET_BASE_URL : kb_frontend_origin() . '/media',
        'design' => kb_design_data(),
        'designUrl' => admin_url('admin.php?page=kb-design'),
        'previewUrl' => kb_frontend_origin() . '/auth/login?redirect=' . rawurlencode('/?preview=draft'),
    )) . ';', 'before');
    foreach (glob(__DIR__ . '/blocks/homepage-*/block.json') as $file) { register_block_type(dirname($file)); }
});

function kb_homepage_post() {
    $post = get_post((int) get_option('kb_homepage_id', 0));
    return $post && $post->post_type === 'kb_homepage' ? $post : null;
}

function kb_homepage_starter() {
    $names = array('kb/homepage-hero', 'kb/homepage-search', 'kb/homepage-events', 'kb/homepage-funding', 'kb/homepage-organization');
    return implode("\n\n", array_map(function ($name) {
        return serialize_block(array('blockName' => $name, 'attrs' => $name === 'kb/homepage-hero' ? array('searchMode' => 'separate') : array(), 'innerBlocks' => array(), 'innerHTML' => '', 'innerContent' => array()));
    }, $names));
}

function kb_homepage_create() {
    if (!current_user_can('edit_others_pages')) { return new WP_Error('kb_homepage_forbidden', 'Only editors can manage the homepage.', array('status' => 403)); }
    if ($post = kb_homepage_post()) { return $post->ID; }
    // A short option lock prevents two editors from creating competing homepages.
    if (!add_option('kb_homepage_creating', time(), '', false)) {
        return new WP_Error('kb_homepage_busy', 'Homepage creation is already in progress.');
    }
    try {
        $id = wp_insert_post(array('post_type' => 'kb_homepage', 'post_title' => 'Knowledge Basket homepage', 'post_status' => 'draft', 'post_content' => wp_slash(kb_homepage_starter())), true);
        if (!is_wp_error($id)) { update_option('kb_homepage_id', $id, false); }
        return $id;
    } finally { delete_option('kb_homepage_creating'); }
}

add_action('admin_menu', function () {
    add_submenu_page('knowledge-basket', 'Homepage', 'Homepage', 'edit_others_pages', 'kb-homepage', function () {
        $post = kb_homepage_post();
        echo '<div class="wrap"><h1>Homepage</h1><p>Compose the public homepage with blocks. Event and funding collections use current public records. Restore earlier layouts with WordPress revisions.</p>';
        if ($post) {
            echo '<p><a class="button button-primary" href="' . esc_url(get_edit_post_link($post->ID)) . '">Edit homepage</a></p><p>Save a draft and preview it before publishing. A draft homepage leaves the existing homepage in place.</p>';
        } else {
            echo '<form method="post" action="' . esc_url(admin_url('admin-post.php')) . '"><input type="hidden" name="action" value="kb_create_homepage">';
            wp_nonce_field('kb_create_homepage');
            submit_button('Create homepage draft');
            echo '</form>';
        }
        echo '</div>';
    });
}, 100);
add_action('admin_post_kb_create_homepage', function () {
    check_admin_referer('kb_create_homepage');
    $id = kb_homepage_create();
    if (is_wp_error($id)) { wp_die(esc_html($id->get_error_message()), '', array('response' => 403)); }
    wp_safe_redirect(get_edit_post_link($id, 'raw')); exit;
});

add_filter('allowed_block_types_all', function ($allowed, $context) {
    if (($context->post->post_type ?? '') !== 'kb_homepage') { return $allowed; }
    return array_merge(array_keys(kb_homepage_definitions()), array('core/paragraph', 'core/heading', 'core/list', 'core/list-item', 'core/quote', 'core/image'));
}, 20, 2);

add_filter('rest_pre_dispatch', function ($result, $server, $request) {
    if (preg_match('~^/wp/v2/kb_homepage(?:/|$)~', $request->get_route())) {
        if (!current_user_can('edit_others_pages')) { return new WP_Error('kb_homepage_forbidden', 'Only editors can manage the homepage.', array('status' => is_user_logged_in() ? 403 : 401)); }
    }
    return $result;
}, PHP_INT_MAX, 3);
add_filter('rest_post_dispatch', function ($response, $server, $request) {
    if (preg_match('~^/wp/v2/kb_homepage(?:/|$)~', $request->get_route())) { $response->header('Cache-Control', 'private, no-store'); }
    return $response;
}, 20, 3);

function kb_homepage_blocks($content) {
    $definitions = kb_homepage_definitions();
    $output = array(); $hero_count = 0; $search_count = 0; $node_count = 0;
    $invalid = function ($message) { return new WP_Error('kb_homepage_blocks', $message, array('status' => 400)); };
    $validate_content = function ($blocks, $depth = 0) use (&$validate_content, &$node_count) {
        if ($depth > 5) { return false; }
        foreach ($blocks as $block) {
            if (++$node_count > 120 || !in_array($block['blockName'], array('core/paragraph', 'core/heading', 'core/list', 'core/list-item', 'core/quote', 'core/image'), true) || !empty($block['attrs']['metadata']['bindings'])) { return false; }
            // Text sections use the site's typography, not unsupported editor styling controls.
            if (!empty($block['attrs']['style']) || !empty($block['attrs']['textColor']) || !empty($block['attrs']['backgroundColor']) || !empty($block['attrs']['fontSize'])) { return false; }
            if ($block['blockName'] === 'core/heading' && ($block['attrs']['level'] ?? 2) === 1) { return false; }
            if (!$validate_content($block['innerBlocks'], $depth + 1)) { return false; }
        }
        return true;
    };
    if (strlen($content) > 131072) { return $invalid('The homepage is too large. Use fewer sections.'); }
    foreach (parse_blocks($content) as $block) {
        if (!$block['blockName'] && !trim($block['innerHTML'])) { continue; }
        if (count($output) >= 24) { return $invalid('Use at most 24 homepage blocks.'); }
        $name = $block['blockName'];
        if (isset($definitions[$name])) {
            if ($name === 'kb/homepage-item') { return $invalid('Selected listings belong inside a Collection.'); }
            $references = array();
            if ($name === 'kb/homepage-collection') {
                foreach ($block['innerBlocks'] as $child) {
                    if ($child['blockName'] !== 'kb/homepage-item' || $child['innerBlocks'] || trim($child['innerHTML']) || !empty($child['attrs']['metadata']['bindings'])) { return $invalid('Collections contain only selected listing blocks.'); }
                    $references[] = array('kind' => $child['attrs']['kind'] ?? 'events', 'recordId' => $child['attrs']['recordId'] ?? '');
                }
                if (!kb_collection_references($references)) { return $invalid('Choose up to 12 unique listings.'); }
            } elseif ($block['innerBlocks']) { return $invalid('This section cannot contain nested blocks.'); }
            if (trim($block['innerHTML']) || !empty($block['attrs']['metadata']['bindings'])) { return $invalid('Custom HTML and bindings are not supported in homepage sections.'); }
            $attrs = array();
            foreach ($definitions[$name]['attributes'] as $key => $schema) {
                $value = $block['attrs'][$key] ?? $schema['default'];
                if (is_wp_error(rest_validate_value_from_schema($value, $schema, $key))) { return $invalid('Check the homepage field: ' . $key . '.'); }
                if (is_string($value)) {
                    if (strlen($value) > ($key === 'description' ? 1500 : 500)) { return $invalid('The homepage field is too long: ' . $key . '.'); }
                    if (in_array($key, array('imageUrl'), true) && $value !== '' && !preg_match('~^https?://[^\s]+$~iD', $value)) { return $invalid('Choose an image with an HTTP or HTTPS URL.'); }
                    if ($key === 'organizationId' && $value !== '' && !kb_content_uuid($value)) { return $invalid('Choose an organization from the directory.'); }
                    $value = sanitize_text_field($value);
                }
                $attrs[$key] = $value;
            }
            if ($name === 'kb/homepage-hero') {
                if (++$hero_count > 1 || count($output) !== 0 || trim($attrs['title']) === '') { return $invalid('Keep one hero with a title at the beginning of the homepage.'); }
            }
            if ($name === 'kb/homepage-search' && ++$search_count > 1) { return $invalid('Use one homepage search block.'); }
            $output[] = array('id' => 'block-' . count($output), 'type' => substr($name, strlen('kb/homepage-')), 'attributes' => $attrs) + ($name === 'kb/homepage-collection' ? array('references' => $references) : array());
        } else {
            if (!$validate_content(array($block))) { return $invalid('Use supported text and image blocks with the site typography. Queries, embeds, bindings and custom HTML are not supported.'); }
            $output[] = array('id' => 'block-' . count($output), 'type' => 'content', 'html' => wp_kses_post(render_block($block)));
        }
    }
    if ($hero_count !== 1) { return $invalid('Add the homepage hero as the first block.'); }
    return $output;
}

add_filter('rest_pre_insert_kb_homepage', function ($prepared, $request) {
    $id = (int) $request['id'];
    $content = $prepared->post_content ?? ($id ? get_post_field('post_content', $id) : '');
    $blocks = kb_homepage_blocks($content);
    if (is_wp_error($blocks)) { return $blocks; }
    if (!$id) { $prepared->id = 0; $prepared->post_parent = 0; }
    return $prepared;
}, 10, 2);

function kb_homepage_response($request) {
    $post = kb_homepage_post();
    $preview = $request->get_route() === '/kb/v1/homepage/preview';
    if ($preview) {
        $session = kb_auth_session($request);
        if (is_wp_error($session)) { return $session; }
        $user_id = $session->get_data()['user']['wordpressId'];
        if (!$post || !user_can($user_id, 'edit_others_pages') || !user_can($user_id, 'edit_post', $post->ID)) { return new WP_Error('kb_homepage_forbidden', 'You cannot preview this homepage.', array('status' => 403)); }
        $autosave = wp_get_post_autosave($post->ID, $user_id);
        if ($autosave && $autosave->post_modified_gmt >= $post->post_modified_gmt) { $post = $autosave; }
    } elseif (!$post || $post->post_status !== 'publish' || $post->post_password !== '') {
        return new WP_REST_Response(array('version' => 1, 'page' => null), 200, array('Cache-Control' => 'no-store'));
    }
    $blocks = kb_homepage_blocks($post->post_content);
    if (is_wp_error($blocks)) { return new WP_Error('kb_homepage_invalid', 'The homepage contains unsupported content.', array('status' => 503)); }
    foreach ($blocks as &$block) {
        if ($block['type'] !== 'collection') { continue; }
        $resolved = kb_collection_resolve($block['attributes'], $block['references']);
        if (is_wp_error($resolved)) { return $resolved; }
        $block['items'] = $resolved['items'];
        // Public composition does not expose references to hidden or withdrawn records.
        $available = array_column($resolved['items'], 'id');
        $block['references'] = array_values(array_filter($block['references'], function ($ref) use ($available) { return in_array($ref['recordId'], $available, true); }));
    }
    unset($block);
    return new WP_REST_Response(array('version' => 1, 'page' => array('blocks' => $blocks)), 200, array('Cache-Control' => $preview ? 'private, no-store' : 'no-store'));
}

add_action('rest_api_init', function () {
    register_rest_route('kb/v1', '/homepage', array('methods' => 'GET', 'callback' => 'kb_homepage_response', 'permission_callback' => '__return_true'));
    register_rest_route('kb/v1', '/homepage/preview', array('methods' => 'POST', 'callback' => 'kb_homepage_response', 'permission_callback' => 'kb_auth_service_permission'));
});
add_filter('preview_post_link', function ($url, $post) {
    return $post->post_type === 'kb_homepage' ? kb_frontend_origin() . '/auth/login?redirect=' . rawurlencode('/?preview=draft') : $url;
}, 10, 2);
