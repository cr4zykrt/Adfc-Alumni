<?php
/* Discussion boards: posts, likes, comments and replies, edit history, delete, and the notifications they cause. */

/* tell a member that someone liked / commented on / replied to their post (never to yourself) */
function notify(?int $toPk, int $fromPk, string $type, int $postId, ?int $commentId): void
{
    if (!$toPk || $toPk === $fromPk) { return; }
    try {
        q('INSERT INTO alumni_notifications (user_id, actor_id, type, post_id, comment_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          [$toPk, $fromPk, $type, $postId, $commentId, gmdate('Y-m-d H:i:s')]);
    } catch (Throwable $e) { app_log('notify: ' . $e->getMessage()); }
}

function clean_str($v): string { return isset($v) && is_scalar($v) ? trim((string) $v) : ''; }

route('GET', '/boards', function ($ctx) {
    $a = authenticate();
    need_member($a);
    $me = $a['row'] ? (int) $a['row']['pk'] : 0;
    $posts = q_all('SELECT b.id, b.topic, b.title, b.body, b.edited, b.created_at, u.full_name AS name, u.user_uid AS uid
                    FROM alumni_board_posts b JOIN users u ON u.user_id = b.user_id
                    ORDER BY b.id DESC LIMIT 100');
    if (!$posts) { return []; }

    $ids = array_map('intval', array_column($posts, 'id'));
    $in = implode(',', array_fill(0, count($ids), '?'));
    $likeBy = []; $cmtBy = []; $pEditBy = []; $cEditBy = [];

    foreach (q_all('SELECT post_id, COUNT(*) AS n, MAX(user_id = ?) AS mine FROM alumni_board_likes WHERE post_id IN (' . $in . ') GROUP BY post_id', array_merge([$me], $ids)) as $r) {
        $likeBy[(int) $r['post_id']] = $r;
    }
    $cmts = q_all('SELECT c.id, c.post_id, c.parent_id, c.body, c.edited, c.created_at, u.full_name AS name, u.user_uid AS uid
                   FROM alumni_board_comments c JOIN users u ON u.user_id = c.user_id
                   WHERE c.post_id IN (' . $in . ') ORDER BY c.id ASC', $ids);
    foreach ($cmts as $r) { $cmtBy[(int) $r['post_id']][] = $r; }
    foreach (q_all('SELECT post_id, title, body, edited_at FROM alumni_board_post_edits WHERE post_id IN (' . $in . ') ORDER BY id ASC', $ids) as $r) {
        $pEditBy[(int) $r['post_id']][] = $r;
    }
    $cids = array_map('intval', array_column($cmts, 'id'));
    if ($cids) {
        $cin = implode(',', array_fill(0, count($cids), '?'));
        foreach (q_all('SELECT comment_id, body, edited_at FROM alumni_board_comment_edits WHERE comment_id IN (' . $cin . ') ORDER BY id ASC', $cids) as $r) {
            $cEditBy[(int) $r['comment_id']][] = $r;
        }
    }

    $out = [];
    foreach ($posts as $r) {
        $pid = (int) $r['id'];
        $hist = [];
        foreach (isset($pEditBy[$pid]) ? $pEditBy[$pid] : [] as $e) { $hist[] = ['title' => $e['title'], 'body' => $e['body'], 'ts' => ms($e['edited_at'])]; }
        $comments = [];
        foreach (isset($cmtBy[$pid]) ? $cmtBy[$pid] : [] as $c) {
            $ch = [];
            foreach (isset($cEditBy[(int) $c['id']]) ? $cEditBy[(int) $c['id']] : [] as $e) { $ch[] = ['body' => $e['body'], 'ts' => ms($e['edited_at'])]; }
            $comments[] = [
                'id' => (string) $c['id'], 'parent' => $c['parent_id'] ? (string) $c['parent_id'] : null, 'uid' => $c['uid'],
                'name' => $c['name'], 'text' => $c['body'], 'ts' => ms($c['created_at']),
                'edited' => (bool) $c['edited'] || count($ch) > 0, 'history' => $ch,
            ];
        }
        $l = isset($likeBy[$pid]) ? $likeBy[$pid] : null;
        $out[] = [
            'id' => (string) $pid, 'uid' => $r['uid'], 'name' => $r['name'], 'topic' => $r['topic'], 'title' => $r['title'],
            'body' => $r['body'], 'ts' => ms($r['created_at']), 'edited' => (bool) $r['edited'] || count($hist) > 0, 'history' => $hist,
            'likes' => $l ? (int) $l['n'] : 0, 'liked' => $l ? (bool) (int) $l['mine'] : false, 'comments' => $comments,
        ];
    }
    return $out;
});

route('POST', '/boards', function ($ctx) {
    $a = authenticate();
    need_member($a);
    need_profile($a);
    need_not_muted($a);
    $b = $ctx['body'];
    $topic = clean_str(isset($b['topic']) ? $b['topic'] : '');
    $title = clean_str(isset($b['title']) ? $b['title'] : '');
    $body  = clean_str(isset($b['body']) ? $b['body'] : '');
    if (!is_str($topic, 1, 40) || !is_str($title, 1, 120) || !is_str($body, 1, 2000)) {
        throw new HttpError(400, 'Please fill in the topic, title and message.');
    }
    $pk = (int) $a['row']['pk'];
    // the same post sent again within 5 minutes (for example replayed by the offline queue) is ignored
if (q_val('SELECT 1 FROM alumni_board_posts WHERE user_id = ? AND topic = ? AND title = ? AND body = ? AND created_at > ?',
          [$pk, $topic, $title, $body, gmdate('Y-m-d H:i:s', time() - 300)])) { return ['ok' => true]; }
    flood_guard('post:' . $pk, 10, 3600, 'You are posting too fast. Please try again later.');
    q('INSERT INTO alumni_board_posts (user_id, topic, title, body, created_at) VALUES (?, ?, ?, ?, ?)', [$pk, $topic, $title, $body, gmdate('Y-m-d H:i:s')]);
    return ['ok' => true];
});

/* edit your OWN post (the old version is kept in the history) */
route('PATCH', '/boards/:id', function ($ctx) {
    $a = authenticate();
    need_member($a);
    need_profile($a);
        need_not_muted($a);
    $p = q_one('SELECT id, user_id, title, body FROM alumni_board_posts WHERE id = ?', [num_id($ctx['params']['id'])]);
    if (!$p) { throw new HttpError(404, 'Post not found.'); }
    if ((int) $p['user_id'] !== (int) $a['row']['pk']) { throw new HttpError(403, 'You can only edit your own posts.'); }
    $b = $ctx['body'];
    $title = clean_str(isset($b['title']) ? $b['title'] : '');
    $body  = clean_str(isset($b['body']) ? $b['body'] : '');
    if (!is_str($title, 1, 120) || !is_str($body, 1, 2000)) { throw new HttpError(400, 'Please fill in the title and message.'); }
    if ($title === $p['title'] && $body === $p['body']) { return ['ok' => true]; }
    q('INSERT INTO alumni_board_post_edits (post_id, title, body, edited_at) VALUES (?, ?, ?, ?)', [(int) $p['id'], $p['title'], $p['body'], gmdate('Y-m-d H:i:s')]);
    q('UPDATE alumni_board_posts SET title = ?, body = ?, edited = 1 WHERE id = ?', [$title, $body, (int) $p['id']]);
    return ['ok' => true];
});

/* delete a post: its author, or an admin (the comments, likes and notifications of that post go with it) */
route('DELETE', '/boards/:id', function ($ctx) {
    $a = authenticate();
    need_member($a);
    $p = q_one('SELECT id, user_id, title FROM alumni_board_posts WHERE id = ?', [num_id($ctx['params']['id'])]);
    if (!$p) { throw new HttpError(404, 'Post not found.'); }
    $own = $a['row'] && (int) $p['user_id'] === (int) $a['row']['pk'];
    if (!$own && !$a['isAdmin']) { throw new HttpError(403, 'You can only delete your own posts.'); }
    q('DELETE FROM alumni_board_posts WHERE id = ?', [(int) $p['id']]);
    if (!$own) { log_admin($a, 'delete_post', (int) $p['user_id'], (string) $p['title']); }
    return ['ok' => true];
});

/* delete a comment: its author, or an admin */
route('DELETE', '/boards/comments/:id', function ($ctx) {
    $a = authenticate();
    need_member($a);
    $c = q_one('SELECT id, user_id, body FROM alumni_board_comments WHERE id = ?', [num_id($ctx['params']['id'])]);
    if (!$c) { throw new HttpError(404, 'Comment not found.'); }
    $own = $a['row'] && (int) $c['user_id'] === (int) $a['row']['pk'];
    if (!$own && !$a['isAdmin']) { throw new HttpError(403, 'You can only delete your own comments.'); }
    q('DELETE FROM alumni_board_comments WHERE id = ?', [(int) $c['id']]);
    if (!$own) { log_admin($a, 'delete_comment', (int) $c['user_id'], (string) $c['body']); }
    return ['ok' => true];
});

/* heart / un-heart */
route('POST', '/boards/:id/like', function ($ctx) {
    $a = authenticate();
    need_member($a);
    need_profile($a);
    $me = (int) $a['row']['pk'];
    flood_guard('like:' . $me, 120, 600, 'Too many likes. Please slow down.');
    $p = q_one('SELECT id, user_id FROM alumni_board_posts WHERE id = ?', [num_id($ctx['params']['id'])]);
    if (!$p) { throw new HttpError(404, 'Post not found.'); }
    $had = q_val('SELECT 1 FROM alumni_board_likes WHERE post_id = ? AND user_id = ?', [(int) $p['id'], $me]);
    if ($had) {
        q('DELETE FROM alumni_board_likes WHERE post_id = ? AND user_id = ?', [(int) $p['id'], $me]);
        q("DELETE FROM alumni_notifications WHERE type = 'like' AND post_id = ? AND actor_id = ?", [(int) $p['id'], $me]);   // un-liking removes the notification
    } else {
        q('INSERT IGNORE INTO alumni_board_likes (post_id, user_id) VALUES (?, ?)', [(int) $p['id'], $me]);
        notify((int) $p['user_id'], $me, 'like', (int) $p['id'], null);
    }
    return ['ok' => true, 'liked' => !$had];
});

/* comment on a post, or reply to a comment when parentId is sent */
route('POST', '/boards/:id/comments', function ($ctx) {
    $a = authenticate();
    need_member($a);
    need_profile($a);
    need_not_muted($a, 'comment');
    $me = (int) $a['row']['pk'];
    $p = q_one('SELECT id, user_id FROM alumni_board_posts WHERE id = ?', [num_id($ctx['params']['id'])]);
    if (!$p) { throw new HttpError(404, 'Post not found.'); }
    $b = $ctx['body'];
    $text = isset($b['text']) && is_string($b['text']) ? trim($b['text']) : '';
    if (!is_str($text, 1, 500)) { throw new HttpError(400, 'Comment must be 1-500 characters.'); }
    flood_guard('comment:' . $me, 30, 600, 'You are commenting too fast. Please wait a moment.');

    $parent = null; $parentOwner = null;
    if (!empty($b['parentId']) && ctype_digit((string) $b['parentId'])) {
        $t = q_one('SELECT id, post_id, parent_id, user_id FROM alumni_board_comments WHERE id = ?', [(int) $b['parentId']]);
        if (!$t || (int) $t['post_id'] !== (int) $p['id']) { throw new HttpError(404, 'Comment not found.'); }
        $parent = $t['parent_id'] ? (int) $t['parent_id'] : (int) $t['id'];      // a reply to a reply stays under the main comment
        $parentOwner = (int) $t['user_id'];
    }
    // the same comment sent again within 5 minutes (for example replayed by the offline queue) is ignored
if (q_val('SELECT 1 FROM alumni_board_comments WHERE post_id = ? AND user_id = ? AND body = ? AND ' . ($parent === null ? 'parent_id IS NULL' : 'parent_id = ' . (int) $parent) . ' AND created_at > ?',
          [(int) $p['id'], $me, $text, gmdate('Y-m-d H:i:s', time() - 300)])) { return ['ok' => true]; }
    q('INSERT INTO alumni_board_comments (post_id, parent_id, user_id, body, created_at) VALUES (?, ?, ?, ?, ?)', [(int) $p['id'], $parent, $me, $text, gmdate('Y-m-d H:i:s')]);
    $cid = q_id();
    if ($parentOwner) { notify($parentOwner, $me, 'reply', (int) $p['id'], $cid); }                                  // "X replied to your comment"
    if ((int) $p['user_id'] !== (int) $parentOwner) { notify((int) $p['user_id'], $me, 'comment', (int) $p['id'], $cid); }   // "X commented on your post"
    return ['ok' => true];
});

/* edit your OWN comment (the old version is kept) */
route('PATCH', '/boards/comments/:id', function ($ctx) {
    $a = authenticate();
    need_member($a);
    need_profile($a);
        need_not_muted($a, 'comment');
    $c = q_one('SELECT id, user_id, body FROM alumni_board_comments WHERE id = ?', [num_id($ctx['params']['id'])]);
    if (!$c) { throw new HttpError(404, 'Comment not found.'); }
    if ((int) $c['user_id'] !== (int) $a['row']['pk']) { throw new HttpError(403, 'You can only edit your own comments.'); }
    $b = $ctx['body'];
    $text = isset($b['text']) && is_string($b['text']) ? trim($b['text']) : '';
    if (!is_str($text, 1, 500)) { throw new HttpError(400, 'Comment must be 1-500 characters.'); }
    if ($text === $c['body']) { return ['ok' => true]; }
    q('INSERT INTO alumni_board_comment_edits (comment_id, body, edited_at) VALUES (?, ?, ?)', [(int) $c['id'], $c['body'], gmdate('Y-m-d H:i:s')]);
    q('UPDATE alumni_board_comments SET body = ?, edited = 1 WHERE id = ?', [$text, (int) $c['id']]);
    return ['ok' => true];
});

/* ---- notifications ---- */
route('GET', '/notifications', function ($ctx) {
    $a = authenticate();
    if (!$a['row']) { return []; }
    $rows = q_all('SELECT n.id, n.type, n.post_id, n.is_read, n.created_at, u.full_name AS name, b.title
                   FROM alumni_notifications n JOIN users u ON u.user_id = n.actor_id JOIN alumni_board_posts b ON b.id = n.post_id
                   WHERE n.user_id = ? ORDER BY n.id DESC LIMIT 30', [(int) $a['row']['pk']]);
    return array_map(function ($r) {
        return ['id' => (string) $r['id'], 'type' => $r['type'], 'postId' => (string) $r['post_id'], 'name' => $r['name'],
                'title' => $r['title'], 'read' => (bool) $r['is_read'], 'ts' => ms($r['created_at'])];
    }, $rows);
});

route('POST', '/notifications/read', function ($ctx) {                 // mark all as read
    $a = authenticate();
    if ($a['row']) { q('UPDATE alumni_notifications SET is_read = 1 WHERE user_id = ?', [(int) $a['row']['pk']]); }
    return ['ok' => true];
});

route('POST', '/notifications/:id/read', function ($ctx) {             // mark one as read
    $a = authenticate();
    if ($a['row']) { q('UPDATE alumni_notifications SET is_read = 1 WHERE id = ? AND user_id = ?', [num_id($ctx['params']['id']), (int) $a['row']['pk']]); }
    return ['ok' => true];
});
