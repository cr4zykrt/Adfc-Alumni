<?php
/* Three admin/helpdesk features:
     1. MUTE      - an admin can mute a member from POSTING (new posts, chat, pins, event proposals) and/or from
                    COMMENTING (comments and replies) - the two are separate - and unmute them again
     2. SUPPORT   - "Contact admin": members send a message, admins read it and answer from the Admin > Support tab
     3. EXPORT    - an admin downloads all approved alumni as an Excel file, one sheet per program
   The three small tables this needs are created automatically the first time they are used. */

function ensure_support_tables(): void
{
    static $done = false;
    if ($done) { return; }
    q("CREATE TABLE IF NOT EXISTS alumni_mutes (
         user_id int(10) UNSIGNED NOT NULL,
         muted_by int(10) UNSIGNED DEFAULT NULL,
         no_post tinyint(1) NOT NULL DEFAULT 1,
         no_comment tinyint(1) NOT NULL DEFAULT 1,
         no_post tinyint(1) NOT NULL DEFAULT 1,
         no_comment tinyint(1) NOT NULL DEFAULT 1,
         reason varchar(255) NOT NULL DEFAULT '',
         created_at datetime NOT NULL,
         PRIMARY KEY (user_id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    foreach (['no_post', 'no_comment'] as $col) {
        if (!q_val("SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'alumni_mutes' AND COLUMN_NAME = ?", [$col])) {
            q("ALTER TABLE alumni_mutes ADD COLUMN $col tinyint(1) NOT NULL DEFAULT 1");
        }
    }
    // older installs: add the two switches. DEFAULT 1 keeps every existing mute a full mute.
    foreach (['no_post', 'no_comment'] as $col) {
        if (!q_val("SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'alumni_mutes' AND COLUMN_NAME = ?", [$col])) {
            q("ALTER TABLE alumni_mutes ADD COLUMN $col tinyint(1) NOT NULL DEFAULT 1");
        }
    }
    q("CREATE TABLE IF NOT EXISTS alumni_support_tickets (
         id int(10) UNSIGNED NOT NULL AUTO_INCREMENT,
         user_id int(10) UNSIGNED NOT NULL,
         topic varchar(20) NOT NULL DEFAULT 'other',
         subject varchar(120) NOT NULL,
         status enum('open','answered','closed') NOT NULL DEFAULT 'open',
         created_at datetime NOT NULL,
         updated_at datetime NOT NULL,
         PRIMARY KEY (id),
         KEY ix_support_user (user_id),
         KEY ix_support_status (status, updated_at)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    q("CREATE TABLE IF NOT EXISTS alumni_support_messages (
         id int(10) UNSIGNED NOT NULL AUTO_INCREMENT,
         ticket_id int(10) UNSIGNED NOT NULL,
         from_admin tinyint(1) NOT NULL DEFAULT 0,
         sender_id int(10) UNSIGNED DEFAULT NULL,
         body varchar(1000) NOT NULL,
         created_at datetime NOT NULL,
         PRIMARY KEY (id),
         KEY ix_supmsg_ticket (ticket_id),
         CONSTRAINT fk_supmsg_ticket FOREIGN KEY (ticket_id) REFERENCES alumni_support_tickets (id) ON DELETE CASCADE
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $done = true;
}

function mute_state(int $userId): array
{
    ensure_support_tables();
    $r = q_one('SELECT no_post, no_comment, reason FROM alumni_mutes WHERE user_id = ?', [$userId]);
    if (!$r) { return ['posts' => false, 'comments' => false, 'reason' => '']; }
    return ['posts' => (bool) (int) $r['no_post'], 'comments' => (bool) (int) $r['no_comment'], 'reason' => (string) $r['reason']];
}

/* $scope: 'post' (posts, chat, pins, events), 'comment' (comments, replies) or 'any' */
function is_muted(int $userId, string $scope = 'post'): bool
{
    $m = mute_state($userId);
    if ($scope === 'comment') { return $m['comments']; }
    if ($scope === 'any')     { return $m['posts'] || $m['comments']; }
    return $m['posts'];
}

function need_not_muted(array $a, string $scope = 'post'): void
{
    if ($a['isAdmin'] || !$a['row']) { return; }
    try { $muted = is_muted((int) $a['row']['pk'], $scope); }
    catch (Throwable $e) { app_log('mute check: ' . $e->getMessage()); return; }   // a database problem must never block everybody
    if ($muted) {
        throw new HttpError(403, $scope === 'comment'
            ? 'You are muted from commenting by an admin, so you cannot comment right now. Use "Contact admin" if you think this is a mistake.'
            : 'You are muted from posting by an admin, so you cannot post right now. Use "Contact admin" if you think this is a mistake.');
    }
}

/* ============================ MUTE (admin) ============================ */

route('GET', '/admin/mutes', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_support_tables();
    $rows = q_all('SELECT u.user_uid AS uid, u.full_name AS name, m.no_post, m.no_comment, m.reason, m.created_at
                   FROM alumni_mutes m JOIN users u ON u.user_id = m.user_id
                   ORDER BY m.created_at DESC');
    return array_map(function ($r) {
        return ['uid' => $r['uid'], 'name' => $r['name'], 'posts' => (bool) (int) $r['no_post'], 'comments' => (bool) (int) $r['no_comment'],
                'reason' => (string) $r['reason'], 'ts' => ms($r['created_at'])];
    }, $rows);
});

route('POST', '/admin/alumni/:id/mute', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_support_tables();
    $b = $ctx['body'];
    $noPost    = array_key_exists('posts', $b)    ? !empty($b['posts'])    : !empty($b['muted']);
    $noComment = array_key_exists('comments', $b) ? !empty($b['comments']) : !empty($b['muted']);
    $mute = $noPost || $noComment;
    $reason = ssub(clean_str(isset($b['reason']) ? $b['reason'] : ''), 255);

    $u = q_one('SELECT user_id, user_uid, full_name, email FROM users WHERE user_uid = ?', [$ctx['params']['id']]);
    if (!$u) { throw new HttpError(404, 'Member not found.'); }
    if ((int) $u['user_id'] === (int) $a['account']['id']) { throw new HttpError(400, 'You cannot mute yourself.'); }
    if (is_admin_email((string) $u['email']) || q_val("SELECT 1 FROM alumni_profiles WHERE user_id = ? AND role = 'admin'", [(int) $u['user_id']])) {
        throw new HttpError(400, 'Administrator accounts cannot be muted.');
    }

    if ($mute) {
        q('INSERT INTO alumni_mutes (user_id, muted_by, no_post, no_comment, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE no_post = VALUES(no_post), no_comment = VALUES(no_comment), reason = VALUES(reason), muted_by = VALUES(muted_by)',
          [(int) $u['user_id'], (int) $a['account']['id'], $noPost ? 1 : 0, $noComment ? 1 : 0, $reason, gmdate('Y-m-d H:i:s')]);
    } else {
        q('DELETE FROM alumni_mutes WHERE user_id = ?', [(int) $u['user_id']]);
    }
    $what = $noPost && $noComment ? 'posting + commenting' : ($noPost ? 'posting' : 'commenting');
    log_admin($a, $mute ? 'mute' : 'unmute', (int) $u['user_id'],
              $u['full_name'] . ' <' . $u['email'] . '>' . ($mute ? ' [' . $what . ']' . ($reason !== '' ? ' - ' . $reason : '') : ''));
    return ['ok' => true, 'muted' => $mute, 'posts' => $noPost, 'comments' => $noComment];
});

/* ====================== SUPPORT ("Contact admin") ====================== */

/* adds the messages to a list of ticket rows and turns them into what the website expects */
function support_with_messages(array $tickets): array
{
    if (!$tickets) { return []; }
    $ids = array_map(function ($t) { return (int) $t['id']; }, $tickets);
    $rows = q_all('SELECT ticket_id, from_admin, body, created_at FROM alumni_support_messages
                   WHERE ticket_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ') ORDER BY id', $ids);
    $by = [];
    foreach ($rows as $m) {
        $by[(int) $m['ticket_id']][] = ['fromAdmin' => (bool) $m['from_admin'], 'text' => (string) $m['body'], 'ts' => ms($m['created_at'])];
    }
    return array_map(function ($t) use ($by) {
        return [
            'id' => (string) $t['id'], 'topic' => $t['topic'], 'subject' => $t['subject'], 'status' => $t['status'],
            'createdAt' => ms($t['created_at']), 'updatedAt' => ms($t['updated_at']),
            'messages' => isset($by[(int) $t['id']]) ? $by[(int) $t['id']] : [],
        ];
    }, $tickets);
}

/* the signed-in person: am I muted, and my own support conversations. Works for every signed-in account. */
route('GET', '/support/me', function ($ctx) {
    $a = authenticate();
    ensure_support_tables();
    $uid = (int) $a['account']['id'];
    $m = mute_state($uid);
    $tickets = q_all('SELECT id, topic, subject, status, created_at, updated_at FROM alumni_support_tickets
                      WHERE user_id = ? ORDER BY updated_at DESC, id DESC LIMIT 20', [$uid]);
    return ['muted' => $m['posts'] || $m['comments'], 'mutedPosts' => $m['posts'], 'mutedComments' => $m['comments'],
            'reason' => $m['reason'], 'tickets' => support_with_messages($tickets)];
});
/* has this chat message already been reported (by anyone)? The first line of a report is "[[chat:ID]]" */
function chat_already_reported(string $msgId): bool
{
    ensure_support_tables();
    return (bool) q_val('SELECT 1 FROM alumni_support_messages WHERE from_admin = 0 AND body LIKE ? LIMIT 1', ['[[chat:' . $msgId . ']]%']);
}

route('GET', '/support/reported/:id', function ($ctx) {
    $a = authenticate();
    $id = (string) $ctx['params']['id'];
    if (!preg_match('/^[A-Za-z0-9_-]{6,40}$/', $id)) { return ['reported' => false]; }
    return ['reported' => chat_already_reported($id)];
});
/* a new message to the admins (a report, an appeal against a mute, a question...) */
route('POST', '/support/tickets', function ($ctx) {
    $a = authenticate();
    ensure_support_tables();
    $uid = (int) $a['account']['id'];
    $b = $ctx['body'];
    $topic = clean_str(isset($b['topic']) ? $b['topic'] : '');
    $labels = ['report' => 'Report', 'mute' => 'Muted', 'question' => 'Question', 'other' => 'Other'];
    if (!isset($labels[$topic])) { $topic = 'other'; }
    $msg = clean_str(isset($b['message']) ? $b['message'] : '');
    if (!is_str($msg, 1, 1000)) { throw new HttpError(400, 'Please type your message (up to 1000 characters).'); }
    flood_guard('support:' . $uid, 10, 3600, 'You are sending too many messages. Please wait a little.');
    $now = gmdate('Y-m-d H:i:s');
    $subject = $labels[$topic] . ': ' . ssub(trim(preg_replace('/\s+/', ' ', preg_replace('/^\[\[chat:[A-Za-z0-9_-]{6,40}\]\]\s*/', '', $msg))), 70);
        if (preg_match('/^\[\[chat:([A-Za-z0-9_-]{6,40})\]\]/', $msg, $mm) && chat_already_reported($mm[1])) {
        throw new HttpError(409, 'This chat message was already reported to the admin.');
    }
    q('INSERT INTO alumni_support_tickets (user_id, topic, subject, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [$uid, $topic, $subject, 'open', $now, $now]);
    $id = q_id();
    q('INSERT INTO alumni_support_messages (ticket_id, from_admin, sender_id, body, created_at) VALUES (?, 0, ?, ?, ?)', [$id, $uid, $msg, $now]);
    return ['ok' => true, 'id' => (string) $id];
});

/* the member adds another message to one of their own conversations */
route('POST', '/support/tickets/:id/messages', function ($ctx) {
    $a = authenticate();
    ensure_support_tables();
    $uid = (int) $a['account']['id'];
    $tid = num_id($ctx['params']['id']);
    $t = q_one('SELECT id FROM alumni_support_tickets WHERE id = ? AND user_id = ?', [$tid, $uid]);
    if (!$t) { throw new HttpError(404, 'Conversation not found.'); }
    $msg = clean_str(isset($ctx['body']['message']) ? $ctx['body']['message'] : '');
    if (!is_str($msg, 1, 1000)) { throw new HttpError(400, 'Please type your message (up to 1000 characters).'); }
    if ((int) q_val('SELECT COUNT(*) FROM alumni_support_messages WHERE ticket_id = ?', [$tid]) >= 60) {
        throw new HttpError(400, 'This conversation is full. Please start a new message.');
    }
    flood_guard('support:' . $uid, 10, 3600, 'You are sending too many messages. Please wait a little.');
    $now = gmdate('Y-m-d H:i:s');
    q('INSERT INTO alumni_support_messages (ticket_id, from_admin, sender_id, body, created_at) VALUES (?, 0, ?, ?, ?)', [$tid, $uid, $msg, $now]);
    q("UPDATE alumni_support_tickets SET status = 'open', updated_at = ? WHERE id = ?", [$now, $tid]);
    return ['ok' => true];
});

/* admins: every conversation, open ones first */
route('GET', '/admin/support', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_support_tables();
    $rows = q_all("SELECT t.id, t.topic, t.subject, t.status, t.created_at, t.updated_at,
                          u.user_id, u.user_uid AS uid, u.full_name AS name, u.email
                   FROM alumni_support_tickets t JOIN users u ON u.user_id = t.user_id
                   ORDER BY (t.status = 'closed'), t.updated_at DESC, t.id DESC LIMIT 100");
    $muted = array_map('intval', array_column(q_all('SELECT user_id FROM alumni_mutes WHERE no_post = 1 OR no_comment = 1'), 'user_id'));
    $out = support_with_messages($rows);
    foreach ($out as $i => $t) {
        $out[$i]['uid'] = $rows[$i]['uid'];
        $out[$i]['name'] = $rows[$i]['name'];
        $out[$i]['email'] = $rows[$i]['email'];
        $out[$i]['muted'] = in_array((int) $rows[$i]['user_id'], $muted, true);
    }
    return $out;
});

route('POST', '/admin/support/:id/reply', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_support_tables();
    $tid = num_id($ctx['params']['id']);
    $t = q_one('SELECT t.id, u.user_id, u.full_name, u.email FROM alumni_support_tickets t JOIN users u ON u.user_id = t.user_id WHERE t.id = ?', [$tid]);
    if (!$t) { throw new HttpError(404, 'Conversation not found.'); }
    $msg = clean_str(isset($ctx['body']['message']) ? $ctx['body']['message'] : '');
    if (!is_str($msg, 1, 1000)) { throw new HttpError(400, 'Please type your reply (up to 1000 characters).'); }
    $now = gmdate('Y-m-d H:i:s');
    q('INSERT INTO alumni_support_messages (ticket_id, from_admin, sender_id, body, created_at) VALUES (?, 1, ?, ?, ?)',
      [$tid, (int) $a['account']['id'], $msg, $now]);
    q("UPDATE alumni_support_tickets SET status = 'answered', updated_at = ? WHERE id = ?", [$now, $tid]);
    log_admin($a, 'support_reply', (int) $t['user_id'], $t['full_name'] . ' <' . $t['email'] . '>');
    return ['ok' => true];
});

route('POST', '/admin/support/:id/status', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_support_tables();
    $st = isset($ctx['body']['status']) && is_string($ctx['body']['status']) ? $ctx['body']['status'] : '';
    if (!in_array($st, ['open', 'closed'], true)) { throw new HttpError(400, 'Invalid status.'); }
    q('UPDATE alumni_support_tickets SET status = ?, updated_at = ? WHERE id = ?', [$st, gmdate('Y-m-d H:i:s'), num_id($ctx['params']['id'])]);
    return ['ok' => true];
});
/* admins delete whole conversations (their messages are removed with them) */
route('POST', '/admin/support/delete', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_support_tables();
    $ids = isset($ctx['body']['ids']) && is_array($ctx['body']['ids']) ? $ctx['body']['ids'] : [];
    $ids = array_slice(array_values(array_unique(array_filter(array_map('intval', $ids), function ($n) { return $n > 0; }))), 0, 200);
    if (!$ids) { return ['ok' => true, 'deleted' => 0]; }
    $in = implode(',', array_fill(0, count($ids), '?'));
    q('DELETE FROM alumni_support_messages WHERE ticket_id IN (' . $in . ')', $ids);
    q('DELETE FROM alumni_support_tickets WHERE id IN (' . $in . ')', $ids);
    log_admin($a, 'support_delete', null, count($ids) . ' support conversation(s) deleted');
    return ['ok' => true, 'deleted' => count($ids)];
});
/* ============================ EXCEL EXPORT ============================ */

/* 0 -> A, 1 -> B ... 26 -> AA */
function xlsx_col(int $i): string
{
    $s = '';
    for ($n = $i + 1; $n > 0; $n = intdiv($n - 1, 26)) { $s = chr(65 + ($n - 1) % 26) . $s; }
    return $s;
}

function xlsx_esc(string $s): string
{
    $s = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F]/', '', $s);
    return htmlspecialchars((string) $s, ENT_XML1 | ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

/* Excel sheet names: at most 31 characters, none of [ ] : * ? / \ and each one different */
function xlsx_sheet_name(string $name, array &$used): string
{
    $n = trim(preg_replace('/\s+/', ' ', str_replace(['[', ']', ':', '*', '?', '/', '\\', "'"], ' ', $name)));
    if ($n === '') { $n = 'Sheet'; }
    $base = ssub($n, 28);
    $n = $base;
    for ($i = 2; isset($used[strtolower($n)]); $i++) { $n = ssub($base, 26) . ' ' . $i; }
    $used[strtolower($n)] = true;
    return $n;
}

/* one worksheet: optional title lines on top (merged, big), a blank row, then the column header (bold white on blue, frozen) */
function xlsx_sheet_xml(array $rows, array $widths, array $title = []): string
{
    $off = $title ? count($title) + 1 : 0;                       // title lines + one blank row
    $hr = $off + 1;                                              // row number of the column header
    $last = xlsx_col(max(1, count($widths)) - 1);
    $x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' . "\n"
       . '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
       . '<sheetViews><sheetView workbookViewId="0"><pane ySplit="' . $hr . '" topLeftCell="A' . ($hr + 1) . '" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
       . '<sheetFormatPr defaultRowHeight="15"/><cols>';
    foreach ($widths as $i => $w) {
        $x .= '<col min="' . ($i + 1) . '" max="' . ($i + 1) . '" width="' . $w . '" customWidth="1"/>';
    }
    $x .= '</cols><sheetData>';
    foreach ($title as $t => $line) {
        $x .= '<row r="' . ($t + 1) . '"' . ($t === 0 ? ' ht="28" customHeight="1"' : '') . '><c r="A' . ($t + 1) . '" s="' . ($t === 0 ? 2 : 3) . '" t="inlineStr"><is><t xml:space="preserve">' . xlsx_esc((string) $line) . '</t></is></c></row>';
    }
    foreach ($rows as $r => $cells) {
        $x .= '<row r="' . ($r + $off + 1) . '">';
        foreach ($cells as $c => $v) {
            $ref = xlsx_col($c) . ($r + $off + 1);
            $style = $r === 0 ? ' s="1"' : '';
            if (is_int($v)) {
                $x .= '<c r="' . $ref . '"' . $style . '><v>' . $v . '</v></c>';
            } else {
                $x .= '<c r="' . $ref . '"' . $style . ' t="inlineStr"><is><t xml:space="preserve">' . xlsx_esc((string) $v) . '</t></is></c>';
            }
        }
        $x .= '</row>';
    }
    $x .= '</sheetData><autoFilter ref="A' . $hr . ':' . $last . max($hr, count($rows) + $off) . '"/>';
    if ($title) {
        $x .= '<mergeCells count="' . count($title) . '">';
        foreach ($title as $t => $line) { $x .= '<mergeCell ref="A' . ($t + 1) . ':' . $last . ($t + 1) . '"/>'; }
        $x .= '</mergeCells>';
    }
    return $x . '</worksheet>';
}

/* builds the .xlsx (a zip of XML files) in a temporary file and returns its path */
function xlsx_build(array $sheets): string
{
    $head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' . "\n";
    $ct = $head . '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        . '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        . '<Default Extension="xml" ContentType="application/xml"/>'
        . '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        . '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>';
    $wb = $head . '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>';
    $rels = $head . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">';
    $n = count($sheets);
    foreach ($sheets as $i => $s) {
        $k = $i + 1;
        $ct .= '<Override PartName="/xl/worksheets/sheet' . $k . '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
        $wb .= '<sheet name="' . xlsx_esc($s['name']) . '" sheetId="' . $k . '" r:id="rId' . $k . '"/>';
        $rels .= '<Relationship Id="rId' . $k . '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' . $k . '.xml"/>';
    }
    $ct .= '</Types>';
    $wb .= '</sheets></workbook>';
    $rels .= '<Relationship Id="rId' . ($n + 1) . '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>';
    $root = $head . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
          . '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>';
    $styles = $head . '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        . '<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>'
        . '<font><b/><sz val="16"/><color rgb="FF1E3A8A"/><name val="Calibri"/></font><font><sz val="11"/><color rgb="FF475569"/><name val="Calibri"/></font></fonts>'
        . '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
        . '<fill><patternFill patternType="solid"><fgColor rgb="FF1E3A8A"/><bgColor indexed="64"/></patternFill></fill></fills>'
        . '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
        . '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
        . '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
        . '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>'
        . '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
        . '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>'
        . '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

    $tmp = tempnam(sys_get_temp_dir(), 'alx');
    $zip = new ZipArchive();
    if ($tmp === false || $zip->open($tmp, ZipArchive::CREATE | ZipArchive::OVERWRITE) !== true) {
        throw new HttpError(500, 'Could not create the Excel file on the server.');
    }
    $zip->addFromString('[Content_Types].xml', $ct);
    $zip->addFromString('_rels/.rels', $root);
    $zip->addFromString('xl/workbook.xml', $wb);
    $zip->addFromString('xl/_rels/workbook.xml.rels', $rels);
    $zip->addFromString('xl/styles.xml', $styles);
    foreach ($sheets as $i => $s) { $zip->addFromString('xl/worksheets/sheet' . ($i + 1) . '.xml', xlsx_sheet_xml($s['rows'], $s['widths'], $s['title'] ?? [])); }
    $zip->close();
    return $tmp;
}

/* All approved alumni -> one Excel file. Sheet 1 lists everybody, then one sheet for each program. */
route('POST', '/admin/export/alumni', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    if (!class_exists('ZipArchive')) {
        throw new HttpError(500, 'Excel files need the PHP "zip" extension. In XAMPP open php.ini, remove the ";" before extension=zip and restart Apache.');
    }
        $year = isset($ctx['body']['year']) ? (int) $ctx['body']['year'] : 0;     // the batch (graduation year) to export; 0 = every batch
    if ($year < 1990 || $year > 2100) { $year = 0; }
        $program = isset($ctx['body']['program']) && is_string($ctx['body']['program']) ? trim($ctx['body']['program']) : '';     // the program to export; '' = every program
    $people = q_all("SELECT u.full_name AS name, pr.program_name AS program, pr.program_code AS code, p.grad_year, p.career_status, p.industry, p.company, p.job_title
                     FROM alumni_profiles p
                     JOIN users u ON u.user_id = p.user_id
                     JOIN programs pr ON pr.program_id = p.program_id
                     WHERE p.role = 'alumni' AND p.approval = 'approved' AND (? = 0 OR p.grad_year = ?) AND (? = '' OR pr.program_name = ?)
                     ORDER BY pr.program_name, p.grad_year DESC, u.full_name", [$year, $year, $program, $program]);

    $header = ['No.', 'Name', 'Course (while studying)', 'Year Graduated', 'Employment Status', 'Current Job / Industry', 'Company', 'Position'];
    $widths = [6, 32, 36, 16, 20, 28, 30, 30];
    $line = function (int $no, array $p) {
        return [$no, (string) $p['name'], (string) $p['program'], (int) $p['grad_year'], (string) $p['career_status'],
                (string) $p['industry'], (string) $p['company'], (string) $p['job_title']];
    };
    $when = gmdate('F j, Y', time() + 8 * 3600);                 // Philippine date

    $used = [];
    $sheets = [];
    $all = [$header];
    $groups = [];                                                // "program|year" -> the people of that program and that batch only
    foreach ($people as $i => $p) {
        $all[] = $line($i + 1, $p);
        $groups[$p['program'] . '|' . $p['grad_year']][] = $p;
    }
    $sheets[] = ['name' => xlsx_sheet_name('All Programs', $used), 'rows' => $all, 'widths' => $widths, 'title' => [
        'ADF College Alumni Tracer - Graduates List',
        'All programs and all batches',
        'Total alumni: ' . count($people) . '   |   Exported: ' . $when,
    ]];
    foreach ($groups as $list) {
        $first = $list[0];
        $rows = [$header];
        foreach ($list as $i => $p) { $rows[] = $line($i + 1, $p); }
        $label = ((string) $first['code'] !== '' ? (string) $first['code'] : (string) $first['program']) . ' ' . $first['grad_year'];   // e.g. "BSIT 2027"
        $sheets[] = ['name' => xlsx_sheet_name($label, $used), 'rows' => $rows, 'widths' => $widths, 'title' => [
            'ADF College Alumni Tracer - Graduates List',
            'Program: ' . $first['program'] . '   |   Batch (Year Graduated): ' . $first['grad_year'],
            'Total alumni: ' . count($list) . '   |   Exported: ' . $when,
        ]];
    }

    $file = xlsx_build($sheets);
    log_admin($a, 'export_alumni', null, count($people) . ' alumni exported to Excel' . ($year ? ' (batch ' . $year . ')' : '') . ($program !== '' ? ' (' . $program . ')' : ''));
    while (ob_get_level() > 0) { ob_end_clean(); }
    header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    header('Content-Disposition: attachment; filename="ADFC-Alumni-by-Program-' . gmdate('Y-m-d') . '.xlsx"');
    header('Content-Length: ' . filesize($file));
    header('Cache-Control: no-store');
    readfile($file);
    @unlink($file);
    exit;
});