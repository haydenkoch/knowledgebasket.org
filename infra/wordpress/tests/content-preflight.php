<?php
// Read-only preflight against a private snapshot manifest. No import or DB writes.
if (!defined('ABSPATH') || wp_get_environment_type() !== 'local') { throw new Exception('Local WordPress only.'); }
$manifest = json_decode(file_get_contents($args[0] ?? ''), true, 512, JSON_THROW_ON_ERROR);
if (($manifest['version'] ?? null) !== 1 || !is_array($manifest['records'] ?? null)) { throw new Exception('Invalid content manifest.'); }
$identities = array(); $slugs = array(); $redpages = array(); $issues = array(); $counts = array(); $statuses = array();
foreach ($manifest['records'] as $record) {
    $kind = $record['kind']; $row = $record['data'];
    $identities[$row['id']] = $kind;
}
foreach ($manifest['records'] as $record) {
    $kind = $record['kind']; $row = $record['data'];
    $counts[$kind] = ($counts[$kind] ?? 0) + 1;
    $state = $row['status'] ?? 'draft'; $statuses[$kind][$state] = ($statuses[$kind][$state] ?? 0) + 1;
    $validated = kb_content_validate($kind, $row);
    $problems = array();
    if (is_wp_error($validated)) { $problems[] = $validated->get_error_message(); }
    if (!kb_content_uuid($row['id'] ?? null) || empty($row['slug'])) { $problems[] = 'Missing stable UUID or slug'; }
    if (isset($slugs[$kind][$row['slug']])) { $problems[] = 'Duplicate slug'; }
    $slugs[$kind][$row['slug']] = true;
    foreach (array('organizationId' => 'organizations', 'venueId' => 'venues', 'parentEventId' => 'events') as $field => $target) {
        if (!empty($row[$field]) && (($identities[$row[$field]] ?? null) !== $target || $row[$field] === $row['id'])) { $problems[] = 'Invalid relation: ' . $field; }
    }
    if ($kind === 'redpages') {
        if (empty($row['organizationId'])) { $problems[] = 'Missing Red Pages organization'; }
        elseif (isset($redpages[$row['organizationId']])) { $problems[] = 'Duplicate Red Pages organization'; }
        else { $redpages[$row['organizationId']] = true; }
    }
    if ($state === 'published') {
        foreach (kb_content_contract()[$kind]['fields'] as $key => $field) {
            $value = $row[$key] ?? $field['default'] ?? null;
            if ($field['required'] && ($value === null || $value === '')) { $problems[] = 'Required for publication: ' . $key; }
        }
    }
    foreach ($problems as $message) { $issues[$kind . ': ' . $message] = ($issues[$kind . ': ' . $message] ?? 0) + 1; }
}
WP_CLI::line(wp_json_encode(array('records' => count($manifest['records']), 'counts' => $counts, 'statuses' => $statuses, 'issues' => $issues, 'applied' => false)));
