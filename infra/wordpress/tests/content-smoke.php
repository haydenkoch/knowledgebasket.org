<?php
if (!defined('ABSPATH') || wp_get_environment_type() !== 'local') { throw new Exception('Local WordPress only.'); }
kb_content_install();
global $created, $suffix;
$created = array();
$suffix = substr(wp_generate_uuid4(), 0, 8);
function kb_test_assert($value, $message) { if (!$value) { throw new Exception($message); } }
function kb_test_import($kind, $fields) {
    global $created, $suffix;
    $title_key = kb_content_contract()[$kind]['titleField'];
    $result = kb_content_import_record($kind, array_merge(array('id' => wp_generate_uuid4(), 'slug' => 'kb-smoke-' . $kind . '-' . $suffix, $title_key => 'Local smoke ' . $kind, 'status' => 'published'), $fields));
    kb_test_assert(!is_wp_error($result), is_wp_error($result) ? $result->get_error_message() : 'Import failed.');
    $created[] = $result['postId'];
    return $result;
}
function kb_test_read($kind, $filters = array()) {
    $request = new WP_REST_Request('GET', '/kb/v1/content/' . $kind);
    foreach ($filters as $key => $value) { $request->set_param($key, $value); }
    $response = rest_do_request($request);
    kb_test_assert($response->get_status() === 200, 'Public REST request failed.');
    return $response->get_data();
}
try {
    $org = kb_test_import('organizations', array('aliases' => array('Alias'), 'socialLinks' => array('website' => 'https://example.test')));
    $venue = kb_test_import('venues', array('organizationId' => $org['id'], 'lat' => 40.1, 'lng' => -120.2));
    $event = kb_test_import('events', array('organizationId' => $org['id'], 'venueId' => $venue['id'], 'startDate' => gmdate('c', time() - 86400), 'endDate' => gmdate('c', time() + 86400), 'types' => array('conference'), 'isAllDay' => true, 'pricingTiers' => array(array('label' => 'Adult', 'price' => 10)), 'adminNotes' => 'NEVER PUBLIC'));
    $row = kb_test_read('events', array('id' => $event['id'], 'future' => '1'));
    kb_test_assert($row['total'] === 1, 'Ongoing event must remain public.');
    kb_test_assert($row['items'][0]['id'] === $event['id'] && $row['items'][0]['slug'] === $event['slug'], 'Stable ID/slug changed.');
    kb_test_assert($row['items'][0]['adminNotes'] === null && $row['items'][0]['pricingTiers'][0]['price'] === 10, 'Private/structured field mismatch.');
    kb_test_assert($row['items'][0]['organizationSlug'] === $org['slug'] && $row['items'][0]['venueSlug'] === $venue['slug'], 'Public relation labels missing.');
    wp_update_post(array('ID' => $venue['postId'], 'post_status' => 'draft'));
    $without_venue = kb_test_read('events', array('id' => $event['id']));
    kb_test_assert(!isset($without_venue['items'][0]['venueSlug']), 'Private venue label leaked.');
    wp_update_post(array('ID' => $venue['postId'], 'post_status' => 'publish'));
    foreach (array('funding', 'jobs', 'toolbox', 'redpages') as $kind) {
        $fields = array('organizationId' => $org['id'], 'description' => '<p>Safe <script>alert(1)</script> description</p>');
        if ($kind === 'toolbox') { $fields['resourceType'] = 'guide'; }
        $record = kb_test_import($kind, $fields);
        $public = kb_test_read($kind, array('id' => $record['id']));
        kb_test_assert($public['total'] === 1, $kind . ' missing.');
        kb_test_assert(strpos($public['items'][0]['description'], '<script') === false, 'Script survived sanitization.');
    }
    $same = kb_content_import_record('events', kb_content_record($event['postId']));
    kb_test_assert(!is_wp_error($same) && $same['postId'] === $event['postId'], 'Import is not idempotent.');
    wp_update_post(array('ID' => $org['postId'], 'post_status' => 'draft'));
    kb_test_assert(kb_test_read('events', array('id' => $event['id']))['total'] === 0, 'Draft parent leaked child content.');
    wp_update_post(array('ID' => $org['postId'], 'post_status' => 'publish'));
    $data = get_post_meta($event['postId'], '_kb_data', true);
    $data['unlisted'] = true;
    update_post_meta($event['postId'], '_kb_data', $data); kb_content_index($event['postId']);
    kb_test_assert(kb_test_read('events', array('id' => $event['id']))['total'] === 0, 'Unlisted record leaked.');
    $data['unlisted'] = false; $data['visibility'] = 'private';
    update_post_meta($event['postId'], '_kb_data', $data); kb_content_index($event['postId']);
    kb_test_assert(kb_test_read('events', array('id' => $event['id']))['total'] === 0, 'Private record leaked.');
    kb_test_assert(is_wp_error(kb_content_validate('events', array('types' => 'wrong'))), 'Invalid structured data accepted.');
    kb_test_assert(is_wp_error(kb_content_validate('events', array('eventUrl' => 'javascript:alert(1)'))), 'Unsafe URL accepted.');
    kb_test_assert(!is_wp_error(kb_content_validate('jobs', array('applyUrl' => 'mailto:apply@example.test'))), 'Application email link rejected.');
    kb_test_assert(is_wp_error(kb_content_validate('jobs', array('applyUrl' => 'mailto:not-an-address'))), 'Invalid application email accepted.');
    kb_test_assert(is_wp_error(kb_content_validate('events', array('imageUrls' => (object) array()))), 'Malformed image list accepted.');
    kb_test_assert(!get_role('author')->has_cap('publish_kb_records'), 'Authors must not bypass moderation.');
    kb_test_assert(get_role('editor')->has_cap('publish_kb_records'), 'Editors need publication capability.');
    WP_CLI::success('Seven content types, structured fields, stable IDs/slugs, idempotency, sanitization, ongoing events, parent visibility and private/unlisted exclusion.');
} finally {
    foreach (array_reverse($created) as $id) {
        $post = get_post($id);
        if ($post && str_contains($post->post_name, $suffix)) { wp_delete_post($id, true); }
    }
    WP_CLI::line('Removed disposable content fixtures.');
}
