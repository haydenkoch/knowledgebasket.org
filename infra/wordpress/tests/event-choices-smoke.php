<?php
if (!defined('ABSPATH') || wp_get_environment_type() !== 'local') { throw new Exception('Local WordPress only.'); }
function kb_choice_assert($condition, $message) { if (!$condition) { throw new Exception($message); } }
function kb_choice_values($values) { $out = array(); foreach ($values as $key => $value) { $out[kb_scf_key($key)] = $value; } return $out; }
$suffix = substr(wp_generate_uuid4(), 0, 8); $posts = array(); $terms = array();
global $wpdb;
$before = (int) $wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->prefix}kb_records");
try {
    wp_set_current_user(get_user_by('login', 'kbadmin')->ID); $nonce = wp_create_nonce('post');
    foreach (array('audienceIds', 'topicIds', 'eventTypeIds', 'regionIds') as $field) {
        $taxonomy = kb_event_vocabularies()[$field]['taxonomy'];
        $created = wp_insert_term('Choice fixture ' . $field . ' ' . $suffix, $taxonomy);
        kb_choice_assert(!is_wp_error($created), 'Could not create choice fixture.');
        $terms[$field] = (string) $created['term_id'];
    }
    foreach (array('kb_events', 'kb_events', 'kb_venues') as $type) {
        $id = wp_insert_post(array('post_type' => $type, 'post_status' => 'draft', 'post_name' => 'choice-fixture-' . $suffix . '-' . count($posts), 'post_title' => 'Choice fixture ' . $suffix));
        kb_choice_assert($id > 0, 'Could not create post fixture.'); $posts[] = $id;
    }
    [$event, $other, $venue] = $posts;
    $values = array('eventTypeIds' => array($terms['eventTypeIds']), 'audienceIds' => array($terms['audienceIds']), 'topicIds' => array($terms['topicIds']), 'regionIds' => $terms['regionIds'], 'timezone' => 'America/Los_Angeles', 'isAllDay' => '1', 'startDay' => '2027-06-01', 'endDay' => '2027-06-02');
    $saved = kb_scf_persist($event, kb_choice_values($values), $nonce);
    kb_choice_assert($saved === true, 'Save failed: ' . (is_wp_error($saved) ? $saved->get_error_message() : 'unknown'));
    $data = get_post_meta($event, '_kb_data', true);
    $prepared_field = acf_prepare_field(array_merge(acf_get_field(kb_scf_key('audienceIds')), array('value' => array($terms['audienceIds']))));
    kb_choice_assert(isset($prepared_field['choices'][$terms['audienceIds']]) && !str_contains($prepared_field['choices'][$terms['audienceIds']], 'retired'), 'Active choices unavailable during SCF render.');
    kb_choice_assert($data['startDate'] === '2027-06-01T07:00:00+00:00' && $data['endDate'] === '2027-06-03T06:59:59+00:00', 'All-day timezone or inclusive end failed.');
    kb_choice_assert(!isset($data['startDay']) && $data['regionIds'] === array($terms['regionIds']), 'Virtual or single-choice storage incorrect.');
    kb_choice_assert(wp_get_object_terms($event, 'kb_event_audience', array('fields' => 'ids')) === array((int) $terms['audienceIds']), 'Taxonomy projection missing.');
    $revisions = wp_get_post_revisions($event); $revision = 0;
    foreach ($revisions as $row) { if (!empty(get_post_meta($row->ID, '_kb_data', true)['audienceIds'])) { $revision = $row->ID; break; } }
    kb_choice_assert($revision > 0, 'Vocabulary revision missing.');
    wp_update_term((int) $terms['audienceIds'], 'kb_event_audience', array('name' => 'Renamed audience ' . $suffix));
    kb_choice_assert(kb_content_record($event, true)['audiences'] === array('Renamed audience ' . $suffix), 'Public rename did not resolve through stable ID.');
    update_term_meta((int) $terms['audienceIds'], '_kb_retired', true);
    kb_choice_assert(kb_scf_persist($event, kb_choice_values(array('audienceIds' => array($terms['audienceIds']), 'cost' => 'Free')), $nonce) === true, 'Existing retired selection cannot round-trip.');
    kb_choice_assert(is_wp_error(kb_scf_persist($other, kb_choice_values(array('audienceIds' => array($terms['audienceIds']))), $nonce)), 'New retired assignment accepted.');
    kb_choice_assert(is_wp_error(kb_scf_persist($event, kb_choice_values(array('audienceIds' => array($terms['topicIds']))), $nonce)), 'Wrong-taxonomy ID accepted.');
    kb_choice_assert(is_wp_error(kb_scf_persist($event, kb_choice_values(array('audienceIds' => array(true))), $nonce)), 'Boolean ID accepted.');
    kb_choice_assert(kb_scf_persist($event, kb_choice_values(array('audienceIds' => array())), $nonce) === true, 'Clearing selection failed.');
    wp_restore_post_revision($revision);
    kb_choice_assert(kb_content_record($event, true)['audiences'] === array('Renamed audience ' . $suffix), 'Revision did not restore current renamed audience.');
    kb_choice_assert(wp_get_object_terms($event, 'kb_event_audience', array('fields' => 'ids')) === array((int) $terms['audienceIds']), 'Revision projection stale.');
    $roundtrip = array();
    foreach (kb_scf_fields() as $definition) {
        if (!isset($definition['kb_name'])) { continue; }
        $field = acf_get_field($definition['key']); $roundtrip[$field['key']] = acf_get_value($event, $field);
    }
    $result = kb_scf_prepare($event, $roundtrip);
    kb_choice_assert(!is_wp_error($result), 'Full editor roundtrip failed: ' . (is_wp_error($result) ? $result->get_error_message() : ''));
    kb_choice_assert($result['startDate'] === $data['startDate'], 'Full all-day roundtrip changed start.');
    kb_choice_assert(kb_scf_persist($event, kb_choice_values(array('isAllDay' => '0', 'startDate' => '2027-06-01 09:30:00', 'endDate' => '2027-06-01 11:30:00', 'startDay' => '')), $nonce) === true, 'All-day to timed transition failed.');
    kb_choice_assert(get_post_meta($event, '_kb_data', true)['startDate'] === '2027-06-01T16:30:00+00:00', 'Timed value overwritten by hidden day.');
    foreach (array(array('startDay' => 'bad', 'isAllDay' => '1'), array('lat' => '91'), array('capacity' => '1.5'), array('endDate' => '2026-01-01 01:00:00')) as $bad) { kb_choice_assert(is_wp_error(kb_scf_persist($event, kb_choice_values($bad), $nonce)), 'Invalid event details accepted.'); }
    update_post_meta($venue, '_kb_data', array('address' => 'Venue address', 'lat' => 38, 'lng' => -121));
    wp_update_post(array('ID' => $venue, 'post_status' => 'publish')); kb_content_index($venue);
    kb_choice_assert(kb_scf_persist($event, kb_choice_values(array('venueId' => (string) $venue, 'overrideVenueDetails' => '0', 'address' => 'Preserved override')), $nonce) === true, 'Venue selection failed.');
    kb_choice_assert(kb_content_record($event, true)['address'] === 'Venue address', 'Public venue inheritance failed.');
    wp_update_post(array('ID' => $venue, 'post_status' => 'draft'));
    kb_choice_assert(kb_content_record($event, true)['address'] !== 'Venue address', 'Private venue details leaked.');
    $pricing = array('pricingMode' => 'tickets', 'pricingTiers' => array(array(kb_scf_key('pricingTiers_label') => 'General', kb_scf_key('pricingTiers_price') => '12.50'), array(kb_scf_key('pricingTiers_label') => 'Youth', kb_scf_key('pricingTiers_price') => '5')), 'registrationRequired' => '0', 'registrationUrl' => 'https://example.test/register');
    kb_choice_assert(kb_scf_persist($event, kb_choice_values($pricing), $nonce) === true, 'Pricing save failed.');
    $public = kb_content_record($event, true);
    kb_choice_assert($public['priceMin'] === 5 && $public['priceMax'] === 12.5 && $public['registrationUrl'] === null, 'Public ticket range or registration switch failed.');
    kb_choice_assert(kb_scf_persist($event, kb_choice_values(array('pricingMode' => 'none')), $nonce) === true, 'Price display change failed.');
    kb_choice_assert(kb_content_record($event, true)['pricingTiers'] === array() && count(get_post_meta($event, '_kb_data', true)['pricingTiers']) === 2, 'Switching price display lost stored ticket options.');
    $replacement = wp_insert_term('Replacement ' . $suffix, 'kb_event_audience'); $terms['replacement'] = (string) $replacement['term_id'];
    kb_choice_assert(kb_event_replace_choice('audienceIds', (int) $terms['audienceIds'], (int) $terms['replacement']) === 1, 'Explicit reassignment failed.');
    kb_choice_assert(get_post_meta($event, '_kb_data', true)['audienceIds'] === array($terms['replacement']), 'Replacement not persisted.');
    kb_choice_assert(!current_user_can(get_taxonomy('kb_event_audience')->cap->delete_terms), 'Hard deletion should not be available.');
    wp_set_current_user(0);
    kb_choice_assert(is_wp_error(kb_event_replace_choice('audienceIds', (int) $terms['replacement'], (int) $terms['audienceIds'])), 'Anonymous reassignment accepted.');
    kb_choice_assert(is_wp_error(kb_scf_prepare($event, array())), 'Anonymous event editing accepted.');
    WP_CLI::success('Managed choices, rename/retirement/reassignment, revisions, all-day dates, roundtrip, validation and private venue checks passed.');
} finally {
    wp_set_current_user(get_user_by('login', 'kbadmin')->ID);
    foreach ($posts as $id) { wp_delete_post($id, true); }
    foreach ($terms as $field => $id) { wp_delete_term((int) $id, $field === 'replacement' ? 'kb_event_audience' : kb_event_vocabularies()[$field]['taxonomy']); }
    kb_choice_assert((int) $wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->prefix}kb_records") === $before, 'Fixture cleanup changed original record counts.');
    WP_CLI::line('Removed disposable event choice fixtures.');
}
