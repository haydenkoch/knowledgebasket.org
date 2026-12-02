<?php
/**
 * Plugin Name: Knowledge Basket Backend
 * Description: WordPress identity, structured editorial content and APIs for Knowledge Basket.
 * Version: 0.5.0
 * Requires PHP: 8.1
 */
if (!defined('ABSPATH')) { exit; }
require_once __DIR__ . '/content.php';
require_once __DIR__ . '/editor.php';
require_once __DIR__ . '/event-choices.php';
require_once __DIR__ . '/admin.php';
require_once __DIR__ . '/scf.php';
require_once __DIR__ . '/admin-views.php';
require_once __DIR__ . '/design.php';
require_once __DIR__ . '/homepage-collection.php';
require_once __DIR__ . '/homepage.php';
register_activation_hook(__FILE__, 'kb_content_install');

function kb_auth_install() {
    global $wpdb;
    require_once ABSPATH . 'wp-admin/includes/upgrade.php';
    $charset = $wpdb->get_charset_collate();
    dbDelta("CREATE TABLE {$wpdb->prefix}kb_auth_codes (
        code_hash char(64) NOT NULL,
        challenge varchar(128) NOT NULL,
        user_id bigint unsigned NOT NULL,
        session_token varchar(128) NOT NULL,
        session_expires bigint NOT NULL,
        expires bigint NOT NULL,
        PRIMARY KEY (code_hash),
        KEY expires (expires)
    ) $charset;");
    dbDelta("CREATE TABLE {$wpdb->prefix}kb_auth_nonces (
        nonce_hash char(64) NOT NULL,
        expires bigint NOT NULL,
        PRIMARY KEY (nonce_hash),
        KEY expires (expires)
    ) $charset;");
}
register_activation_hook(__FILE__, 'kb_auth_install');

function kb_frontend_origin() {
    return defined('KB_FRONTEND_ORIGIN') ? rtrim(KB_FRONTEND_ORIGIN, '/') : '';
}

function kb_auth_error($message = 'Authentication failed.', $status = 401) {
    return new WP_Error('kb_auth_failed', $message, array('status' => $status));
}

function kb_auth_user($id) {
    $user = get_userdata($id);
    if (!$user || get_user_meta($id, '_kb_disabled', true)) { return null; }
    $role = user_can($user, 'manage_options') ? 'admin' : (user_can($user, 'edit_others_posts') ? 'moderator' : 'contributor');
    return array(
        'wordpressId' => (int) $id,
        // Set only by a reviewed migration. Never derive legacy identity from email.
        'legacyId' => get_user_meta($id, '_kb_legacy_app_user_id', true) ?: null,
        'email' => $user->user_email,
        'name' => $user->display_name,
        'role' => $role,
        'createdAt' => gmdate('c', strtotime($user->user_registered . ' UTC')),
    );
}

