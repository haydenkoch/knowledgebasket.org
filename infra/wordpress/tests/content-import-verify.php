<?php
// Read-only identity and relationship verification after a local rehearsal import.
if (!defined('ABSPATH') || wp_get_environment_type() !== 'local') { throw new Exception('Local WordPress only.'); }
global $wpdb;
$manifest = json_decode(file_get_contents($args[0] ?? ''), true, 512, JSON_THROW_ON_ERROR);
$issues = array(); $counts = array(); $matched = 0;
foreach ($manifest['records'] as $record) {
    $kind = $record['kind']; $expected = $record['data'];
    $indexed = $wpdb->get_row($wpdb->prepare("SELECT * FROM {$wpdb->prefix}kb_records WHERE id=%s AND kind=%s", $expected['id'], $kind));
    if (!$indexed) { $issues[] = $kind . ': missing indexed ID'; continue; }
    $actual = kb_content_record($indexed->post_id);
    foreach (array('id', 'slug', 'status', 'organizationId', 'venueId', 'parentEventId') as $field) {
        if (($actual[$field] ?? null) !== ($expected[$field] ?? null)) { $issues[] = $kind . ': mismatched ' . $field; }
    }
    if ($indexed->slug !== $expected['slug']) { $issues[] = $kind . ': mismatched index slug'; }
    $counts[$kind] = ($counts[$kind] ?? 0) + 1; $matched++;
}
$orphans = (int) $wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->prefix}kb_records r LEFT JOIN {$wpdb->prefix}kb_records o ON o.id=r.redpage_org AND o.kind='organizations' WHERE r.kind='redpages' AND o.id IS NULL");
WP_CLI::line(wp_json_encode(array('expected' => count($manifest['records']), 'matched' => $matched, 'counts' => $counts, 'orphanRedPages' => $orphans, 'issues' => array_count_values($issues))));
if ($issues || $orphans) { WP_CLI::error('Local import verification failed.'); }
