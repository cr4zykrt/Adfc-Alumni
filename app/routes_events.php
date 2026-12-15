<?php
/* Events and reunions with RSVP.
   Admins create events (live at once). Members can propose one; it waits for an admin, like pins.
   An event can be for everyone, one program, one batch, or a program AND a batch. The server decides who receives an event.
   Answers: going / maybe / no. An optional capacity limits the "going" answers only.
   The tables are created automatically the first time they are used. */

function ensure_event_tables(): void
{
    static $done = false;
    if ($done) { return; }
    q("CREATE TABLE IF NOT EXISTS alumni_events (
         id int(10) UNSIGNED NOT NULL AUTO_INCREMENT,
         created_by int(10) UNSIGNED NOT NULL,
         author_type enum('admin','member') NOT NULL DEFAULT 'admin',
         status enum('pending','active','rejected','cancelled') NOT NULL DEFAULT 'active',
         title varchar(120) NOT NULL,
         description varchar(1000) NOT NULL,
         venue varchar(200) NOT NULL,
         starts_at datetime NOT NULL,
         capacity smallint(5) UNSIGNED DEFAULT NULL,
         aud_program_id int(10) UNSIGNED DEFAULT NULL,
         aud_year smallint(5) UNSIGNED DEFAULT NULL,
         created_at datetime NOT NULL,
         updated_at datetime NOT NULL,
         PRIMARY KEY (id),
         KEY ix_events (status, starts_at)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    q("CREATE TABLE IF NOT EXISTS alumni_event_rsvps (
         event_id int(10) UNSIGNED NOT NULL,
         user_id int(10) UNSIGNED NOT NULL,
         answer enum('going','maybe','no') NOT NULL,
         created_at datetime NOT NULL,
         updated_at datetime NOT NULL,
         PRIMARY KEY (event_id, user_id),
         KEY ix_rsvp_event (event_id, answer)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $done = true;
}

/* the first "?" is the signed-in person's id (it fills my_answer) */
function event_select(): string
{
    return "SELECT e.id, e.title, e.description, e.venue, e.starts_at, e.capacity, e.author_type, e.status, e.created_at, e.aud_year,
                   pr.program_name, u.full_name AS by_name,
                   (SELECT COUNT(*) FROM alumni_event_rsvps r WHERE r.event_id = e.id AND r.answer = 'going') AS n_going,
                   (SELECT COUNT(*) FROM alumni_event_rsvps r WHERE r.event_id = e.id AND r.answer = 'maybe') AS n_maybe,
                   (SELECT COUNT(*) FROM alumni_event_rsvps r WHERE r.event_id = e.id AND r.answer = 'no') AS n_no,
                   (SELECT r.answer FROM alumni_event_rsvps r WHERE r.event_id = e.id AND r.user_id = ?) AS my_answer
            FROM alumni_events e
            JOIN users u ON u.user_id = e.created_by
            LEFT JOIN programs pr ON pr.program_id = e.aud_program_id";
}

function event_out(array $r, bool $isAdmin): array
{
    return [
        'id' => (string) $r['id'],
        'title' => (string) $r['title'],
        'description' => (string) $r['description'],
        'venue' => (string) $r['venue'],
        'startsAt' => ms($r['starts_at']),
        'capacity' => $r['capacity'] !== null ? (int) $r['capacity'] : 0,
        'program' => $r['program_name'] !== null ? (string) $r['program_name'] : '',
        'year' => $r['aud_year'] !== null ? (int) $r['aud_year'] : 0,
        'by' => (string) $r['by_name'],
        'authorType' => (string) $r['author_type'],
        'status' => (string) $r['status'],
        'ts' => ms($r['created_at']),
        'going' => (int) $r['n_going'],
        'maybe' => $isAdmin ? (int) $r['n_maybe'] : 0,      // only admins see the Maybe and Can't counts
        'no' => $isAdmin ? (int) $r['n_no'] : 0,
        'mine' => (string) ($r['my_answer'] ?? ''),
    ];
}

/* title, venue, description, date and capacity. $future = the date must still be ahead (new events) */
function event_read(array $b, bool $future): array
{
    $title = clean_str(isset($b['title']) ? $b['title'] : '');
    $venue = clean_str(isset($b['venue']) ? $b['venue'] : '');
    $desc = clean_str(isset($b['description']) ? $b['description'] : '');
    if (!is_str($title, 1, 120)) { throw new HttpError(400, 'Please type a title (up to 120 characters).'); }
    if (!is_str($venue, 1, 200)) { throw new HttpError(400, 'Please type the venue (up to 200 characters).'); }
    if (!is_str($desc, 1, 800)) { throw new HttpError(400, 'Please describe the event (up to 800 characters).'); }

    $t = intdiv(isset($b['startsAt']) ? (int) $b['startsAt'] : 0, 1000);      // the browser sends milliseconds
    if ($t <= 0) { throw new HttpError(400, 'Please pick the date and time.'); }
    if ($future && ($t <= time() || $t > time() + 3 * 365 * 86400)) { throw new HttpError(400, 'The date and time must be in the future (within 3 years).'); }
    if (!$future && ($t < 1577836800 || $t > 4102444800)) { throw new HttpError(400, 'That date is not valid.'); }

    $cap = isset($b['capacity']) ? (int) $b['capacity'] : 0;
    if ($cap < 0 || $cap > 5000) { throw new HttpError(400, 'Capacity must be between 1 and 5000, or empty for no limit.'); }

    return ['title' => $title, 'venue' => $venue, 'description' => $desc, 'starts' => gmdate('Y-m-d H:i:s', $t), 'capacity' => $cap > 0 ? $cap : null];
}

/* admins pick a program (by name) and/or a batch year; neither = everyone */
function event_admin_audience(array $b): array
{
    $programId = null;
    $programName = clean_str(isset($b['program']) ? $b['program'] : '');
    if ($programName !== '') {
        $pid = q_val('SELECT program_id FROM programs WHERE program_name = ?', [$programName]);
        if (!$pid) { throw new HttpError(400, 'That program was not found.'); }
        $programId = (int) $pid;
    }
    $year = isset($b['year']) ? (int) $b['year'] : 0;
    if ($year !== 0 && ($year < 1990 || $year > 2100)) { throw new HttpError(400, 'That batch year is not valid.'); }
    return [$programId, $year ?: null];
}

/* members: the events they may see (admins see all) */
route('GET', '/events', function ($ctx) {
    $a = authenticate();
    need_member($a);
    ensure_event_tables();
    $uid = (int) $a['account']['id'];
    $where = "e.status = 'active' AND e.starts_at > ?";
    $params = [gmdate('Y-m-d H:i:s', time() - 60 * 86400)];      // upcoming events plus the last 60 days
    if (!$a['isAdmin']) {
        $me = q_one('SELECT program_id, grad_year FROM alumni_profiles WHERE user_id = ?', [$uid]);
        $where .= ' AND (e.aud_program_id IS NULL OR e.aud_program_id = ?) AND (e.aud_year IS NULL OR e.aud_year = ?)';
        $params[] = $me ? (int) $me['program_id'] : 0;
        $params[] = $me ? (int) $me['grad_year'] : 0;
    }
    $rows = q_all(event_select() . ' WHERE ' . $where . ' ORDER BY e.starts_at ASC LIMIT 120', array_merge([$uid], $params));
    $isAdmin = (bool) $a['isAdmin'];
    return array_map(function ($r) use ($isAdmin) { return event_out($r, $isAdmin); }, $rows);
});

/* the member's own proposals (so they can see the status) */
route('GET', '/events/mine', function ($ctx) {
    $a = authenticate();
    need_member($a);
    ensure_event_tables();
    $uid = (int) $a['account']['id'];
    $rows = q_all(event_select() . " WHERE e.created_by = ? AND e.author_type = 'member' AND e.status IN ('pending', 'active', 'rejected')
                                     ORDER BY e.created_at DESC LIMIT 8", [$uid, $uid]);
    return array_map(function ($r) { return event_out($r, false); }, $rows);
});

/* admins: every waiting or live event, with the three counts */
route('GET', '/admin/events', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_event_tables();
    $rows = q_all(event_select() . " WHERE e.status IN ('pending', 'active') ORDER BY e.starts_at DESC LIMIT 150", [(int) $a['account']['id']]);
    return array_map(function ($r) { return event_out($r, true); }, $rows);
});

route('POST', '/admin/events', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_event_tables();
    $b = $ctx['body'];
    $f = event_read($b, true);
    list($programId, $year) = event_admin_audience($b);
    $uid = (int) $a['account']['id'];
    flood_guard('event:' . $uid, 20, 3600, 'You are creating events too fast. Please wait a little.');
    $now = gmdate('Y-m-d H:i:s');
    q('INSERT INTO alumni_events (created_by, author_type, status, title, description, venue, starts_at, capacity, aud_program_id, aud_year, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [$uid, 'admin', 'active', $f['title'], $f['description'], $f['venue'], $f['starts'], $f['capacity'], $programId, $year, $now, $now]);
    $id = q_id();
    log_admin($a, 'event_create', null, 'Created event: ' . ssub($f['title'], 80));
    return ['ok' => true, 'id' => (string) $id];
});

route('PATCH', '/admin/events/:id', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_event_tables();
    $id = num_id($ctx['params']['id']);
    $e = q_one('SELECT id, status FROM alumni_events WHERE id = ?', [$id]);
    if (!$e || !in_array($e['status'], ['pending', 'active'], true)) { throw new HttpError(404, 'Event not found.'); }
    $b = $ctx['body'];
    $f = event_read($b, false);
    list($programId, $year) = event_admin_audience($b);
    q('UPDATE alumni_events SET title = ?, description = ?, venue = ?, starts_at = ?, capacity = ?, aud_program_id = ?, aud_year = ?, updated_at = ? WHERE id = ?',
      [$f['title'], $f['description'], $f['venue'], $f['starts'], $f['capacity'], $programId, $year, gmdate('Y-m-d H:i:s'), $id]);
    log_admin($a, 'event_update', null, 'Edited event: ' . ssub($f['title'], 80));
    return ['ok' => true];
});

route('POST', '/admin/events/:id/cancel', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_event_tables();
    $id = num_id($ctx['params']['id']);
    $e = q_one('SELECT status, title FROM alumni_events WHERE id = ?', [$id]);
    if (!$e || !in_array($e['status'], ['pending', 'active'], true)) { throw new HttpError(404, 'Event not found.'); }
    q("UPDATE alumni_events SET status = 'cancelled', updated_at = ? WHERE id = ?", [gmdate('Y-m-d H:i:s'), $id]);
    log_admin($a, 'event_cancel', null, 'Cancelled event: ' . ssub((string) $e['title'], 80));
    return ['ok' => true];
});