function kb_auth_authorize() {
    global $wpdb;
    nocache_headers();
    header('Referrer-Policy: no-referrer');
    $state = isset($_GET['state']) && is_string($_GET['state']) ? wp_unslash($_GET['state']) : '';
    $challenge = isset($_GET['challenge']) && is_string($_GET['challenge']) ? wp_unslash($_GET['challenge']) : '';
    if (!preg_match('/^[a-f0-9]{64}$/D', $state) || !preg_match('/^[A-Za-z0-9_-]{43}$/D', $challenge) || !kb_frontend_origin()) {
        wp_die('Invalid login request.', '', array('response' => 400));
    }
    $return_url = add_query_arg(array('action' => 'kb_authorize', 'state' => $state, 'challenge' => $challenge), admin_url('admin-post.php'));
    if (!is_user_logged_in()) {
        wp_safe_redirect(wp_login_url($return_url));
        exit;
    }
    $cookie = wp_parse_auth_cookie('', 'logged_in');
    $user_id = get_current_user_id();
    if (!$cookie || !kb_auth_user($user_id) || !WP_Session_Tokens::get_instance($user_id)->verify($cookie['token'])) {
        wp_die('Please sign in again.', '', array('response' => 401));
    }
    $wpdb->query($wpdb->prepare("DELETE FROM {$wpdb->prefix}kb_auth_codes WHERE expires < %d", time()));
    $code = bin2hex(random_bytes(32));
    $ok = $wpdb->insert($wpdb->prefix . 'kb_auth_codes', array(
        'code_hash' => hash('sha256', $code), 'challenge' => $challenge,
        'user_id' => $user_id, 'session_token' => $cookie['token'],
        'session_expires' => (int) $cookie['expiration'], 'expires' => time() + 60,
    ));
    if (!$ok) { wp_die('Login is temporarily unavailable.', '', array('response' => 503)); }
    // The destination is server configuration, never a caller-supplied URL.
    wp_redirect(add_query_arg(array('code' => $code, 'state' => $state), kb_frontend_origin() . '/api/wordpress/callback'), 303);
    exit;
}
add_action('admin_post_kb_authorize', 'kb_auth_authorize');
add_action('admin_post_nopriv_kb_authorize', 'kb_auth_authorize');

function kb_auth_service_permission($request) {
    global $wpdb;
    if (!defined('KB_BRIDGE_SECRET') || strlen(KB_BRIDGE_SECRET) < 32) { return kb_auth_error('Service unavailable.', 503); }
    if (strlen($request->get_body()) > 16384) { return kb_auth_error('Request too large.', 413); }
    $timestamp = $request->get_header('x-kb-timestamp');
    $nonce = $request->get_header('x-kb-nonce');
    $signature = $request->get_header('x-kb-signature');
    if (!ctype_digit($timestamp) || abs(time() - (int) $timestamp) > 60 || !preg_match('/^[a-f0-9]{64}$/D', $nonce)) {
        return kb_auth_error();
    }
    $message = $request->get_method() . "\n" . $request->get_route() . "\n" . $timestamp . "\n" . $nonce . "\n" . $request->get_body();
    if (!hash_equals(hash_hmac('sha256', $message, KB_BRIDGE_SECRET), $signature)) { return kb_auth_error(); }
    $wpdb->query($wpdb->prepare("DELETE FROM {$wpdb->prefix}kb_auth_nonces WHERE expires < %d", time()));
    $inserted = $wpdb->query($wpdb->prepare("INSERT IGNORE INTO {$wpdb->prefix}kb_auth_nonces (nonce_hash, expires) VALUES (%s, %d)", hash('sha256', $nonce), time() + 120));
    return $inserted === 1 ? true : kb_auth_error();
}

function kb_auth_exchange($request) {
    global $wpdb;
    $data = $request->get_json_params();
    $code = $data['code'] ?? '';
    $verifier = $data['verifier'] ?? '';
    if (!is_string($code) || !is_string($verifier) || !preg_match('/^[a-f0-9]{64}$/D', $code) || !preg_match('/^[A-Za-z0-9_-]{43,128}$/D', $verifier)) {
        return kb_auth_error();
    }
    $hash = hash('sha256', $code);
    $row = $wpdb->get_row($wpdb->prepare("SELECT * FROM {$wpdb->prefix}kb_auth_codes WHERE code_hash = %s AND expires >= %d", $hash, time()), ARRAY_A);
    $challenge = rtrim(strtr(base64_encode(hash('sha256', $verifier, true)), '+/', '-_'), '=');
    if (!$row || !hash_equals($row['challenge'], $challenge)) { return kb_auth_error(); }
    // Exactly one simultaneous exchange can consume this code.
    if ($wpdb->delete($wpdb->prefix . 'kb_auth_codes', array('code_hash' => $hash)) !== 1) { return kb_auth_error(); }
    $user = kb_auth_user((int) $row['user_id']);
    if (!$user || (int) $row['session_expires'] <= time() || !WP_Session_Tokens::get_instance((int) $row['user_id'])->verify($row['session_token'])) {
        return kb_auth_error();
    }
    $cookie = wp_generate_auth_cookie((int) $row['user_id'], (int) $row['session_expires'], 'logged_in', $row['session_token']);
    return new WP_REST_Response(array('cookie' => $cookie, 'expires' => (int) $row['session_expires'], 'user' => $user), 200, array('Cache-Control' => 'no-store'));
}

