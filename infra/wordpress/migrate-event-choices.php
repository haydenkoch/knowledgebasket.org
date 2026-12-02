<?php
// Explicit local migration: wp eval-file wp-content/plugins/knowledge-basket/migrate-event-choices.php
if (!defined('ABSPATH') || !defined('WP_CLI') || wp_get_environment_type() !== 'local') { throw new Exception('Local WordPress CLI only.'); }
function kb_event_seed_term($label, $taxonomy, $parent = 0) {
    $term = get_term_by('name', $label, $taxonomy);
    if ($term) { return $term->term_id; }
    $created = wp_insert_term($label, $taxonomy, array('parent' => $parent));
    if (is_wp_error($created)) { throw new Exception($created->get_error_message()); }
    return $created['term_id'];
}
$groups = array(
    'Art Exhibit / Performance' => array('Art Exhibit', 'Performance'),
    'Community Meeting / Forum' => array('Community Meeting', 'Forum'),
    'Conference / Summit / Symposium' => array('Conference', 'Summit', 'Symposium'),
    'Festival / Celebration' => array('Festival', 'Celebration'),
    'Film Screening / Festival' => array('Film Screening', 'Festival'),
    'Powwow / Big Time' => array('Powwow', 'Big Time'),
    'Trade Show / Marketplace' => array('Trade Show', 'Marketplace'),
    'Other' => array(),
);
// Reruns must not undo editor-managed names, parents or retirement.
if (!get_option('kb_event_vocabulary_seeded')) {
    $memberships = array();
    foreach ($groups as $label => $children) {
        $group = kb_event_seed_term($label, 'kb_event_type');
        foreach ($children as $child) { $memberships[$child][] = $group; }
    }
    foreach ($memberships as $label => $parents) {
        $id = kb_event_seed_term($label, 'kb_event_type', count($parents) === 1 ? $parents[0] : 0);
        if (count($parents) > 1) { update_term_meta($id, '_kb_additional_groups', array_map('strval', $parents)); }
    }
    foreach (array('General Public', 'Indigenous Only', 'By Profession') as $label) { kb_event_seed_term($label, 'kb_event_audience'); }
    foreach (array('California', 'Sierra Nevada', 'Northern California', 'National', 'Virtual', 'No Restriction') as $label) { kb_event_seed_term($label, 'kb_event_region'); }
    update_option('kb_event_vocabulary_seeded', 1, false);
}
global $wpdb;
$ids = $wpdb->get_col("SELECT ID FROM {$wpdb->posts} WHERE post_type='kb_events' AND post_status<>'auto-draft' ORDER BY ID");
$changed = 0;
foreach ($ids as $id) {
    $old = get_post_meta($id, '_kb_data', true); $old = is_array($old) ? $old : array(); $data = $old;
    foreach (kb_event_vocabularies() as $field => $config) {
        if (isset($old[$field])) { continue; }
        $value = $old[$config['legacy']] ?? null;
        if ($field === 'eventTypeIds' && empty($value)) { $value = $old['type'] ?? null; }
        $labels = array_values(array_filter(is_array($value) ? $value : array($value), function ($label) { return is_string($label) && trim($label) !== ''; }));
        // Never split composite labels or merge similar words automatically.
        $data[$field] = array_values(array_unique(array_map(function ($label) use ($config) { return (string) kb_event_seed_term($label, $config['taxonomy']); }, $labels)));
    }
    if (!array_key_exists('overrideVenueDetails', $data)) { $data['overrideVenueDetails'] = !empty($old['location']) || !empty($old['address']) || isset($old['lat']) || isset($old['lng']); }
    if (!array_key_exists('registrationRequired', $data)) { $data['registrationRequired'] = !empty($old['registrationUrl']) || !empty($old['registrationDeadline']) || !empty($old['waitlistUrl']); }
    if ($data === $old) { continue; }
    $valid = kb_event_choices_validate($data, $data);
    if (is_wp_error($valid)) { throw new Exception($valid->get_error_message()); }
    wp_save_post_revision($id);
    add_post_meta($id, '_kb_before_event_choices', wp_slash($old), true);
    update_post_meta($id, '_kb_data', wp_slash($data));
    $result = get_post_meta($id, '_kb_data', true) === $data ? kb_content_index($id) : new WP_Error('storage', 'Metadata readback failed.');
    if (is_wp_error($result)) { update_post_meta($id, '_kb_data', wp_slash($old)); kb_content_index($id); throw new Exception('Stopped at event ' . $id . ': ' . $result->get_error_message()); }
    wp_save_post_revision($id); $changed++;
}
WP_CLI::success(count($ids) . ' events inspected; ' . $changed . ' migrated. Original metadata retained; UUIDs, slugs and publication state untouched.');
