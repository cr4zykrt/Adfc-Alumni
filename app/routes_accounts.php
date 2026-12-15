<?php
/* Accounts: log in and "my profile".
   There is no sign-up here: people sign in with their ADFC enrollment account. */

function norm_email($v): string
{
    $e = strtolower(trim((string) $v));
    if ($e === '' || strlen($e) > 190 || !filter_var($e, FILTER_VALIDATE_EMAIL)) {
        throw new HttpError(400, 'Enter a valid email address.');
    }
    return $e;
}

function body_str(array $b, string $key): string { return isset($b[$key]) && is_scalar($b[$key]) ? (string) $b[$key] : ''; }



/* a hash that takes as long to check as a real one, so "no such account" cannot be told apart by timing */
function dummy_hash(): string
{
    static $h = null;
    if ($h === null) { $h = password_hash('not-a-real-password', PASSWORD_DEFAULT); }
    return $h;
}



/* every member needs a public id (users.user_uid). ADFC users created before the alumni portal may not have one yet. */
function user_uid_for(array $u): string
{
    if (!empty($u['user_uid'])) { return (string) $u['user_uid']; }
    q('UPDATE users SET user_uid = ? WHERE user_id = ? AND user_uid IS NULL', [new_uid(), (int) $u['user_id']]);
    return (string) q_val('SELECT user_uid FROM users WHERE user_id = ?', [(int) $u['user_id']]);
}

/* the answer for every successful login: our own signed token + who the person is */
function session_response(array $u): array
{
    $uid = user_uid_for($u);
    return [
        'token' => sign_token(['uid' => $uid, 'v' => (int) $u['session_version']], SESSION_DAYS * 86400),
        'user'  => ['uid' => $uid, 'email' => $u['email'], 'name' => $u['full_name']],
    ];
}

