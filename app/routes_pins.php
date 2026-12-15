<?php
/* Pinned announcements (Phase 1A: admins pin, everybody who is allowed reads).
   A pin can be for everyone, for one program, for one batch (graduation year), or for a program AND a batch.
   The server decides who gets a pin: people outside the audience never receive it.
   The table is created automatically the first time it is used. */

function ensure_pin_tables(): void
{
    static $done = false;
    if ($done) { return; }
    q("CREATE TABLE IF NOT EXISTS alumni_pins (
         id int(10) UNSIGNED NOT NULL AUTO_INCREMENT,
         created_by int(10) UNSIGNED NOT NULL,
         author_type enum('admin','member') NOT NULL DEFAULT 'admin',
         status enum('pending','active','rejected','removed') NOT NULL DEFAULT 'active',
         title varchar(120) NOT NULL,
         body varchar(1000) NOT NULL,
         link_url varchar(500) DEFAULT NULL,
         link_label varchar(60) DEFAULT NULL,
         aud_program_id int(10) UNSIGNED DEFAULT NULL,
         aud_year smallint(5) UNSIGNED DEFAULT NULL,
         expires_at datetime DEFAULT NULL,
         created_at datetime NOT NULL,
         updated_at datetime NOT NULL,
         PRIMARY KEY (id),
         KEY ix_pins_status (status, author_type, expires_at)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $done = true;
}

function pin_select(): string
{
    return 'SELECT p.id, p.title, p.body, p.link_url, p.link_label, p.aud_year, p.author_type, p.status, p.created_at, p.expires_at,
                   pr.program_name, u.full_name AS by_name
            FROM alumni_pins p
            JOIN users u ON u.user_id = p.created_by
            LEFT JOIN programs pr ON pr.program_id = p.aud_program_id';
}

/* one database row -> what the website expects */
function pin_out(array $r): array
{
    $expired = $r['expires_at'] !== null && $r['expires_at'] <= gmdate('Y-m-d H:i:s');
    return [
        'id' => (string) $r['id'],
        'title' => (string) $r['title'],
        'body' => (string) $r['body'],
        'linkUrl' => (string) $r['link_url'],
        'linkLabel' => (string) $r['link_label'],
        'program' => $r['program_name'] !== null ? (string) $r['program_name'] : '',
        'year' => $r['aud_year'] !== null ? (int) $r['aud_year'] : 0,
        'by' => (string) $r['by_name'],
        'authorType' => (string) $r['author_type'],
        'status' => (string) $r['status'],
        'ts' => ms($r['created_at']),
        'expiresAt' => $r['expires_at'] !== null ? ms($r['expires_at']) : 0,
        'active' => $r['status'] === 'active' && !$expired,
    ];
}

/* members: the active pins meant for them (admins see every active pin) */
route('GET', '/pins', function ($ctx) {
    $a = authenticate();
    need_member($a);
    ensure_pin_tables();
    $where = "p.status = 'active' AND (p.expires_at IS NULL OR p.expires_at > ?)";
    $params = [gmdate('Y-m-d H:i:s')];
    if (!$a['isAdmin']) {
        $me = q_one('SELECT program_id, grad_year FROM alumni_profiles WHERE user_id = ?', [(int) $a['account']['id']]);
        $where .= ' AND (p.aud_program_id IS NULL OR p.aud_program_id = ?) AND (p.aud_year IS NULL OR p.aud_year = ?)';
        $params[] = $me ? (int) $me['program_id'] : 0;
        $params[] = $me ? (int) $me['grad_year'] : 0;
    }
    $rows = q_all(pin_select() . ' WHERE ' . $where . " ORDER BY (p.author_type = 'admin') DESC, p.created_at DESC LIMIT 12", $params);
    return array_map('pin_out', $rows);
});

/* admins: every pin that is live or has expired (unpinned ones are hidden) */
route('GET', '/admin/pins', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_pin_tables();
    $rows = q_all(pin_select() . " WHERE p.status IN ('active', 'pending') ORDER BY p.created_at DESC LIMIT 60");
    return array_map('pin_out', $rows);
});

