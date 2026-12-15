<?php
/* "Where did I stop reading the chat?" - one number per member, kept on the server so it works on every device.
   The messages themselves live in Firebase; this only remembers the time (in milliseconds) of the newest message the member has seen.
   The table is created automatically the first time it is used. */

function ensure_chat_read_table(): void
{
    static $done = false;
    if ($done) { return; }
    q("CREATE TABLE IF NOT EXISTS alumni_chat_reads (
         user_id int(10) UNSIGNED NOT NULL,
         last_read_ms bigint(20) UNSIGNED NOT NULL DEFAULT 0,
         updated_at datetime NOT NULL,
         PRIMARY KEY (user_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $done = true;
}

/* a member who has never opened the chat starts "caught up": the old history is not counted as new */
route('GET', '/chat/read', function ($ctx) {
    $a = authenticate();
    need_member($a);
    ensure_chat_read_table();
    $uid = (int) $a['account']['id'];
    $row = q_one('SELECT last_read_ms FROM alumni_chat_reads WHERE user_id = ?', [$uid]);
    if (!$row) {
        $now = (int) round(microtime(true) * 1000);
        q('INSERT IGNORE INTO alumni_chat_reads (user_id, last_read_ms, updated_at) VALUES (?, ?, ?)', [$uid, $now, gmdate('Y-m-d H:i:s')]);
        return ['lastRead' => $now];
    }
    return ['lastRead' => (int) $row['last_read_ms']];
});

/* "I have read the chat up to the message with this time" - it only ever moves forward */
route('POST', '/chat/read', function ($ctx) {
    $a = authenticate();
    need_member($a);
    ensure_chat_read_table();
    $uid = (int) $a['account']['id'];
    $up = isset($ctx['body']['upTo']) ? (int) $ctx['body']['upTo'] : 0;
    $cap = (int) round(microtime(true) * 1000) + 60000;      // never further than a minute into the future
    if ($up < 0) { $up = 0; }
    if ($up > $cap) { $up = $cap; }
    q('INSERT INTO alumni_chat_reads (user_id, last_read_ms, updated_at) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE last_read_ms = GREATEST(last_read_ms, VALUES(last_read_ms)), updated_at = VALUES(updated_at)',
      [$uid, $up, gmdate('Y-m-d H:i:s')]);
    $row = q_one('SELECT last_read_ms FROM alumni_chat_reads WHERE user_id = ?', [$uid]);
    return ['lastRead' => $row ? (int) $row['last_read_ms'] : $up];
});