/* ---- enrollment helpers (read-only on the enrollment tables) ---- */
function graduate_batch(int $studentId): ?array
{
    return q_one("SELECT e.program_id, p.program_name, ap.academic_year
                  FROM enrollments e
                  JOIN academic_periods ap ON ap.period_id = e.period_id
                  JOIN programs p ON p.program_id = e.program_id
                  WHERE e.student_id = ? AND e.enrollment_status = 'Confirmed'
                  ORDER BY ap.academic_year DESC, ap.semester DESC
                  LIMIT 1", [$studentId]);
}

/* "2026-2027" -> 2027 (the batch year is the year the academic year ends) */
function batch_year(string $academicYear): int
{
    $parts = explode('-', $academicYear);
    return (int) end($parts);
}

/* creates the alumni profile as PENDING if it does not exist yet */
function ensure_graduate_profile(array $acct): void
{
    $uid = (int) $acct['user_id'];
    if (q_val('SELECT 1 FROM alumni_profiles WHERE user_id = ?', [$uid])) { return; }
    $g = graduate_batch((int) $acct['student_id']);
    if (!$g) { throw new HttpError(403, 'Your enrollment record has no confirmed program yet. Please contact the registrar.'); }
    $now = gmdate('Y-m-d H:i:s');
    q("INSERT INTO alumni_profiles (user_id, grad_year, program_id, career_status, job_title, company, industry, role, approval, created_at, updated_at)
       VALUES (?, ?, ?, NULL, '', '', '', 'alumni', 'pending', ?, ?)",
      [$uid, batch_year($g['academic_year']), (int) $g['program_id'], $now, $now]);
}
/* copies every graduated account into alumni_users (pending by default) and keeps approval in step.
   Pass a user id to sync just that one account (used at login). */
function sync_alumni_users(?int $onlyUserId = null): void
{
    $sql = "SELECT s.student_id, s.first_name, s.last_name, s.email AS student_email,
                   u.user_id, u.user_uid, u.email AS login_email, u.full_name
            FROM students s
            JOIN users u ON u.student_id = s.student_id
            WHERE s.record_status = 'Graduated'";
    $params = [];
    if ($onlyUserId !== null) { $sql .= ' AND u.user_id = ?'; $params[] = $onlyUserId; }
    $rows = q_all($sql, $params);
    $now = gmdate('Y-m-d H:i:s');

    foreach ($rows as $r) {
        $g = graduate_batch((int) $r['student_id']);
        if (!$g) { continue; }                      // no confirmed enrollment yet: nothing to show

        // the alumni profile (pending by default) that approval works on
        if (!q_val('SELECT 1 FROM alumni_profiles WHERE user_id = ?', [(int) $r['user_id']])) {
            q("INSERT INTO alumni_profiles (user_id, grad_year, program_id, career_status, job_title, company, industry, role, approval, created_at, updated_at)
               VALUES (?, ?, ?, NULL, '', '', '', 'alumni', 'pending', ?, ?)",
              [(int) $r['user_id'], batch_year($g['academic_year']), (int) $g['program_id'], $now, $now]);
        }

        // the copy in alumni_users (new rows start as pending; existing rows keep their approval)
        $name = trim($r['first_name'] . ' ' . $r['last_name']) ?: $r['full_name'];
        $r['user_uid'] = user_uid_for($r);
        $email = $r['login_email'] ?: ($r['student_email'] ?: '');
        q("INSERT INTO alumni_users (user_id, user_uid, student_id, email, full_name, program_name, academic_year, batch_year, approval, graduated_at, synced_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)
           ON DUPLICATE KEY UPDATE user_uid = VALUES(user_uid), email = VALUES(email), full_name = VALUES(full_name),
             program_name = VALUES(program_name), academic_year = VALUES(academic_year),
             batch_year = VALUES(batch_year), synced_at = VALUES(synced_at)",
          [(int) $r['user_id'], $r['user_uid'], (int) $r['student_id'], $email, $name,
           $g['program_name'], $g['academic_year'], batch_year($g['academic_year']), $now, $now, $now]);
    }

    // approval comes from alumni_profiles (the approve buttons write there)
    $mirror = "UPDATE alumni_users au JOIN alumni_profiles ap ON ap.user_id = au.user_id SET au.approval = ap.approval";
    if ($onlyUserId !== null) { q($mirror . ' WHERE au.user_id = ?', [$onlyUserId]); }
    else { q($mirror, []); }
}
/* ---- log in with email + password ---- */
route('POST', '/auth/login', function ($ctx) {
    $b = $ctx['body'];
    $email = norm_email(body_str($b, 'email'));
    $pw = body_str($b, 'password');
    rate_limit('login-ip:' . client_ip(), 40, 600);
    rate_limit('login:' . $email . ':' . client_ip(), 10, 600);

    // one users row can have an alumni password and/or the enrollment password
    $acct = q_one("SELECT u.user_id, u.user_uid, u.email, u.full_name, u.session_version, u.student_id,
                          c.password_hash AS alumni_hash, u.password_hash AS enroll_hash
                   FROM users u
                   LEFT JOIN user_auth_credentials c ON c.user_id = u.user_id AND c.credential_source = 'alumni'
                   WHERE u.email = ?", [$email]);
    $hash = $acct ? ($acct['alumni_hash'] ?? $acct['enroll_hash']) : dummy_hash();
    $ok = password_verify($pw, $hash) && $acct !== null;
    if (!$ok) {
        throw new HttpError(401, 'Wrong email or password.');
    }

    // email + password is for administrators only; students use their student number
    if (!is_admin_account((int) $acct['user_id'], (string) $acct['email'])) {
        throw new HttpError(403, 'Students must log in with their student number.');
    }
    return session_response($acct);
});
function is_admin_account(int $userId, string $email): bool
{
    return is_admin_email($email)
        || (bool) q_val("SELECT 1 FROM alumni_profiles WHERE user_id = ? AND role = 'admin'", [$userId]);
}
/* a student who is not graduated yet gets a PENDING profile for the admin to approve or decline */
function ensure_pending_profile(int $userId, int $studentId): void
{
    if (q_val('SELECT 1 FROM alumni_profiles WHERE user_id = ?', [$userId])) { return; }
    $e = q_one('SELECT e.program_id, ap.academic_year FROM enrollments e
                JOIN academic_periods ap ON ap.period_id = e.period_id
                WHERE e.student_id = ? ORDER BY ap.academic_year DESC, e.enrollment_id DESC LIMIT 1', [$studentId]);
    $programId = $e ? (int) $e['program_id'] : (int) q_val("SELECT program_id FROM programs WHERE program_code = 'OTHER'");
    if (!$programId) { throw new HttpError(403, 'You have no program on record. Please contact the registrar.'); }
    $now = gmdate('Y-m-d H:i:s');
    q("INSERT INTO alumni_profiles (user_id, grad_year, program_id, role, approval, created_at, updated_at)
       VALUES (?, ?, ?, 'alumni', 'pending', ?, ?)",
      [$userId, $e ? batch_year($e['academic_year']) : (int) gmdate('Y'), $programId, $now, $now]);
}
/* ---- log in with student number (graduates only) ---- */
route('POST', '/auth/student-login', function ($ctx) {
    $number = trim(body_str($ctx['body'], 'studentNumber'));
    rate_limit('student-ip:' . client_ip(), 20, 600);
    if ($number === '' || strlen($number) > 30) {
        throw new HttpError(400, 'Enter your student number.');
    }

    $s = q_one('SELECT student_id, record_status FROM students WHERE student_number = ?', [$number]);
    if (!$s) {
        throw new HttpError(401, 'Student number not found.');
    }


    $acct = q_one('SELECT user_id, user_uid, IFNULL(email, "") AS email, full_name, session_version, student_id, status
                   FROM users WHERE student_id = ? ORDER BY user_id LIMIT 1', [(int) $s['student_id']]);
    if (!$acct) {
        throw new HttpError(403, 'You are graduated, but you have no portal account yet. Please contact the registrar.');
    }
    if ($acct['status'] !== 'Active') {
        throw new HttpError(403, 'Your account is not active. Please contact the registrar.');
    }
    if (is_admin_account((int) $acct['user_id'], $acct['email'])) {
        throw new HttpError(403, 'Administrators must log in with email and password.');
    }

    $acct['user_uid'] = user_uid_for($acct);
    if ($s['record_status'] === 'Graduated') {
        sync_alumni_users((int) $acct['user_id']);
        ensure_graduate_profile($acct);
    } else {
        ensure_pending_profile((int) $acct['user_id'], (int) $acct['student_id']);
    }
    return session_response($acct);
});
/* ---- my profile ---- */

/* the fields the website may send for a profile, checked one by one */
function read_fields(array $body, bool $requireCore): array
{
    $bad = function ($m) { return new HttpError(400, $m); };
    $out = [];
    if (array_key_exists('name', $body)) {
        $v = isset($body['name']) && is_string($body['name']) ? trim($body['name']) : '';
        if (!is_str($v, 1, 80)) { throw $bad('Enter your full name.'); }
        $out['name'] = $v;
    }
    if (array_key_exists('phone', $body)) {
        $v = isset($body['phone']) && is_string($body['phone']) ? trim($body['phone']) : '';
        if ($v !== '' && !preg_match('/^\+639\d{9}$/', $v)) { throw $bad('Enter a valid mobile number, like +639171234567.'); }
        $out['phone'] = $v;
    }
    if (array_key_exists('year', $body)) {
        $v = $body['year'];
        if (!is_int($v) || $v < 1984 || $v > 2100) { throw $bad('Enter a graduation year from 1984 on.'); }
        $out['grad_year'] = $v;
    }
    if (array_key_exists('program', $body)) {
        $v = isset($body['program']) && is_string($body['program']) ? $body['program'] : '';
        $pid = q_val("SELECT program_id FROM programs WHERE program_name = ? AND status = 'Active'", [$v]);
        if (!$pid) { throw $bad('Choose a degree program from the list.'); }
        $out['program_id'] = (int) $pid;
    }
    if (array_key_exists('status', $body)) {
        $v = isset($body['status']) && is_string($body['status']) ? $body['status'] : '';
        if (!in_array($v, ['', 'Employed', 'Unemployed', 'Further Studies'], true)) { throw $bad('Choose a valid career status.'); }
        $out['career_status'] = $v === '' ? null : $v;
    }
    foreach (['job' => ['job_title', 100], 'company' => ['company', 100], 'industry' => ['industry', 60]] as $k => $def) {
        if (array_key_exists($k, $body)) {
            $v = isset($body[$k]) && is_string($body[$k]) ? trim($body[$k]) : '';
            if (!is_str($v, 0, $def[1])) { throw $bad('One of the fields is too long.'); }
            $out[$def[0]] = $v;
        }
    }
    if (array_key_exists('photo', $body)) {
        $v = isset($body['photo']) && is_string($body['photo']) ? $body['photo'] : '';
        if ($v !== '' && (strlen($v) > 80000 || strpos($v, 'data:image/jpeg;base64,') !== 0)) { throw $bad('That photo is not valid or too large.'); }
        $out['photo'] = $v === '' ? null : $v;
    }
    if ($requireCore) {
        foreach (['name', 'grad_year', 'program_id'] as $k) {
            if (!array_key_exists($k, $out)) { throw $bad('Please fill in your name, graduation year and degree program.'); }
        }
    }
    return $out;
}

/* name and phone live in the shared users row */
function save_identity(int $uid, array $f): void
{
    $sets = []; $vals = [];
    if (array_key_exists('name', $f))  { $sets[] = 'full_name = ?';    $vals[] = $f['name']; }
    if (array_key_exists('phone', $f)) { $sets[] = 'contact_phone = ?'; $vals[] = $f['phone'] !== '' ? $f['phone'] : null; }
    if (!$sets) { return; }
    $vals[] = $uid;
    q('UPDATE users SET ' . implode(', ', $sets) . ' WHERE user_id = ?', $vals);
}

/* the photo lives in the shared user_profiles table ($photo is a data: address, or null to remove it) */
function save_photo(int $uid, ?string $photo): void
{
    $blob = null; $mime = null;
    if ($photo !== null && $photo !== '') {
        $comma = strpos($photo, ',');
        $bin = base64_decode(substr($photo, $comma + 1), true);
        if ($bin === false) { throw new HttpError(400, 'That photo is not valid.'); }
        $blob = $bin; $mime = 'image/jpeg';
    }
    q('INSERT INTO user_profiles (user_id, profile_photo, profile_photo_mime) VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE profile_photo = VALUES(profile_photo), profile_photo_mime = VALUES(profile_photo_mime)',
      [$uid, $blob, $mime]);
}

/* an administrator never has to fill in the "Complete your profile" form: make the profile row for them */

function ensure_admin_profile(int $uid): void
{
    if (q_val('SELECT 1 FROM alumni_profiles WHERE user_id = ?', [$uid])) { return; }
    $pid = q_val("SELECT program_id FROM programs WHERE status = 'Active' ORDER BY program_id LIMIT 1");
    if (!$pid) { $pid = q_val('SELECT program_id FROM programs ORDER BY program_id LIMIT 1'); }
    if (!$pid) { return; }
    $now = gmdate('Y-m-d H:i:s');
    q("INSERT INTO alumni_profiles (user_id, grad_year, program_id, career_status, job_title, company, industry, role, approval, created_at, updated_at)
       VALUES (?, ?, ?, NULL, '', '', '', 'admin', 'approved', ?, ?)",
      [$uid, (int) gmdate('Y'), (int) $pid, $now, $now]);
}
route('GET', '/me', function ($ctx) {
    $a = authenticate();
    $row = $a['row'];
    if (!$row && $a['isAdmin']) {
        ensure_admin_profile((int) $a['account']['id']);
        $row = q_one(user_select() . ' WHERE u.user_id = ?', [(int) $a['account']['id']]);
    }
    if ($row && is_admin_email($a['account']['email']) && ($row['role'] !== 'admin' || $row['approval'] !== 'approved')) {
        q("UPDATE alumni_profiles SET role = 'admin', approval = 'approved' WHERE user_id = ?", [(int) $row['pk']]);
        $row = q_one(user_select() . ' WHERE u.user_id = ?', [(int) $row['pk']]);
    }
    return ['isAdmin' => $a['isAdmin'], 'profile' => $row ? my_profile_out($row, $a['isAdmin']) : null];
});

/* first-time profile ("Complete your profile") */
route('POST', '/me', function ($ctx) {
    $a = authenticate();
    if ($a['row']) { throw new HttpError(409, 'You already have a profile.'); }
    $f = read_fields($ctx['body'], true);
    $isAdmin = $a['isAdmin'];
    $uid = (int) $a['account']['id'];
    $now = gmdate('Y-m-d H:i:s');
    try {
        run_tx(function () use ($f, $uid, $isAdmin, $now) {
            save_identity($uid, $f);
            q('INSERT INTO alumni_profiles (user_id, grad_year, program_id, career_status, job_title, company, industry,
                                            role, approval, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
              [$uid, $f['grad_year'], $f['program_id'],
               isset($f['career_status']) ? $f['career_status'] : null,
               isset($f['job_title']) ? $f['job_title'] : '',
               isset($f['company']) ? $f['company'] : '',
               isset($f['industry']) ? $f['industry'] : '',
               $isAdmin ? 'admin' : 'alumni', $isAdmin ? 'approved' : 'pending', $now, $now]);
            if (array_key_exists('photo', $f)) { save_photo($uid, $f['photo']); }
        });
    } catch (PDOException $e) {
        if (is_duplicate($e)) { throw new HttpError(409, 'You already have a profile.'); }
        throw $e;
    }
    $row = q_one(user_select() . ' WHERE u.user_id = ?', [$uid]);
    json_out(['isAdmin' => $isAdmin, 'profile' => my_profile_out($row, $isAdmin)], 201);
});

route('PATCH', '/me', function ($ctx) {
    $a = authenticate();
    need_profile($a);
    if (!$a['isAdmin'] && $a['row']['approval'] !== 'approved') {
        throw new HttpError(403, 'You can edit your profile after an admin approves your account.');
    }
    $f = read_fields($ctx['body'], false);
    $uid = (int) $a['row']['pk'];
    if ($f) {
        run_tx(function () use ($f, $uid) {
            save_identity($uid, $f);
            $sets = []; $vals = [];
            foreach (['grad_year', 'program_id', 'career_status', 'job_title', 'company', 'industry'] as $col) {
                if (array_key_exists($col, $f)) { $sets[] = $col . ' = ?'; $vals[] = $f[$col]; }   // column names come from this list, never from the user
            }
            if ($sets) {
                $vals[] = gmdate('Y-m-d H:i:s');
                $vals[] = $uid;
                q('UPDATE alumni_profiles SET ' . implode(', ', $sets) . ', updated_at = ? WHERE user_id = ?', $vals);
            }
                        if (array_diff(array_keys($f), ['photo'])) {      // any change except the photo counts as updating the profile
                q('UPDATE alumni_profiles SET profile_updated_at = ? WHERE user_id = ?', [gmdate('Y-m-d H:i:s'), $uid]);
            }
            if (array_key_exists('photo', $f)) { save_photo($uid, $f['photo']); }
        });
    }
    $row = q_one(user_select() . ' WHERE u.user_id = ?', [$uid]);
    return ['isAdmin' => $a['isAdmin'], 'profile' => my_profile_out($row, $a['isAdmin'])];
});
