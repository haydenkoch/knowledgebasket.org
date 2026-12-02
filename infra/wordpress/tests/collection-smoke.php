<?php
if (!defined('ABSPATH') || wp_get_environment_type() !== 'local') { throw new Exception('Local only.'); }
function kb_collection_assert($ok, $message) { if (!$ok) { throw new Exception($message); } }
$ids = array();
function kb_collection_fixture($kind, $overrides = array(), $status = 'publish') {
    global $ids, $wpdb;
    $id = wp_insert_post(array('post_type' => kb_content_contract()[$kind]['postType'], 'post_title' => 'Collection test ' . wp_generate_uuid4(), 'post_status' => 'draft'));
    $ids[] = $id;
    $uuid = wp_generate_uuid4();
    update_post_meta($id, '_kb_id', $uuid);
    update_post_meta($id, '_kb_data', array_merge(array('visibility' => 'public', 'featured' => true), $overrides));
    // Fixtures isolate the public query gates, without invoking publication required-field validation.
    $wpdb->update($wpdb->posts, array('post_status' => $status), array('ID' => $id)); clean_post_cache($id);
    $wpdb->replace($wpdb->prefix . 'kb_records', array('id'=>$uuid,'kind'=>$kind,'post_id'=>$id,'slug'=>'fixture-'.$uuid,'visibility'=>$overrides['visibility'] ?? 'public','unlisted'=>!empty($overrides['unlisted']) ? 1 : 0,'organization_id'=>$overrides['organizationId'] ?? null));
    kb_collection_index($id);
    return array('kind'=>$kind,'recordId'=>$uuid,'postId'=>$id);
}
try {
    $a=kb_collection_fixture('events',array('startDate'=>'2099-01-01T12:00:00Z','endDate'=>'2099-01-02T12:00:00Z'));
    $b=kb_collection_fixture('jobs',array('applicationDeadline'=>'2099-02-01T12:00:00Z'));
    $expired=kb_collection_fixture('funding',array('deadline'=>'2000-01-01T00:00:00Z'));
    $private=kb_collection_fixture('funding',array('visibility'=>'private'));
    $draft=kb_collection_fixture('jobs',array(),'draft');
    $hidden=kb_collection_fixture('jobs',array('unlisted'=>true));
    $org=kb_collection_fixture('organizations',array('visibility'=>'private'));
    $child=kb_collection_fixture('jobs',array('organizationId'=>$org['recordId']));
    $refs=array($b,$a,$expired,$private,$draft,$hidden,$child);
    $result=kb_collection_resolve(array('mode'=>'manual','limit'=>12),$refs);
    kb_collection_assert(!is_wp_error($result), 'Query error.');
    kb_collection_assert(array_column($result['items'],'id')===array($b['recordId'],$a['recordId']), 'Order or publication/privacy/expiry gate failed.');
    $all=kb_collection_resolve(array('mode'=>'manual','limit'=>12,'futureOnly'=>false),$refs);
    kb_collection_assert(count($all['items'])===3, 'Expiry override bypassed privacy.');
    $hybrid=kb_collection_resolve(array('mode'=>'hybrid','limit'=>3),array($b,$a));
    kb_collection_assert(count(array_unique(array_column($hybrid['items'],'id')))===count($hybrid['items']), 'Hybrid duplicated pins.');
    kb_collection_assert(array_slice(array_column($hybrid['items'],'id'),0,2)===array($b['recordId'],$a['recordId']), 'Hybrid moved pins.');
    kb_collection_assert(is_wp_error(kb_collection_resolve(array(),array($a,$a))), 'Duplicate references accepted.');
    kb_collection_assert(is_wp_error(kb_collection_attributes(array('limit'=>999))), 'Unbounded query accepted.');
    $hero='<!-- wp:kb/homepage-hero /-->';
    $block='<!-- wp:kb/homepage-collection {"mode":"manual"} --><!-- wp:kb/homepage-item '.wp_json_encode(array('kind'=>$b['kind'],'recordId'=>$b['recordId'])).' /--><!-- /wp:kb/homepage-collection -->';
    $decoded=kb_homepage_blocks($hero.$block);
    kb_collection_assert(!is_wp_error($decoded) && $decoded[1]['references'][0]['recordId']===$b['recordId'], 'Nested reference round trip failed.');
    kb_collection_assert(is_wp_error(kb_homepage_blocks($hero.'<!-- wp:kb/homepage-collection --><!-- wp:paragraph --><p>No</p><!-- /wp:paragraph --><!-- /wp:kb/homepage-collection -->')), 'Arbitrary nested content accepted.');
    echo "PASS: collection order, pin dedupe, expiry, draft/private/unlisted/parent visibility, bounds and nested serialization.\n";
} finally {
    foreach ($ids as $id) { wp_delete_post($id,true); }
}
