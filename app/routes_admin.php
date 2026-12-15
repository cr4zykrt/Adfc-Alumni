<?php
/* Admin tools: approve / decline / remove members, the activity log, and the program list. Every route here is admins only.
   The activity log is the shared activity_logs table; alumni rows are marked module_code = 'alumni'. */

/* writes one line into the activity log (a failure here must never break the action itself) */
function log_admin(array $a, string $action, ?int $targetPk, string $note): void
{
    try {
        q("INSERT INTO activity_logs (module_code, admin_user_id, action, record_type, record_id, description, ip_address, created_at)
           VALUES ('alumni', ?, ?, ?, ?, ?, ?, ?)",
          [(int) $a['account']['id'], $action, $targetPk ? 'alumni_member' : null, $targetPk,
           ssub($note, 255), client_ip(), gmdate('Y-m-d H:i:s')]);
    } catch (Throwable $e) {
        app_log('activity log: ' . $e->getMessage());
    }
}

/* a short program code for the shared programs table, e.g. "BSCULINARYART-4F2A" (unique, at most 20 characters) */
function program_code_for(string $name): string
{
    $base = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $name));
    $base = substr($base !== '' ? $base : 'PROGRAM', 0, 14);
    for ($i = 0; $i < 20; $i++) {
        $code = $base . '-' . strtoupper(bin2hex(random_bytes(2)));
        if (!q_val('SELECT 1 FROM programs WHERE program_code = ?', [$code])) { return $code; }
    }
    throw new HttpError(500, 'Could not create a program code. Please try again.');
}

route('POST', '/admin/alumni/:id/approval', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    $next = isset($ctx['body']['approval']) && is_string($ctx['body']['approval']) ? $ctx['body']['approval'] : '';
    if (!in_array($next, ['approved', 'pending', 'rejected'], true)) { throw new HttpError(400, 'Invalid status.'); }

    $target = q_one(user_select() . ' WHERE u.user_uid = ?', [$ctx['params']['id']]);
    if (!$target) { throw new HttpError(404, 'Member not found.'); }
    if ($target['uid'] === $a['account']['uid']) { throw new HttpError(400, 'You cannot change your own access.'); }
    if ($target['role'] === 'admin') { throw new HttpError(400, 'Administrator accounts cannot be changed here.'); }

    q('UPDATE alumni_profiles SET approval = ?, reviewed_by = ?, reviewed_at = ? WHERE user_id = ?',
      [$next, (int) $a['account']['id'], gmdate('Y-m-d H:i:s'), (int) $target['pk']]);

    if ($next === 'approved')                        { $action = 'approve'; }
    elseif ($target['approval'] === 'approved')      { $action = 'revoke'; }
    elseif ($next === 'rejected')                    { $action = 'reject'; }
    else                                             { $action = 'revoke'; }
    log_admin($a, $action, (int) $target['pk'], $target['name'] . ' <' . $target['email'] . '>');
    return ['ok' => true];
});

route('GET', '/admin/log', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    $rows = q_all("SELECT l.log_id AS id, l.action, l.description AS note, l.created_at, u.full_name AS admin
                   FROM activity_logs l LEFT JOIN users u ON u.user_id = l.admin_user_id
                   WHERE l.module_code = 'alumni'
                   ORDER BY l.log_id DESC LIMIT 100");
    return array_map(function ($r) {
        return ['id' => (string) $r['id'], 'action' => $r['action'], 'note' => (string) $r['note'],
                'admin' => $r['admin'] ? $r['admin'] : 'Admin', 'ts' => ms($r['created_at'])];
    }, $rows);
});

/* deletes the activity-log entries the admin ticked (only alumni entries can be deleted here) */
route('POST', '/admin/log/delete', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    $ids = isset($ctx['body']['ids']) && is_array($ctx['body']['ids']) ? $ctx['body']['ids'] : [];
    $ids = array_values(array_unique(array_filter(array_map('intval', $ids), function ($n) { return $n > 0; })));
    $ids = array_slice($ids, 0, 200);
    if (!$ids) { return ['ok' => true, 'deleted' => 0]; }
    q("DELETE FROM activity_logs WHERE module_code = 'alumni' AND log_id IN (" . implode(',', array_fill(0, count($ids), '?')) . ')', $ids);
    return ['ok' => true, 'deleted' => count($ids)];
});

/* removes the member's alumni profile (their posts, comments, likes, work history and notifications go with it).
   The login and the ADFC account stay, so they can create an alumni profile again later. */
