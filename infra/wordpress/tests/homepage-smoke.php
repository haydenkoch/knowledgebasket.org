<?php
if (!defined('ABSPATH') || wp_get_environment_type() !== 'local') { throw new Exception('Local WordPress only.'); }
if (!defined('REST_REQUEST')) { define('REST_REQUEST', true); }
$previous_homepage = get_option('kb_homepage_id', null);
$posts = array(); $users = array(); $tokens = array();
function kb_home_test($ok, $message) { if (!$ok) { throw new Exception($message); } }
function kb_home_request($method, $route, $params = array()) {
    $request = new WP_REST_Request($method, $route);
    if ($method === 'GET') { $request->set_query_params($params); }
    else { $request->set_body_params($params); }
    return rest_do_request($request);
}
function kb_home_preview($cookie, $signed = true) {
    $request = new WP_REST_Request('POST', '/kb/v1/homepage/preview');
    $request->set_header('content-type', 'application/json');
    $body = wp_json_encode(array('cookie' => $cookie)); $request->set_body($body);
    if ($signed) {
        $timestamp = (string) time(); $nonce = bin2hex(random_bytes(32));
        $request->set_header('x-kb-timestamp', $timestamp); $request->set_header('x-kb-nonce', $nonce);
        $request->set_header('x-kb-signature', hash_hmac('sha256', "POST\n/kb/v1/homepage/preview\n$timestamp\n$nonce\n$body", KB_BRIDGE_SECRET));
    }
    return rest_do_request($request);
}
try {
    $admin = get_user_by('login', 'kbadmin');
    kb_home_test($admin && user_can($admin, 'edit_others_pages'), 'Local editor missing.');
    wp_set_current_user($admin->ID);
    $post_id = wp_insert_post(array('post_type' => 'kb_homepage', 'post_title' => 'Homepage smoke fixture', 'post_status' => 'draft', 'post_content' => wp_slash(kb_homepage_starter())), true);
    kb_home_test(!is_wp_error($post_id), 'Fixture insert failed.'); $posts[] = $post_id;
    update_option('kb_homepage_id', $post_id, false);
    $draft = kb_home_request('GET', '/kb/v1/homepage')->get_data();
    kb_home_test($draft['page'] === null, 'Public endpoint exposed a draft.');
    $member = wp_insert_user(array('user_login' => 'kb-home-' . substr(wp_generate_uuid4(), 0, 8), 'user_pass' => wp_generate_password(40), 'role' => 'subscriber'));
    kb_home_test(!is_wp_error($member), 'Member fixture failed.'); $users[] = $member;
    foreach (array($admin->ID, $member) as $user_id) {
        $token = WP_Session_Tokens::get_instance($user_id)->create(time() + 300); $tokens[$user_id] = $token;
    }
    $admin_cookie = wp_generate_auth_cookie($admin->ID, time() + 300, 'logged_in', $tokens[$admin->ID]);
    $member_cookie = wp_generate_auth_cookie($member, time() + 300, 'logged_in', $tokens[$member]);
    wp_set_current_user(0);
    kb_home_test(kb_home_request('GET', '/wp/v2/kb_homepage/' . $post_id)->get_status() === 401, 'Native REST draft leak.');
    kb_home_test(kb_home_preview($admin_cookie, false)->get_status() === 401, 'Unsigned preview accepted.');
    kb_home_test(kb_home_preview($member_cookie)->get_status() === 403, 'Member could preview homepage.');
    $preview = kb_home_preview($admin_cookie);
    kb_home_test($preview->get_status() === 200 && count($preview->get_data()['page']['blocks']) === 5, 'Editor preview failed: ' . wp_json_encode($preview->get_data()));
    kb_home_test($preview->get_headers()['Cache-Control'] === 'private, no-store', 'Preview can be cached.');
    wp_set_current_user($member);
    kb_home_test(kb_home_request('POST', '/wp/v2/kb_homepage/' . $post_id, array('status' => 'publish'))->get_status() === 403, 'Member published homepage.');
    wp_set_current_user($admin->ID);
    foreach (array('<!-- wp:query /-->', '<!-- wp:paragraph {"metadata":{"bindings":{"content":{"source":"core/post-meta"}}}} --><p>Bound</p><!-- /wp:paragraph -->') as $bad) {
        $response = kb_home_request('POST', '/wp/v2/kb_homepage/' . $post_id, array('content' => kb_homepage_starter() . $bad));
        kb_home_test($response->get_status() === 400, 'Unsupported block was accepted.');
    }
    $published = kb_home_request('POST', '/wp/v2/kb_homepage/' . $post_id, array('status' => 'publish', 'content' => kb_homepage_starter()));
    kb_home_test($published->get_status() === 200, 'Publish failed: ' . wp_json_encode($published->get_data()));
    kb_home_test(kb_home_request('GET', '/kb/v1/homepage')->get_data()['page']['blocks'][0]['type'] === 'hero', 'Published homepage missing.');
    $original = get_post($post_id)->post_content;
    $blocks = parse_blocks($original); $blocks[0]['attrs']['title'] = 'PRIVATE AUTOSAVE TITLE';
    $autosave = kb_home_request('POST', '/wp/v2/kb_homepage/' . $post_id . '/autosaves', array('content' => serialize_blocks($blocks), 'title' => 'Preview fixture'));
    kb_home_test(in_array($autosave->get_status(), array(200, 201), true), 'Autosave failed: ' . wp_json_encode($autosave->get_data()));
    kb_home_test(kb_home_preview($admin_cookie)->get_data()['page']['blocks'][0]['attributes']['title'] === 'PRIVATE AUTOSAVE TITLE', 'Preview missed author autosave.');
    kb_home_test(kb_home_request('GET', '/kb/v1/homepage')->get_data()['page']['blocks'][0]['attributes']['title'] !== 'PRIVATE AUTOSAVE TITLE', 'Autosave leaked publicly.');
    $revisions = wp_get_post_revisions($post_id, array('check_enabled' => false));
    $revision_id = 0;
    foreach ($revisions as $revision) { if ($revision->post_content === $original && !wp_is_post_autosave($revision)) { $revision_id = $revision->ID; break; } }
    kb_home_test($revision_id > 0, 'Published layout revision missing.');
    kb_home_request('POST', '/wp/v2/kb_homepage/' . $post_id, array('content' => serialize_blocks($blocks)));
    wp_restore_post_revision($revision_id);
    kb_home_test(get_post($post_id)->post_content === $original, 'Layout revision did not restore.');
    wp_update_post(array('ID' => $post_id, 'post_status' => 'draft'));
    kb_home_test(kb_home_request('GET', '/kb/v1/homepage')->get_data()['page'] === null, 'Unpublished layout remained public.');
    WP_Session_Tokens::get_instance($admin->ID)->destroy($tokens[$admin->ID]);
    kb_home_test(kb_home_preview($admin_cookie)->get_status() === 401, 'Revoked session preview accepted.');
    echo "Homepage smoke passed: native REST ownership, signed preview, autosave isolation, publish/unpublish, validation and revision restore.\n";
} finally {
    foreach ($tokens as $id => $token) { WP_Session_Tokens::get_instance($id)->destroy($token); }
    foreach ($posts as $id) { wp_delete_post($id, true); }
    require_once ABSPATH . 'wp-admin/includes/user.php';
    foreach ($users as $id) { wp_delete_user($id); }
    if ($previous_homepage === null) { delete_option('kb_homepage_id'); } else { update_option('kb_homepage_id', $previous_homepage, false); }
    wp_set_current_user(0);
}
