<?php
// Only source-backed local records; the fifteen new placeholder organizations stay drafts.
if (!defined('ABSPATH') || wp_get_environment_type() !== 'local' || (defined('KB_SITE_ID') && KB_SITE_ID !== 'knowledgebasket-local')) { throw new Exception('Local only.'); }
$manifest = json_decode(file_get_contents($args[0] ?? ''), true, 512, JSON_THROW_ON_ERROR);
$records = array_values(array_filter($manifest['records'], function ($row) { return in_array($row['kind'], array('organizations', 'venues'), true); }));
if (count($records) !== 83 || count(array_filter($records, function ($row) { return $row['kind'] === 'organizations'; })) !== 38) { throw new Exception('Expected the original 38 organizations and 45 venues.'); }
global $wpdb;
$ids = array();
foreach ($records as $row) {
    $post_id = $wpdb->get_var($wpdb->prepare("SELECT post_id FROM {$wpdb->prefix}kb_records WHERE id=%s AND kind=%s", $row['data']['id'], $row['kind']));
    if (!$post_id) { throw new Exception('Source record missing locally.'); }
    $ids[] = (int) $post_id;
}
foreach ($ids as $id) {
    if (get_post_status($id) === 'draft') {
        $result = wp_update_post(array('ID' => $id, 'post_status' => 'publish'), true);
        if (is_wp_error($result) || get_post_status($id) !== 'publish') { throw new Exception('Publication failed.'); }
    }
}
WP_CLI::success('Restored publication on 83 source-backed local parent records; placeholders were not selected.');