route('POST', '/admin/events/:id/approve', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_event_tables();
    $id = num_id($ctx['params']['id']);
    $e = q_one("SELECT status, title, starts_at FROM alumni_events WHERE id = ? AND author_type = 'member'", [$id]);
    if (!$e) { throw new HttpError(404, 'Request not found.'); }
    if ($e['status'] !== 'pending') { throw new HttpError(400, 'This request was already handled.'); }
    $now = gmdate('Y-m-d H:i:s');
    if ($e['starts_at'] <= $now) { throw new HttpError(400, 'The date of this event has already passed. Decline it and ask the member to propose a new date.'); }
    q("UPDATE alumni_events SET status = 'active', updated_at = ? WHERE id = ?", [$now, $id]);
    log_admin($a, 'event_approve', null, 'Approved member event: ' . ssub((string) $e['title'], 80));
    return ['ok' => true];
});

route('POST', '/admin/events/:id/reject', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_event_tables();
    $id = num_id($ctx['params']['id']);
    $e = q_one("SELECT status, title FROM alumni_events WHERE id = ? AND author_type = 'member'", [$id]);
    if (!$e) { throw new HttpError(404, 'Request not found.'); }
    if ($e['status'] !== 'pending') { throw new HttpError(400, 'This request was already handled.'); }
    q("UPDATE alumni_events SET status = 'rejected', updated_at = ? WHERE id = ?", [gmdate('Y-m-d H:i:s'), $id]);
    log_admin($a, 'event_reject', null, 'Declined member event: ' . ssub((string) $e['title'], 80));
    return ['ok' => true];
});

