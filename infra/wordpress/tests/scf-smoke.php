<?php
if (!defined('ABSPATH') || wp_get_environment_type() !== 'local') { throw new Exception('Local WordPress only.'); }
if (!function_exists('acf_get_field')) { throw new Exception('SCF must be active.'); }
global $wpdb;
$fixtures = array(); $users = array(); $suffix = substr(wp_generate_uuid4(), 0, 8);
function kb_scf_assert($condition, $message) { if (!$condition) { throw new Exception($message); } }
function kb_scf_test_values($values) { $result = array(); foreach ($values as $name => $value) { $result[kb_scf_key($name)] = $value; } return $result; }
try {
    $admin = get_user_by('login', 'kbadmin'); wp_set_current_user($admin->ID);
    $before = (int) $wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->prefix}kb_records");
    $member = wp_insert_user(array('user_login' => 'kb-scf-' . $suffix, 'user_pass' => wp_generate_password(40), 'user_email' => $suffix . '@example.test', 'role' => 'subscriber'));
    kb_scf_assert(!is_wp_error($member), 'User fixture failed.'); $users[] = $member;
    foreach (array('kb_organizations', 'kb_events') as $type) {
        $id = wp_insert_post(array('post_type' => $type, 'post_title' => 'SCF smoke ' . $suffix, 'post_name' => 'scf-smoke-' . $suffix . '-' . $type, 'post_status' => 'draft', 'post_author' => $member));
        kb_scf_assert($id > 0, 'Post fixture failed.'); $fixtures[] = $id;
    }
    [$org, $event] = $fixtures;
    $org_uuid = get_post_meta($org, '_kb_id', true);
    $nonce = wp_create_nonce('post');
    $data = array('timezone' => 'America/Los_Angeles', 'startDate' => '2027-06-01 12:34:56', 'endDate' => '2027-06-01 14:34:56', 'organizationId' => (string) $org, 'eventFormat' => 'hybrid', 'virtualEventUrl' => 'https://example.test/event', 'imageUrl' => 'https://example.test/cover.jpg', 'adminNotes' => 'STAFF ONLY', 'pricingTiers' => array(array(kb_scf_key('pricingTiers_label') => 'General', kb_scf_key('pricingTiers_price') => '12.50')), 'topicIds' => array(), 'featured' => '1');
    $result = kb_scf_persist($event, kb_scf_test_values($data), $nonce);
    kb_scf_assert($result === true, 'Save failed: ' . (is_wp_error($result) ? $result->get_error_message() : 'unknown'));
    $saved = get_post_meta($event, '_kb_data', true);
    kb_scf_assert($saved['startDate'] === '2027-06-01T19:34:56+00:00' && $saved['organizationId'] === $org_uuid && $saved['pricingTiers'][0]['price'] === 12.5 && $saved['topicIds'] === array(), 'Types/UTC/UUIDs changed.');
    kb_scf_assert(!metadata_exists('post', $event, 'kb_event_startDate'), 'Duplicate SCF storage created.');
    kb_scf_assert(acf_get_value($event, acf_get_field(kb_scf_key('startDate'))) === '2027-06-01 12:34:56', 'Date load timezone failed.');
    $roundtrip = array();
    foreach (kb_scf_fields() as $definition) {
        if (!isset($definition['kb_name'])) { continue; }
        $field = acf_get_field($definition['key']);
        $roundtrip[$field['key']] = acf_get_value($event, $field);
    }
    kb_scf_assert(!is_wp_error(kb_scf_prepare($event, $roundtrip)), 'Full SCF load/save cannot round-trip.');
    $revisions = wp_get_post_revisions($event); $revision = 0;
    foreach ($revisions as $row) { if ((get_post_meta($row->ID, '_kb_data', true)['startDate'] ?? '') === $saved['startDate']) { $revision = $row->ID; break; } }
    kb_scf_assert($revision > 0, 'SCF structured revision missing.');
    kb_scf_assert(kb_scf_persist($event, kb_scf_test_values(array('startDate' => '2028-01-01 10:00:00', 'endDate' => '2028-01-01 12:00:00')), $nonce) === true, 'Partial save failed.');
    kb_scf_assert(get_post_meta($event, '_kb_data', true)['adminNotes'] === 'STAFF ONLY', 'Partial save dropped private data.');
    wp_restore_post_revision($revision);
    kb_scf_assert(get_post_meta($event, '_kb_data', true)['startDate'] === $saved['startDate'], 'SCF revision restore failed.');
    kb_scf_assert($wpdb->get_var($wpdb->prepare("SELECT start_at FROM {$wpdb->prefix}kb_records WHERE post_id=%d", $event)) === '2027-06-01 19:34:56', 'Restored date index stale.');
    $baseline = get_post_meta($event, '_kb_data', true);
    foreach (array(array('eventUrl' => 'javascript:alert(1)'), array('organizationId' => '99999999'), array('timezone' => 'not-a-zone'), array('startDate' => '2027-03-14 02:30:00'), array('featured' => 'yes')) as $invalid) {
        kb_scf_assert(is_wp_error(kb_scf_persist($event, kb_scf_test_values($invalid), $nonce)), 'Invalid field accepted.');
        kb_scf_assert(get_post_meta($event, '_kb_data', true) === $baseline, 'Failed save mutated data.');
    }
    kb_scf_assert(is_wp_error(kb_scf_persist($event, kb_scf_test_values(array('cost' => 'bad nonce')), 'invalid')), 'Missing CSRF protection.');
    // Exercise the same native metabox save hook used by the block editor.
    $_POST = array('post_ID' => $event, '_acf_nonce' => $nonce, 'acf' => kb_scf_test_values(array('cost' => 'Free')));
    wp_update_post(array('ID' => $event, 'post_title' => 'SCF smoke saved ' . $suffix));
    $_POST = array();
    kb_scf_assert(get_post_meta($event, '_kb_data', true)['cost'] === 'Free', 'Native metabox save did not persist.');
    wp_set_current_user($member); $member_nonce = wp_create_nonce('post');
    kb_scf_assert(acf_get_value($event, acf_get_field(kb_scf_key('adminNotes'))) === false, 'Staff notes leaked.');
    kb_scf_assert(acf_get_value($event, acf_get_field(kb_scf_key('organizationId'))) === false, 'Hidden selected relation leaked.');
    foreach (array('adminNotes' => 'changed', 'featured' => '1', 'visibility' => 'private') as $name => $value) { kb_scf_assert(is_wp_error(kb_scf_persist($event, kb_scf_test_values(array($name => $value)), $member_nonce)), 'Member changed editorial field.'); }
    kb_scf_assert(is_wp_error(kb_scf_persist($event, kb_scf_test_values(array('organizationId' => (string) $org)), $member_nonce)), 'Member selected draft relationship.');
    kb_scf_assert(is_wp_error(kb_scf_persist($event, kb_scf_test_values(array('organizationId' => '', 'cost' => 'Free admission')), $member_nonce)), 'Blank concealed relation silently cleared the link.');
    kb_scf_assert(get_post_meta($event, '_kb_data', true)['organizationId'] === $org_uuid, 'Concealed relationship was lost.');
    wp_set_current_user($admin->ID);
    kb_scf_assert(kb_scf_persist($event, kb_scf_test_values(array('organizationId' => '')), wp_create_nonce('post')) === true, 'Editor could not resolve the restricted relationship.');
    wp_set_current_user($member);
    kb_scf_assert(kb_scf_persist($event, kb_scf_test_values(array('cost' => 'Free admission')), $member_nonce) === true, 'Owner edit failed.');
    wp_set_current_user(0);
    kb_scf_assert(is_wp_error(kb_scf_prepare($event, array())), 'Anonymous edit allowed.');
    kb_scf_assert(acf_get_value($event, acf_get_field(kb_scf_key('adminNotes'))) === false, 'Anonymous metadata leak.');
    $filters = kb_admin_view_filters(array('kb_window' => 'upcoming', 'post_status' => 'pending', 'redirect_to' => 'https://example.test', 'kb_org' => 'invalid', 'orderby' => 'unsafe'));
    kb_scf_assert($filters === array('post_status' => 'pending', 'kb_window' => 'upcoming'), 'Saved view accepts unsafe filters.');
    WP_CLI::success('SCF native save/load, repeaters, UTC, UUIDs, revision restore/index, partial saves, nonce/owner/staff/privacy checks and saved-view allowlist.');
} finally {
    $_POST = array(); wp_set_current_user(get_user_by('login', 'kbadmin')->ID);
    foreach (array_reverse($fixtures) as $id) { if (str_contains(get_post($id)->post_name, $suffix)) { wp_delete_post($id, true); } }
    require_once ABSPATH . 'wp-admin/includes/user.php';
    foreach ($users as $id) { if (str_contains(get_userdata($id)->user_login, $suffix)) { wp_delete_user($id); } }
    kb_scf_assert((int) $wpdb->get_var("SELECT COUNT(*) FROM {$wpdb->prefix}kb_records") === $before, 'Fixture cleanup changed original counts.');
    WP_CLI::line('Removed disposable SCF fixtures.');
}