route('POST', '/admin/pins', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_pin_tables();
    $b = $ctx['body'];

    $title = clean_str(isset($b['title']) ? $b['title'] : '');
    $body = clean_str(isset($b['body']) ? $b['body'] : '');
    if (!is_str($title, 1, 120)) { throw new HttpError(400, 'Please type a title (up to 120 characters).'); }
    if (!is_str($body, 1, 600)) { throw new HttpError(400, 'Please type the message (up to 600 characters).'); }

    /* one optional link button: https only */
    $link = trim(isset($b['linkUrl']) && is_string($b['linkUrl']) ? $b['linkUrl'] : '');
    $label = clean_str(isset($b['linkLabel']) ? $b['linkLabel'] : '');
    if ($link !== '') {
        if (strlen($link) > 500 || !preg_match('#^https://[^\s<>"\']+$#i', $link) || !filter_var($link, FILTER_VALIDATE_URL)) {
            throw new HttpError(400, 'The link must be a valid address that starts with https://');
        }
        if ($label === '') { $label = (string) parse_url($link, PHP_URL_HOST); }
        $label = ssub($label, 60);
    } else {
        $link = null;
        $label = null;
    }

    /* the audience: a program (by name), a batch (graduation year), both, or neither = everyone */
    $programId = null;
    $programName = clean_str(isset($b['program']) ? $b['program'] : '');
    if ($programName !== '') {
        $pid = q_val('SELECT program_id FROM programs WHERE program_name = ?', [$programName]);
        if (!$pid) { throw new HttpError(400, 'That program was not found.'); }
        $programId = (int) $pid;
    }
    $year = isset($b['year']) ? (int) $b['year'] : 0;
    if ($year !== 0 && ($year < 1990 || $year > 2100)) { throw new HttpError(400, 'That batch year is not valid.'); }

    /* optional auto-unpin time, sent by the browser as milliseconds */
    $expires = null;
    $exp = isset($b['expiresAt']) ? (int) $b['expiresAt'] : 0;
    if ($exp > 0) {
        $t = intdiv($exp, 1000);
        if ($t <= time() || $t > time() + 2 * 365 * 86400) { throw new HttpError(400, 'The auto-unpin date must be in the future (within 2 years).'); }
        $expires = gmdate('Y-m-d H:i:s', $t);
    }

    $now = gmdate('Y-m-d H:i:s');
    $live = (int) q_val("SELECT COUNT(*) FROM alumni_pins WHERE author_type = 'admin' AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)", [$now]);
    if ($live >= 3) { throw new HttpError(400, 'There are already 3 active admin pins. Unpin one first.'); }
    flood_guard('pin:' . (int) $a['account']['id'], 20, 3600, 'You are pinning too fast. Please wait a little.');

    q('INSERT INTO alumni_pins (created_by, author_type, status, title, body, link_url, link_label, aud_program_id, aud_year, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [(int) $a['account']['id'], 'admin', 'active', $title, $body, $link, $label, $programId, $year ?: null, $expires, $now, $now]);
    $id = q_id();
    log_admin($a, 'pin', null, 'Pinned: ' . ssub($title, 80));
    return ['ok' => true, 'id' => (string) $id];
});

route('POST', '/admin/pins/:id/unpin', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_pin_tables();
    $id = num_id($ctx['params']['id']);
    $p = q_one('SELECT title FROM alumni_pins WHERE id = ?', [$id]);
    if (!$p) { throw new HttpError(404, 'Pin not found.'); }
    q("UPDATE alumni_pins SET status = 'removed', updated_at = ? WHERE id = ?", [gmdate('Y-m-d H:i:s'), $id]);
    log_admin($a, 'unpin', null, 'Unpinned: ' . ssub((string) $p['title'], 80));
    return ['ok' => true];
});