route('DELETE', '/admin/alumni/:id', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    $target = q_one(user_select() . ' WHERE u.user_uid = ?', [$ctx['params']['id']]);
    if (!$target) { throw new HttpError(404, 'Member not found.'); }
    if ($target['uid'] === $a['account']['uid']) { throw new HttpError(400, 'You cannot remove yourself.'); }
    if ($target['role'] === 'admin') { throw new HttpError(400, 'Administrator accounts cannot be removed here.'); }
    log_admin($a, 'remove_user', (int) $target['pk'], $target['name'] . ' <' . $target['email'] . '>');
    q('DELETE FROM alumni_profiles WHERE user_id = ?', [(int) $target['pk']]);
    return ['ok' => true];
});

/* the list of degree programs: any signed-in person can read it (the sign-up form needs it) */
route('GET', '/programs', function ($ctx) {
    authenticate();
    $rows = q_all("SELECT program_id AS id, program_name AS name FROM programs WHERE status = 'Active' ORDER BY program_name");
    return array_map(function ($r) { return ['id' => (int) $r['id'], 'name' => $r['name']]; }, $rows);
});

route('POST', '/admin/programs', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    $name = isset($ctx['body']['name']) && is_string($ctx['body']['name']) ? trim(preg_replace('/\s+/', ' ', $ctx['body']['name'])) : '';
    if ($name === '' || mb_strlen($name) > 80) { throw new HttpError(400, 'Enter a program name (up to 80 characters).'); }
    $existing = q_one('SELECT program_id, status FROM programs WHERE LOWER(program_name) = LOWER(?)', [$name]);
    if ($existing && $existing['status'] === 'Active') { throw new HttpError(409, 'That program is already in the list.'); }
    if ($existing) {   // it was removed before: bring it back instead of making a duplicate
        q("UPDATE programs SET status = 'Active' WHERE program_id = ?", [(int) $existing['program_id']]);
    } else {
        q("INSERT INTO programs (program_code, program_name, status) VALUES (?, ?, 'Active')", [program_code_for($name), $name]);
    }
    log_admin($a, 'add_program', null, $name);
    return ['ok' => true];
});

/* hides a program from the list. The row stays, because other ADFC modules may use it. */
route('DELETE', '/admin/programs/:id', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    $p = q_one("SELECT program_id AS id, program_name AS name FROM programs WHERE program_id = ? AND status = 'Active'",
               [(int) $ctx['params']['id']]);
    if (!$p) { throw new HttpError(404, 'Program not found.'); }
    if ((int) q_val('SELECT COUNT(*) FROM alumni_profiles WHERE program_id = ?', [(int) $p['id']]) > 0) {
        throw new HttpError(409, 'Members are already registered under this program, so it cannot be removed.');
    }
    q("UPDATE programs SET status = 'Inactive' WHERE program_id = ?", [(int) $p['id']]);
    log_admin($a, 'remove_program', null, $p['name']);
    return ['ok' => true];
});
/* ---- Graduates (from the enrollment system) ----
   For now both routes answer "not connected". When the enrollment tables are connected, the first one lists the
   graduates and the second one reads their school years, semesters and subjects (no grades). Admins only. */
route('GET', '/admin/graduates', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    sync_alumni_users();
    $rows = q_all("SELECT user_uid, full_name, email, program_name, academic_year, batch_year, approval
                   FROM alumni_users
                   WHERE approval <> 'rejected'
                   ORDER BY full_name");
    $out = array_map(fn($r) => [
        'id' => $r['user_uid'],
        'name' => $r['full_name'],
        'email' => $r['email'],
        'program' => $r['program_name'] ?: '',
        'year' => $r['batch_year'] ? (int) $r['batch_year'] : null,
        'academicYear' => $r['academic_year'] ?: '',
        'alumniStatus' => $r['approval'] ?: 'none',
    ], $rows);
    return ['connected' => true, 'graduates' => $out];
});

route('GET', '/admin/graduates/:id/record', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    $u = q_one('SELECT user_id, full_name, email FROM users WHERE user_uid = ?', [$ctx['params']['id']]);
    if (!$u) { throw new HttpError(404, 'Student not found.'); }
    log_admin($a, 'view_record', (int) $u['user_id'], $u['full_name'] . ' <' . $u['email'] . '>');   // every time an admin opens a record
    return ['connected' => false, 'terms' => []];
});