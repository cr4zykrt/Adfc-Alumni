<?php
/* Local live chat: messages are kept in MySQL and the page asks for new ones every 2 seconds. No internet needed.
   The table is created automatically the first time it is used. */

function ensure_chat_table(): void
{
    static $done = false;
    if ($done) { return; }
    q("CREATE TABLE IF NOT EXISTS alumni_chat_messages (
         id bigint(20) UNSIGNED NOT NULL AUTO_INCREMENT,
         user_id int(10) UNSIGNED NOT NULL,
         body varchar(500) NOT NULL DEFAULT '',
         image mediumtext DEFAULT NULL,
         reply_to bigint(20) UNSIGNED DEFAULT NULL,
         unsent tinyint(1) NOT NULL DEFAULT 0,
         created_ms bigint(20) UNSIGNED NOT NULL,
         PRIMARY KEY (id),
         KEY created_ms (created_ms)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $done = true;
}

/* the browser sees ids like "msg000012" (the report feature needs at least 6 characters) */
function chat_id(int $n): string { return sprintf('msg%06d', $n); }
function chat_num($v): int { return (int) preg_replace('/\D/', '', (string) $v); }

route('GET', '/chat', function ($ctx) {
    $a = authenticate();
    need_member($a);
    ensure_chat_table();
    $limit = max(1, min(500, isset($ctx['query']['limit']) ? (int) $ctx['query']['limit'] : 50));
    $rows = q_all('SELECT m.id, m.body, m.image, m.unsent, m.created_ms, u.user_uid AS uid, u.full_name AS name,
                          r.id AS rid, r.body AS rbody, r.unsent AS runsent, ru.user_uid AS ruid, ru.full_name AS rname
                   FROM alumni_chat_messages m
                   JOIN users u ON u.user_id = m.user_id
                   LEFT JOIN alumni_chat_messages r ON r.id = m.reply_to
                   LEFT JOIN users ru ON ru.user_id = r.user_id
                   ORDER BY m.id DESC LIMIT ' . ($limit + 1));
    $hasMore = count($rows) > $limit && $limit < 500;
    $list = array_map(function ($r) {
        $reply = null;
        if ($r['rid']) {
            $text = (int) $r['runsent'] ? 'Message unsent' : ((string) $r['rbody'] !== '' ? ssub($r['rbody'], 90) : 'Photo');
            $reply = ['id' => chat_id((int) $r['rid']), 'uid' => $r['ruid'], 'name' => $r['rname'], 'text' => $text];
        }
        $unsent = (bool) (int) $r['unsent'];
        return ['id' => chat_id((int) $r['id']), 'uid' => $r['uid'], 'name' => $r['name'], 'ts' => (int) $r['created_ms'],
                'unsent' => $unsent, 'text' => $unsent ? '' : $r['body'], 'image' => $unsent ? '' : (string) $r['image'],
                'replyTo' => $reply];
    }, array_reverse(array_slice($rows, 0, $limit)));
    return ['messages' => $list, 'hasMore' => $hasMore];
});

route('POST', '/chat', function ($ctx) {
    $a = authenticate();
    need_member($a);
    ensure_chat_table();
    $uid = (int) $a['account']['id'];
    if (!$a['isAdmin'] && is_muted($uid)) { throw new HttpError(403, 'You are muted by an admin. Use Contact admin if you think this is a mistake.'); }
    flood_guard('chat:' . $uid, 30, 60, 'You are sending messages too fast. Please wait a little.');
    $b = $ctx['body'];
    $text = isset($b['text']) && is_string($b['text']) ? ssub(trim($b['text']), 500) : '';
    $image = isset($b['image']) && is_string($b['image']) && strlen($b['image']) <= 450000
             && preg_match('#^data:image/jpeg;base64,[A-Za-z0-9+/=]+$#', $b['image']) ? $b['image'] : null;
    if ($text === '' && $image === null) { throw new HttpError(400, 'Write a message first.'); }
    $reply = isset($b['replyTo']) ? chat_num($b['replyTo']) : 0;
    q('INSERT INTO alumni_chat_messages (user_id, body, image, reply_to, created_ms) VALUES (?, ?, ?, ?, ?)',
      [$uid, $text, $image, $reply ?: null, (int) round(microtime(true) * 1000)]);
    return ['ok' => true];
});

/* "unsend for everyone": only your own message */
route('POST', '/chat/:id/unsend', function ($ctx) {
    $a = authenticate();
    need_member($a);
    ensure_chat_table();
    q("UPDATE alumni_chat_messages SET unsent = 1, body = '', image = NULL WHERE id = ? AND user_id = ?",
      [chat_num($ctx['params']['id']), (int) $a['account']['id']]);
    return ['ok' => true];
});

/* admins delete any message; it is written to the Activity tab */
route('DELETE', '/chat/:id', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_chat_table();
    $id = chat_num($ctx['params']['id']);
    $m = q_one('SELECT user_id, body FROM alumni_chat_messages WHERE id = ?', [$id]);
    if ($m) {
        q('DELETE FROM alumni_chat_messages WHERE id = ?', [$id]);
        log_admin($a, 'delete_chat', (int) $m['user_id'], (string) $m['body']);
    }
    return ['ok' => true];
});