<?php
/* The alumni directory and "who is online". */

const ONLINE_SECONDS = 150;    // someone counts as online if the server saw them in the last 2.5 minutes (pages refresh less often now)

/* members get the approved alumni; an admin asking for ?all=1 gets everybody (for the Admin page) */
route('GET', '/alumni', function ($ctx) {
    $a = authenticate();
    need_member($a);
    $all = $a['isAdmin'] && isset($ctx['query']['all']) && $ctx['query']['all'] === '1';
        if ($all) { sync_alumni_users(); }
    $rows = q_all(user_select() . " WHERE p.role <> 'admin'" . ($all ? '' : " AND p.approval = 'approved'") . ' ORDER BY u.full_name');
    $isAdmin = (bool) $a['isAdmin'];
    $mine = (string) $a['account']['uid'];
    return array_map(function ($r) use ($isAdmin, $mine) { return to_directory_profile($r, $isAdmin || (string) $r['uid'] === $mine); }, $rows);
});

route('GET', '/online', function ($ctx) {
    $a = authenticate();
    need_member($a);
    $rows = q_all('SELECT u.user_uid AS uid
                   FROM alumni_profiles p JOIN users u ON u.user_id = p.user_id
                   WHERE p.last_seen > ?', [gmdate('Y-m-d H:i:s', time() - ONLINE_SECONDS)]);
    return array_column($rows, 'uid');
});

/* called when someone logs out or closes the page */
route('POST', '/offline', function ($ctx) {
    $a = authenticate();
    if ($a['row']) { q('UPDATE alumni_profiles SET last_seen = NULL WHERE user_id = ?', [(int) $a['row']['pk']]); }
    return ['ok' => true];
});
