<?php
// Read-only schema checks. No posts, options, sessions or revisions are changed.
if (!defined('ABSPATH') || wp_get_environment_type() !== 'local') { throw new Exception('Local WordPress only.'); }
function kb_controls_assert($ok, $message) { if (!$ok) { throw new Exception($message); } }
function kb_controls_content($attrs, $search = false) {
    $content = serialize_block(array('blockName' => 'kb/homepage-hero', 'attrs' => $attrs, 'innerBlocks' => array(), 'innerHTML' => '', 'innerContent' => array()));
    if ($search) { $content .= '<!-- wp:kb/homepage-search /-->'; }
    return $content;
}
$legacy = kb_homepage_blocks(kb_controls_content(array()));
kb_controls_assert(!is_wp_error($legacy), 'Legacy hero no longer validates.');
kb_controls_assert($legacy[0]['attributes']['searchMode'] === 'attached', 'Legacy search must remain attached.');
kb_controls_assert(count($legacy[0]['attributes']['statKinds']) === 5, 'Legacy statistics were lost.');
$starter = kb_homepage_blocks(kb_homepage_starter());
kb_controls_assert(!is_wp_error($starter) && $starter[1]['type'] === 'search' && $starter[0]['attributes']['searchMode'] === 'separate', 'New layouts must start with an independent search.');
$attrs = array('searchMode' => 'separate', 'imagePositionX' => 0.2, 'imagePositionY' => 0.8, 'patternX' => 10, 'patternY' => -80, 'statKinds' => array('jobs', 'events'));
$valid = kb_homepage_blocks(kb_controls_content($attrs, true));
kb_controls_assert(!is_wp_error($valid) && $valid[0]['attributes']['statKinds'] === array('jobs', 'events'), 'Valid controls did not retain statistic order.');
foreach (array(
    array('imagePositionX', -0.1), array('imagePositionY', 1.1), array('patternX', 101),
    array('patternY', -201), array('patternScale', 500), array('patternOpacity', 'invalid'),
    array('statKinds', array('events', 'events')), array('statKinds', array('private')), array('statKinds', 'events')
) as $case) {
    $bad = $attrs; $bad[$case[0]] = $case[1];
    kb_controls_assert(is_wp_error(kb_homepage_blocks(kb_controls_content($bad, true))), 'Invalid control accepted: ' . $case[0]);
}
$attrs['statKinds'] = array();
kb_controls_assert(!is_wp_error(kb_homepage_blocks(kb_controls_content($attrs))), 'Removing all statistics failed.');
kb_controls_assert(is_wp_error(kb_homepage_blocks(kb_controls_content($attrs, true) . '<!-- wp:kb/homepage-search /-->')), 'Duplicate search blocks accepted.');
echo "PASS: legacy defaults, separate search, focal points, pattern bounds, statistic selection/order, empty stats and duplicate rejection. No content changed.\n";