/* ======================= PHASE 1B: member pins (an admin must approve each one) ======================= */

/* the first https address found inside a message, or null */
function pin_first_link(string $text): ?string
{
    if (preg_match('#https://[^\s<>"\']+#i', $text, $m)) {
        $u = rtrim($m[0], '.,;:!?)');
        if (strlen($u) <= 500 && filter_var($u, FILTER_VALIDATE_URL)) { return $u; }
    }
    return null;
}

/* a member asks for a pin. Two styles: "form" (title + message + optional link) or "message" (one of their own chat messages) */
route('POST', '/pins/request', function ($ctx) {
    $a = authenticate();
    need_member($a);
    if ($a['isAdmin']) { throw new HttpError(400, 'Admins pin from the Pins tab.'); }
    ensure_pin_tables();
    $uid = (int) $a['account']['id'];
    if (is_muted($uid)) { throw new HttpError(403, 'You are muted by an admin, so you cannot pin right now.'); }
    $b = $ctx['body'];

    $kind = (isset($b['kind']) && $b['kind'] === 'message') ? 'message' : 'form';
    $body = clean_str(isset($b['body']) ? $b['body'] : '');
    if (!is_str($body, 1, 600)) { throw new HttpError(400, 'Please type the message (up to 600 characters).'); }

    if ($kind === 'message') {
        $title = ssub('Message from ' . $a['row']['name'], 120);
        $link = pin_first_link($body);
        $label = $link !== null ? (string) parse_url($link, PHP_URL_HOST) : null;
    } else {
        $title = clean_str(isset($b['title']) ? $b['title'] : '');
        if (!is_str($title, 1, 120)) { throw new HttpError(400, 'Please type a title (up to 120 characters).'); }
        $link = trim(isset($b['linkUrl']) && is_string($b['linkUrl']) ? $b['linkUrl'] : '');
        $label = clean_str(isset($b['linkLabel']) ? $b['linkLabel'] : '');
        if ($link !== '') {
            if (strlen($link) > 500 || !preg_match('#^https://[^\s<>"\']+$#i', $link) || !filter_var($link, FILTER_VALIDATE_URL)) {
                throw new HttpError(400, 'The link must be a valid address that starts with https://');
            }
            if ($label === '') { $label = (string) parse_url($link, PHP_URL_HOST); }
            $label = ssub($label, 60);
        } else {
            $link = null;
            $label = null;
        }
    }

    /* members can only aim a pin at everyone or at THEIR OWN program / batch */
    $aud = isset($b['aud']) && is_string($b['aud']) ? $b['aud'] : 'everyone';
    if (!in_array($aud, ['everyone', 'program', 'batch', 'both'], true)) { $aud = 'everyone'; }
    $me = q_one('SELECT program_id, grad_year FROM alumni_profiles WHERE user_id = ?', [$uid]);
    if (!$me) { throw new HttpError(400, 'Please complete your profile first.'); }
    $programId = in_array($aud, ['program', 'both'], true) ? (int) $me['program_id'] : null;
    $year = in_array($aud, ['batch', 'both'], true) ? (int) $me['grad_year'] : null;

    /* how long it should stay up once approved: 1 to 14 days (7 by default) */
    $days = isset($b['days']) ? (int) $b['days'] : 7;
    if ($days < 1 || $days > 14) { $days = 7; }

    /* one pin per member: a waiting request or a live pin counts */
    $now = gmdate('Y-m-d H:i:s');
    $mine = (int) q_val("SELECT COUNT(*) FROM alumni_pins WHERE created_by = ? AND author_type = 'member'
                         AND (status = 'pending' OR (status = 'active' AND (expires_at IS NULL OR expires_at > ?)))", [$uid, $now]);
    if ($mine >= 1) { throw new HttpError(400, 'You already have a pin that is waiting for approval or live. Remove it first to request another.'); }
    flood_guard('pinreq:' . $uid, 3, 86400, 'You can send up to 3 pin requests per day. Please try again tomorrow.');

    $expires = gmdate('Y-m-d H:i:s', time() + $days * 86400);
    q('INSERT INTO alumni_pins (created_by, author_type, status, title, body, link_url, link_label, aud_program_id, aud_year, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [$uid, 'member', 'pending', $title, $body, $link, $label, $programId, $year, $expires, $now, $now]);
    return ['ok' => true, 'id' => (string) q_id()];
});

/* the signed-in member's own requests and pins (so they can see the status) */
route('GET', '/pins/mine', function ($ctx) {
    $a = authenticate();
    need_member($a);
    ensure_pin_tables();
    $rows = q_all(pin_select() . " WHERE p.created_by = ? AND p.author_type = 'member' AND p.status IN ('pending', 'active', 'rejected')
                                   ORDER BY p.created_at DESC LIMIT 8", [(int) $a['account']['id']]);
    return array_map('pin_out', $rows);
});

/* the owner cancels a waiting request or removes their live pin */
route('POST', '/pins/:id/remove', function ($ctx) {
    $a = authenticate();
    need_member($a);
    ensure_pin_tables();
    $id = num_id($ctx['params']['id']);
    $p = q_one('SELECT id FROM alumni_pins WHERE id = ? AND created_by = ?', [$id, (int) $a['account']['id']]);
    if (!$p) { throw new HttpError(404, 'Pin not found.'); }
    q("UPDATE alumni_pins SET status = 'removed', updated_at = ? WHERE id = ? AND status IN ('pending', 'active')", [gmdate('Y-m-d H:i:s'), $id]);
    return ['ok' => true];
});

/* admins: approve a member's request (3 member spots at most) or decline it */
route('POST', '/admin/pins/:id/approve', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_pin_tables();
    $id = num_id($ctx['params']['id']);
    $p = q_one("SELECT id, status, title, created_at, expires_at FROM alumni_pins WHERE id = ? AND author_type = 'member'", [$id]);
    if (!$p) { throw new HttpError(404, 'Request not found.'); }
    if ($p['status'] !== 'pending') { throw new HttpError(400, 'This request was already handled.'); }
    $now = gmdate('Y-m-d H:i:s');
    $live = (int) q_val("SELECT COUNT(*) FROM alumni_pins WHERE author_type = 'member' AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)", [$now]);
    if ($live >= 3) { throw new HttpError(400, 'The 3 member pin spots are full. Unpin one first.'); }
    /* the member asked for a number of days: count them from now, not from when the request was sent */
    $len = max(86400, strtotime($p['expires_at'] . ' UTC') - strtotime($p['created_at'] . ' UTC'));
    q("UPDATE alumni_pins SET status = 'active', expires_at = ?, updated_at = ? WHERE id = ?", [gmdate('Y-m-d H:i:s', time() + $len), $now, $id]);
    log_admin($a, 'pin_approve', null, 'Approved member pin: ' . ssub((string) $p['title'], 80));
    return ['ok' => true];
});

route('POST', '/admin/pins/:id/reject', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_pin_tables();
    $id = num_id($ctx['params']['id']);
    $p = q_one("SELECT status, title FROM alumni_pins WHERE id = ? AND author_type = 'member'", [$id]);
    if (!$p) { throw new HttpError(404, 'Request not found.'); }
    if ($p['status'] !== 'pending') { throw new HttpError(400, 'This request was already handled.'); }
    q("UPDATE alumni_pins SET status = 'rejected', updated_at = ? WHERE id = ?", [gmdate('Y-m-d H:i:s'), $id]);
    log_admin($a, 'pin_reject', null, 'Declined member pin: ' . ssub((string) $p['title'], 80));
    return ['ok' => true];
});