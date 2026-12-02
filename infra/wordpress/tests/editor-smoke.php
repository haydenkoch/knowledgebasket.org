<?php
if (!defined('ABSPATH') || wp_get_environment_type() !== 'local') { throw new Exception('Local WordPress only.'); }
if (!defined('REST_REQUEST')) { define('REST_REQUEST', true); }
global $kb_fixture_posts, $kb_fixture_users, $kb_suffix;
$kb_fixture_posts = array(); $kb_fixture_users = array();
$kb_suffix = substr(wp_generate_uuid4(), 0, 8);
function kb_editor_assert($value, $message) { if (!$value) { throw new Exception($message); } }
function kb_editor_request($method, $route, $params = array()) {
    $request = new WP_REST_Request($method, $route);
    if ($method === 'GET') { $request->set_query_params($params); } else { $request->set_body_params($params); }
    $response = rest_do_request($request);
    return $response;
}
function kb_editor_create($type, $params) {
    global $kb_fixture_posts, $kb_suffix;
    $response = kb_editor_request('POST', '/wp/v2/' . $type, array_merge(array('title' => 'Editor smoke ' . $kb_suffix, 'slug' => 'editor-smoke-' . $kb_suffix . '-' . count($kb_fixture_posts)), $params));
    $data = $response->get_data();
    if (!empty($data['id'])) { $kb_fixture_posts[] = $data['id']; }
    kb_editor_assert($response->get_status() === 201, 'Create failed: ' . wp_json_encode($data));
    return $data;
}
try {
    $admin = get_user_by('login', 'kbadmin');
    kb_editor_assert($admin && user_can($admin, 'manage_options'), 'Local admin missing.');
    wp_set_current_user($admin->ID);
    foreach (array('one', 'two') as $name) {
        $id = wp_insert_user(array('user_login' => 'kb-editor-' . $name . '-' . $kb_suffix, 'user_pass' => wp_generate_password(40), 'user_email' => $name . '-' . $kb_suffix . '@example.test', 'role' => 'subscriber'));
        kb_editor_assert(!is_wp_error($id), 'Fixture user failed.'); $kb_fixture_users[] = $id;
    }
    $org = kb_editor_create('kb_organizations', array('status' => 'publish', 'meta' => array('_kb_data' => array('aliases' => array(), 'socialLinks' => (object) array()))));
    $org_id = get_post_meta($org['id'], '_kb_id', true);
    // Existing imported metadata must round-trip through Gutenberg's native REST schema.
    foreach (kb_content_contract() as $kind => $config) {
        $source = get_posts(array('post_type' => $config['postType'], 'post_status' => array('publish', 'draft'), 'numberposts' => 1, 'orderby' => 'ID', 'order' => 'ASC'));
        if (!$source) { continue; }
        $meta = get_post_meta($source[0]->ID, '_kb_data', true);
        if ($kind === 'redpages') { $meta['organizationId'] = $org_id; }
        $copy = kb_editor_create($config['postType'], array('status' => 'draft', 'content' => $source[0]->post_content, 'meta' => array('_kb_data' => $meta)));
        $saved = kb_editor_request('POST', '/wp/v2/' . $config['postType'] . '/' . $copy['id'], array('meta' => $copy['meta']));
        kb_editor_assert($saved->get_status() === 200, 'Imported ' . $kind . ' metadata cannot be saved: ' . wp_json_encode($saved->get_data()));
    }
    $event = kb_editor_create('kb_events', array('status' => 'publish', 'content' => '<!-- wp:paragraph --><p>Gutenberg description.</p><!-- /wp:paragraph -->', 'meta' => array('_kb_data' => array('organizationId' => $org_id, 'startDate' => '2027-06-01T12:00:00Z', 'adminNotes' => 'PRIVATE FIXTURE', 'pricingTiers' => array(array('label' => 'Free', 'price' => 0))))));
    $event_id = get_post_meta($event['id'], '_kb_id', true);
    kb_editor_assert(kb_content_record($event['id'])['organizationId'] === $org_id, 'REST metadata was not indexed.');
    $previous = 0;
    foreach (wp_get_post_revisions($event['id']) as $revision) {
        $revision_meta = get_post_meta($revision->ID, '_kb_data', true);
        if (($revision_meta['startDate'] ?? '') === '2027-06-01T12:00:00+00:00') { $previous = $revision->ID; break; }
    }
    kb_editor_assert($previous > 0, 'Structured metadata missing from revision.');
    kb_editor_assert(kb_editor_request('POST', '/wp/v2/kb_events/' . $event['id'], array('meta' => array('_kb_data' => array('startDate' => '2028-01-01T12:00:00Z'))))->get_status() === 200, 'Revision setup save failed.');
    wp_restore_post_revision($previous);
    kb_editor_assert(kb_content_record($event['id'])['startDate'] === '2027-06-01T12:00:00+00:00', 'Structured metadata did not restore with revision.');
    wp_set_current_user(0);
    kb_editor_assert(kb_editor_request('GET', '/wp/v2/kb_events')->get_status() === 401, 'Anonymous native collection leak.');
    kb_editor_assert(kb_editor_request('GET', '/wp/v2/kb_events/' . $event['id'])->get_status() === 401, 'Anonymous native item leak.');
    $public = kb_editor_request('GET', '/kb/v1/content/events', array('id' => $event_id))->get_data();
    kb_editor_assert($public['total'] === 1 && $public['items'][0]['adminNotes'] === null && str_contains($public['items'][0]['description'], 'Gutenberg description.') && !str_contains($public['items'][0]['description'], '<!-- wp:'), 'Public block rendering/privacy failed: ' . wp_json_encode($public));
    wp_set_current_user($kb_fixture_users[0]);
    kb_editor_assert(!current_user_can('publish_kb_records') && !current_user_can('edit_others_kb_records'), 'Member has editorial privileges.');
    kb_editor_assert(kb_editor_request('GET', '/wp/v2/kb_events/' . $event['id'])->get_status() === 403, 'Another author record leaked.');
    $own = kb_editor_create('kb_events', array('status' => 'draft', 'meta' => array('_kb_data' => array('startDate' => '2027-07-01T12:00:00Z'))));
    $own_url = '/wp/v2/kb_events/' . $own['id'];
    kb_editor_assert(kb_editor_request('POST', $own_url, array('status' => 'publish'))->get_status() === 403, 'Member published.');
    kb_editor_assert(kb_editor_request('POST', $own_url, array('meta' => array('_kb_data' => array('featured' => true))))->get_status() === 403, 'Member changed staff-only metadata.');
    kb_editor_assert(kb_editor_request('POST', $own_url, array('content' => '<!-- wp:query {"query":{"postType":"kb_events"}} /-->'))->get_status() === 400, 'Dynamic block accepted.');
    kb_editor_assert(kb_editor_request('POST', $own_url, array('meta' => array('_kb_data' => array('venueId' => wp_generate_uuid4()))))->get_status() === 400, 'Missing relation accepted.');
    $pending = kb_editor_request('POST', $own_url, array('status' => 'pending', 'meta' => array('_kb_data' => array('organizationId' => $org_id))));
    kb_editor_assert($pending->get_status() === 200 && get_post_status($own['id']) === 'pending', 'Submit for review failed: ' . wp_json_encode($pending->get_data()));
    kb_editor_assert(kb_content_record($own['id'])['startDate'] !== null, 'Partial save lost metadata.');
    wp_set_current_user($kb_fixture_users[1]);
    kb_editor_assert(kb_editor_request('GET', $own_url)->get_status() === 403 && kb_editor_request('POST', $own_url, array('title' => 'Hijack'))->get_status() === 403, 'Owner isolation failed.');
    wp_set_current_user($admin->ID);
    $approved = kb_editor_request('POST', $own_url, array('status' => 'publish', 'meta' => array('_kb_data' => array('adminNotes' => 'REVIEW PRIVATE'))));
    kb_editor_assert($approved->get_status() === 200 && get_post_status($own['id']) === 'publish', 'Editorial approval failed.');
    kb_editor_assert(count(wp_get_post_revisions($own['id'])) > 0, 'Revisions missing.');
    global $wpdb;
    $wpdb->update($wpdb->prefix . 'kb_records', array('unlisted' => 1), array('post_id' => $org['id']));
    wp_set_current_user($kb_fixture_users[0]);
    kb_editor_assert(!current_user_can('edit_post', $own['id']), 'Member can change published listing without review.');
    $draft = kb_editor_create('kb_events', array('status' => 'draft'));
    kb_editor_assert(kb_editor_request('POST', '/wp/v2/kb_events/' . $draft['id'], array('meta' => array('_kb_data' => array('organizationId' => $org_id))))->get_status() === 400, 'Unlisted relation accepted.');
    wp_set_current_user($admin->ID);
    $private = kb_editor_request('POST', '/wp/v2/kb_events/' . $draft['id'], array('meta' => array('_kb_data' => array('adminNotes' => 'HIDDEN FROM OWNER'))));
    kb_editor_assert($private->get_status() === 200, 'Staff annotation failed.');
    wp_set_current_user($kb_fixture_users[0]);
    $read = kb_editor_request('GET', '/wp/v2/kb_events/' . $draft['id'], array('context' => 'edit'))->get_data();
    kb_editor_assert(!array_key_exists('adminNotes', (array) $read['meta']['_kb_data']), 'Private notes leaked to owner.');
    WP_CLI::success('Gutenberg REST save, blocks, indexing, partial updates, revisions, submission/review, anonymous/owner/staff boundaries, hidden relations and private notes.');
} finally {
    wp_set_current_user(get_user_by('login', 'kbadmin')->ID);
    foreach (array_reverse($kb_fixture_posts) as $id) { if (str_contains(get_post($id)->post_name, $kb_suffix)) { wp_delete_post($id, true); } }
    require_once ABSPATH . 'wp-admin/includes/user.php';
    foreach ($kb_fixture_users as $id) { if (str_contains(get_userdata($id)->user_login, $kb_suffix)) { wp_delete_user($id); } }
    WP_CLI::line('Removed disposable editor fixtures.');
}
