<?php
if (!defined('ABSPATH')) { exit; }
// A plugin-owned block theme exposes WordPress Styles, revisions and Font Library.
register_theme_directory(__DIR__ . '/themes');

function kb_design_defaults() {
    return json_decode(file_get_contents(__DIR__ . '/themes/knowledge-basket/theme.json'), true);
}
function kb_design_presets($group) {
    $result = array();
    foreach (array('default', 'theme', 'custom') as $origin) {
        foreach ($group[$origin] ?? array() as $preset) {
            if (isset($preset['slug'])) { $result[$preset['slug']] = $preset; }
        }
    }
    return $result;
}
function kb_design_resolve($value, $presets, $field) {
    if (is_string($value) && preg_match('/^var:preset\|[^|]+\|([a-z0-9-]+)$/D', $value, $match)) { return $presets[$match[1]][$field] ?? ''; }
    return is_string($value) ? $value : '';
}
function kb_design_data() {
    $defaults = kb_design_defaults();
    $settings = wp_get_global_settings();
    $styles = wp_get_global_styles();
    $palette = kb_design_presets($settings['color']['palette'] ?? array());
    $colors = array();
    foreach ($defaults['settings']['color']['palette'] as $preset) {
        $value = $palette[$preset['slug']]['color'] ?? $preset['color'];
        $colors[$preset['slug']] = is_string($value) && preg_match('/^#[a-f0-9]{3,8}$/iD', $value) ? $value : $preset['color'];
    }
    foreach (array('background' => $styles['color']['background'] ?? '', 'foreground' => $styles['color']['text'] ?? '', 'primary' => $styles['elements']['link']['color']['text'] ?? '') as $role => $raw) {
        $value = kb_design_resolve($raw, $palette, 'color');
        if (preg_match('/^#(?:[a-f0-9]{3}|[a-f0-9]{4}|[a-f0-9]{6}|[a-f0-9]{8})$/iD', $value)) { $colors[$role] = $value; }
    }
    $families = kb_design_presets($settings['typography']['fontFamilies'] ?? array());
    $fonts = array(); $faces = array();
    foreach ($families as $preset) {
        $family = $preset['fontFamily'] ?? '';
        if (!is_string($family) || strlen($family) > 200 || !preg_match('/^[a-z0-9 ,\'"_-]+$/iD', $family)) { continue; }
        $fonts[] = array('value' => $family, 'label' => sanitize_text_field($preset['name'] ?? $preset['slug']));
        foreach (array_slice($preset['fontFace'] ?? array(), 0, 20) as $face) {
            $src = is_array($face['src'] ?? null) ? $face['src'] : array($face['src'] ?? '');
            foreach ($src as $url) {
                if (!is_string($url) || strlen($url) > 2048 || !preg_match('~^https?://[^\s<>"\'\\\\]+$~iD', $url)) { continue; }
                $faces[] = array('family' => $face['fontFamily'] ?? $family, 'src' => $url, 'weight' => (string) ($face['fontWeight'] ?? '400'), 'style' => $face['fontStyle'] ?? 'normal');
            }
        }
    }
    $body = kb_design_resolve($styles['typography']['fontFamily'] ?? '', $families, 'fontFamily');
    $heading = kb_design_resolve($styles['elements']['heading']['typography']['fontFamily'] ?? '', $families, 'fontFamily');
    $valid_fonts = array_column($fonts, 'value');
    $metrics = $defaults['settings']['custom']['kb'];
    foreach (array('radius' => array(0, 32), 'gap' => array(8, 48), 'sectionPadding' => array(16, 96), 'bodySize' => array(14, 22), 'headingSize' => array(20, 48)) as $key => $range) {
        $value = $settings['custom']['kb'][$key] ?? $metrics[$key];
        if (is_numeric($value)) { $metrics[$key] = max($range[0], min($range[1], (int) $value)); }
    }
    $sizes = kb_design_presets($settings['typography']['fontSizes'] ?? array());
    foreach (array('bodySize' => $styles['typography']['fontSize'] ?? '', 'headingSize' => $styles['elements']['heading']['typography']['fontSize'] ?? '') as $key => $raw) {
        $value = kb_design_resolve($raw, $sizes, 'size');
        if (preg_match('/^([0-9.]+)(px|rem)$/D', $value, $match)) { $metrics[$key] = max($key === 'bodySize' ? 14 : 20, min($key === 'bodySize' ? 22 : 48, (float) $match[1] * ($match[2] === 'rem' ? 16 : 1))); }
    }
    $shadow = $settings['custom']['kb']['shadow'] ?? 'soft';
    $metrics['shadow'] = in_array($shadow, array('none', 'soft', 'raised'), true) ? $shadow : 'soft';
    return array('version' => 1, 'colors' => $colors, 'fonts' => array('body' => in_array($body, $valid_fonts, true) ? $body : 'josefin-sans, sans-serif', 'heading' => in_array($heading, $valid_fonts, true) ? $heading : 'bodoni-std, serif'), 'metrics' => $metrics, 'fontFaces' => array_slice($faces, 0, 80), 'fontOptions' => $fonts);
}
add_action('rest_api_init', function () {
    register_rest_route('kb/v1', '/design', array('methods' => 'GET', 'permission_callback' => '__return_true', 'callback' => function () {
        return new WP_REST_Response(kb_design_data(), 200, array('Cache-Control' => 'no-store'));
    }));
});
add_action('admin_menu', function () {
    add_submenu_page('knowledge-basket', 'Design', 'Design', 'edit_theme_options', 'kb-design', function () {
        echo '<div class="wrap"><h1>Design</h1><p>Shared by the website and homepage editor. Save to apply site-wide.</p><div id="kb-design"></div></div>';
    });
}, 101);
add_action('admin_enqueue_scripts', function ($hook) {
    if (!str_ends_with($hook, '_page_kb-design')) { return; }
    wp_enqueue_style('wp-components');
    wp_enqueue_script('kb-design', plugins_url('design.js', __FILE__), array('wp-element', 'wp-components', 'wp-api-fetch'), filemtime(__DIR__ . '/design.js'), true);
    wp_add_inline_script('kb-design', 'window.kbDesign=' . wp_json_encode(array('data' => kb_design_data(), 'id' => WP_Theme_JSON_Resolver::get_user_global_styles_post_id(true), 'defaults' => kb_design_defaults(), 'stylesUrl' => admin_url('site-editor.php?path=/wp_global_styles'), 'homepageUrl' => admin_url('admin.php?page=kb-homepage'))) . ';', 'before');
});