/* a member proposes an event: it waits for an admin */
route('POST', '/events/request', function ($ctx) {
    $a = authenticate();
    need_member($a);
    if ($a['isAdmin']) { throw new HttpError(400, 'Admins create events from the Events tab.'); }
    ensure_event_tables();
    $uid = (int) $a['account']['id'];
    if (is_muted($uid)) { throw new HttpError(403, 'You are muted by an admin, so you cannot propose an event right now.'); }
    $b = $ctx['body'];
    $f = event_read($b, true);

    /* members can only aim an event at everyone or at THEIR OWN program / batch */
    $aud = isset($b['aud']) && is_string($b['aud']) ? $b['aud'] : 'everyone';
    if (!in_array($aud, ['everyone', 'program', 'batch', 'both'], true)) { $aud = 'everyone'; }
    $me = q_one('SELECT program_id, grad_year FROM alumni_profiles WHERE user_id = ?', [$uid]);
    if (!$me) { throw new HttpError(400, 'Please complete your profile first.'); }
    $programId = in_array($aud, ['program', 'both'], true) ? (int) $me['program_id'] : null;
    $year = in_array($aud, ['batch', 'both'], true) ? (int) $me['grad_year'] : null;

    /* one proposal at a time: a waiting one or an upcoming approved one counts */
    $now = gmdate('Y-m-d H:i:s');
    $mine = (int) q_val("SELECT COUNT(*) FROM alumni_events WHERE created_by = ? AND author_type = 'member'
                         AND (status = 'pending' OR (status = 'active' AND starts_at > ?))", [$uid, $now]);
    if ($mine >= 1) { throw new HttpError(400, 'You already have an event waiting for approval or coming up. Cancel it first to propose another.'); }
    flood_guard('eventreq:' . $uid, 3, 86400, 'You can send up to 3 event proposals per day. Please try again tomorrow.');

    q('INSERT INTO alumni_events (created_by, author_type, status, title, description, venue, starts_at, capacity, aud_program_id, aud_year, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [$uid, 'member', 'pending', $f['title'], $f['description'], $f['venue'], $f['starts'], $f['capacity'], $programId, $year, $now, $now]);
    return ['ok' => true, 'id' => (string) q_id()];
});

/* the owner cancels a waiting proposal or their approved event */
route('POST', '/events/:id/remove', function ($ctx) {
    $a = authenticate();
    need_member($a);
    ensure_event_tables();
    $id = num_id($ctx['params']['id']);
    $e = q_one('SELECT id FROM alumni_events WHERE id = ? AND created_by = ?', [$id, (int) $a['account']['id']]);
    if (!$e) { throw new HttpError(404, 'Event not found.'); }
    q("UPDATE alumni_events SET status = 'cancelled', updated_at = ? WHERE id = ? AND status IN ('pending', 'active')", [gmdate('Y-m-d H:i:s'), $id]);
    return ['ok' => true];
});

/* the RSVP: going / maybe / no, or none to clear it. "going" respects the capacity. */
route('POST', '/events/:id/rsvp', function ($ctx) {
    $a = authenticate();
    need_member($a);
    ensure_event_tables();
    $uid = (int) $a['account']['id'];
    $id = num_id($ctx['params']['id']);
    $ans = isset($ctx['body']['answer']) && is_string($ctx['body']['answer']) ? $ctx['body']['answer'] : '';
    if (!in_array($ans, ['going', 'maybe', 'no', 'none'], true)) { throw new HttpError(400, 'Invalid answer.'); }
    flood_guard('rsvp:' . $uid, 60, 3600, 'You are changing your answer too fast. Please wait a little.');
    $isAdmin = (bool) $a['isAdmin'];

    run_tx(function () use ($uid, $id, $ans, $isAdmin) {
        $e = q_one("SELECT id, status, starts_at, capacity, aud_program_id, aud_year FROM alumni_events WHERE id = ? FOR UPDATE", [$id]);   // locked, so two people cannot take the last spot together
        if (!$e || $e['status'] !== 'active') { throw new HttpError(404, 'Event not found.'); }
        if ($e['starts_at'] <= gmdate('Y-m-d H:i:s')) { throw new HttpError(400, 'This event has already started.'); }
        if (!$isAdmin) {
            $me = q_one('SELECT program_id, grad_year FROM alumni_profiles WHERE user_id = ?', [$uid]);
            $pOk = $e['aud_program_id'] === null || ($me && (int) $e['aud_program_id'] === (int) $me['program_id']);
            $yOk = $e['aud_year'] === null || ($me && (int) $e['aud_year'] === (int) $me['grad_year']);
            if (!$pOk || !$yOk) { throw new HttpError(404, 'Event not found.'); }
        }
        if ($ans === 'none') {
            q('DELETE FROM alumni_event_rsvps WHERE event_id = ? AND user_id = ?', [$id, $uid]);
            return;
        }
        if ($ans === 'going' && $e['capacity'] !== null) {
            $already = (int) q_val("SELECT COUNT(*) FROM alumni_event_rsvps WHERE event_id = ? AND user_id = ? AND answer = 'going'", [$id, $uid]);
            if (!$already) {
                $n = (int) q_val("SELECT COUNT(*) FROM alumni_event_rsvps WHERE event_id = ? AND answer = 'going'", [$id]);
                if ($n >= (int) $e['capacity']) { throw new HttpError(400, 'Sorry, this event is full.'); }
            }
        }
        $now = gmdate('Y-m-d H:i:s');
        q('INSERT INTO alumni_event_rsvps (event_id, user_id, answer, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE answer = VALUES(answer), updated_at = VALUES(updated_at)', [$id, $uid, $ans, $now, $now]);
    });
    return ['ok' => true];
});

/* admins: the attendee list as an Excel file. Sheet 1 = going, sheet 2 = everyone who answered. */
route('POST', '/admin/events/:id/attendees', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    ensure_event_tables();
    if (!class_exists('ZipArchive')) {
        throw new HttpError(500, 'Excel files need the PHP "zip" extension. In XAMPP open php.ini, remove the ";" before extension=zip and restart Apache.');
    }
    $id = num_id($ctx['params']['id']);
    $e = q_one('SELECT id, title, venue, starts_at FROM alumni_events WHERE id = ?', [$id]);
    if (!$e) { throw new HttpError(404, 'Event not found.'); }
    $rows = q_all("SELECT r.answer, r.updated_at, u.full_name AS name, u.email, u.contact_phone AS phone, pr.program_name AS program, p.grad_year
                   FROM alumni_event_rsvps r
                   JOIN users u ON u.user_id = r.user_id
                   LEFT JOIN alumni_profiles p ON p.user_id = r.user_id
                   LEFT JOIN programs pr ON pr.program_id = p.program_id
                   WHERE r.event_id = ?
                   ORDER BY FIELD(r.answer, 'going', 'maybe', 'no'), u.full_name", [$id]);

    $label = ['going' => 'Going', 'maybe' => 'Maybe', 'no' => "Can't go"];
    $going = [['No.', 'Name', 'Program', 'Batch', 'Email', 'Phone']];
    $all = [['No.', 'Name', 'Response', 'Program', 'Batch', 'Email', 'Phone', 'Answered on (PH time)']];
    $g = 0;
    foreach ($rows as $i => $r) {
        $when = gmdate('Y-m-d H:i', strtotime($r['updated_at'] . ' UTC') + 8 * 3600);
        $all[] = [$i + 1, (string) $r['name'], $label[$r['answer']], (string) $r['program'], (int) $r['grad_year'], (string) $r['email'], (string) $r['phone'], $when];
        if ($r['answer'] === 'going') { $g++; $going[] = [$g, (string) $r['name'], (string) $r['program'], (int) $r['grad_year'], (string) $r['email'], (string) $r['phone']]; }
    }
    $used = [];
    $evWhen = gmdate('F j, Y g:i A', strtotime($e['starts_at'] . ' UTC') + 8 * 3600);   // the event time is stored in UTC
    $nGoing = count($going) - 1;
    $mk = function (string $what) use ($e, $evWhen, $nGoing, $rows) {
        return [
            'ADF College Alumni Event - ' . $what,
            'Event: ' . $e['title'],
            'When: ' . $evWhen . '   |   Venue: ' . $e['venue'],
            'Going: ' . $nGoing . '   |   Total responses: ' . count($rows) . '   |   Exported: ' . gmdate('F j, Y', time() + 8 * 3600),
        ];
    };
    $file = xlsx_build([
        ['name' => xlsx_sheet_name('Going', $used), 'rows' => $going, 'widths' => [6, 32, 36, 10, 32, 18], 'title' => $mk('Attendee List (Going)')],
        ['name' => xlsx_sheet_name('All responses', $used), 'rows' => $all, 'widths' => [6, 32, 12, 36, 10, 32, 18, 22], 'title' => $mk('All Responses')],
    ]);
    log_admin($a, 'event_export', null, 'Exported attendees of: ' . ssub((string) $e['title'], 80));
    $slug = trim(preg_replace('/[^A-Za-z0-9]+/', '-', (string) $e['title']), '-');
    while (ob_get_level() > 0) { ob_end_clean(); }
    header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    header('Content-Disposition: attachment; filename="ADFC-Event-' . ssub($slug !== '' ? $slug : 'Event', 40) . '-Attendees-' . gmdate('Y-m-d') . '.xlsx"');
    header('Content-Length: ' . filesize($file));
    header('Cache-Control: no-store');
    readfile($file);
    @unlink($file);
    exit;
});