function kb_auth_session($request) {
    $data = $request->get_json_params();
    $cookie = $data['cookie'] ?? '';
    if (!is_string($cookie) || strlen($cookie) > 4096 || $cookie === '') { return kb_auth_error(); }
    $parsed = wp_parse_auth_cookie($cookie, 'logged_in');
    // Enforce the literal expiration, without WordPress's POST grace period.
    if (!$parsed || (int) $parsed['expiration'] <= time()) { return kb_auth_error(); }
    $id = wp_validate_auth_cookie($cookie, 'logged_in');
    $user = $id ? kb_auth_user($id) : null;
    if (!$user) { return kb_auth_error(); }
    if ($request->get_route() === '/kb/v1/auth/logout') {
        WP_Session_Tokens::get_instance($id)->destroy($parsed['token']);
        do_action('wp_logout', $id);
        return new WP_REST_Response(array('ok' => true), 200, array('Cache-Control' => 'no-store'));
    }
    return new WP_REST_Response(array('user' => $user, 'expires' => (int) $parsed['expiration']), 200, array('Cache-Control' => 'no-store'));
}

add_action('rest_api_init', function () {
    foreach (array('exchange' => 'kb_auth_exchange', 'session' => 'kb_auth_session', 'logout' => 'kb_auth_session') as $action => $callback) {
        register_rest_route('kb/v1', '/auth/' . $action, array('methods' => 'POST', 'callback' => $callback, 'permission_callback' => 'kb_auth_service_permission'));
    }
});

// A blocked account must not bypass the frontend through native WP login.
add_filter('wp_authenticate_user', function ($user) {
    return get_user_meta($user->ID, '_kb_disabled', true) ? kb_auth_error() : $user;
});

add_filter('determine_current_user', function ($id) {
    return $id && get_user_meta($id, '_kb_disabled', true) ? 0 : $id;
}, 99);

function kb_auth_disabled_changed($meta_id, $user_id, $key, $value) {
    if ($key === '_kb_disabled' && $value) {
        WP_Session_Tokens::get_instance($user_id)->destroy_all();
    }
}
add_action('added_user_meta', 'kb_auth_disabled_changed', 10, 4);
add_action('updated_user_meta', 'kb_auth_disabled_changed', 10, 4);

function kb_auth_profile_controls($user) {
    if (!current_user_can('manage_options') || $user->ID === get_current_user_id()) { return; }
    echo '<h2>Knowledge Basket access</h2><table class="form-table"><tr><th>Account access</th><td>';
    echo '<label><input type="checkbox" name="kb_disabled" value="1" ' . checked((bool) get_user_meta($user->ID, '_kb_disabled', true), true, false) . '> Disable account and revoke all sessions</label>';
    echo '</td></tr></table>';
}
add_action('edit_user_profile', 'kb_auth_profile_controls');
add_action('edit_user_profile_update', function ($user_id) {
    if (!current_user_can('manage_options') || !current_user_can('edit_user', $user_id) || $user_id === get_current_user_id()) { return; }
    // WordPress's profile handler checks the update-user nonce before this action.
    update_user_meta($user_id, '_kb_disabled', isset($_POST['kb_disabled']) ? 1 : 0);
});

// Local mail stays in Mailpit. Production SMTP is an explicit deployment task.
add_action('phpmailer_init', function ($mailer) {
    if (wp_get_environment_type() !== 'local') { return; }
    $mailer->isSMTP();
    $mailer->Host = 'mail';
    $mailer->Port = 1025;
    $mailer->SMTPAuth = false;
    $mailer->SMTPAutoTLS = false;
});
