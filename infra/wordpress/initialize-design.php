<?php
// Idempotent local upgrade. Never reset records or replace the existing homepage.
if (!defined('ABSPATH') || PHP_SAPI !== 'cli' || wp_get_environment_type() !== 'local') { throw new Exception('Run through the local WordPress PHP CLI.'); }
$previous = get_stylesheet();
switch_theme('knowledge-basket');
$after = 0; $count = 0;
do {
    $batch = $wpdb->get_col($wpdb->prepare("SELECT post_id FROM {$wpdb->prefix}kb_records WHERE kind IN ('events','jobs','funding') AND post_id>%d ORDER BY post_id LIMIT 100", $after));
    foreach ($batch as $id) { kb_collection_index($id); $after = (int) $id; $count++; }
} while (count($batch) === 100);
update_option('kb_collection_index_version', 1, false);
echo wp_json_encode(array('previousTheme'=>$previous,'theme'=>get_stylesheet(),'indexed'=>$count)), PHP_EOL;
