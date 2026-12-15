<?php
/* Shared login helpers: who is calling the API, are they an admin or an approved member, and how a profile looks to the website.

   Where the data lives (one copy of each person, shared with the rest of ADFC OneCampus):
     users                    name, email, public id (user_uid), contact phone, sign-in session version
     user_auth_credentials    how they sign in (email + password)
     user_profiles            profile photo
     programs                 degree programs (shared list)
     alumni_profiles          alumni details: grad year, program, job, approval, role, last seen
   In the alumni code, "pk" always means users.user_id. */

const SESSION_DAYS   = 14;     // how long a login stays valid in the browser

function slen(string $s): int { return function_exists('mb_strlen') ? mb_strlen($s, 'UTF-8') : strlen($s); }
function ssub(string $s, int $n): string { return function_exists('mb_substr') ? mb_substr($s, 0, $n, 'UTF-8') : substr($s, 0, $n); }
function is_str($v, int $min, int $max): bool { return is_string($v) && slen($v) >= $min && slen($v) <= $max; }

/* DATETIME text (UTC) -> milliseconds, the way the website expects it */
function ms($v): int
{
    if (!$v) { return (int) (microtime(true) * 1000); }
    $t = strtotime((string) $v . ' UTC');
    return $t === false ? (int) (microtime(true) * 1000) : $t * 1000;
}

function is_admin_email(string $email): bool
{
    $list = cfg('admin_emails', []);
    foreach ((is_array($list) ? $list : []) as $a) { if (strtolower(trim((string) $a)) === strtolower($email)) { return true; } }
    /* also: an Active row in the alumni_admins table makes the account an administrator (works on every server) */
    try {
        return (bool) q_val("SELECT 1 FROM alumni_admins WHERE email = ? AND status = 'Active'", [strtolower(trim($email))]);
    } catch (Throwable $e) {
        return false;   // table missing: only the config list counts
    }
}

/* one member = users + alumni_profiles + programs + user_profiles (photo). Use it with a WHERE on u.user_id or u.user_uid. */
function user_select(): string
{
    return "SELECT u.user_id AS pk, u.user_uid AS uid, u.email, u.full_name AS name, u.contact_phone AS phone,
                   p.grad_year, pr.program_name AS program, p.career_status, p.job_title, p.company, p.industry,
                   up.profile_photo, up.profile_photo_mime, p.role, p.approval, p.created_at,
                   p.consent_at, p.consent_version, p.show_details, p.profile_updated_at,
                   (SELECT s.record_status FROM students s WHERE s.student_id = u.student_id) AS record_status
            FROM alumni_profiles p
            JOIN users u ON u.user_id = p.user_id
            JOIN programs pr ON pr.program_id = p.program_id
            LEFT JOIN user_profiles up ON up.user_id = u.user_id";
}

/* the photo as the website wants it: a data: address (empty when there is no photo) */
function photo_data_url($blob, $mime): string
{
    if ($blob === null || $blob === '') { return ''; }
    return 'data:' . ($mime ? $mime : 'image/jpeg') . ';base64,' . base64_encode((string) $blob);
}

/* a database row -> the profile object the website uses */
function to_profile(array $r): array
{
    return [
        'id' => $r['uid'], 'name' => $r['name'], 'email' => $r['email'] ?: '', 'phone' => $r['phone'] ?: '',
        'year' => (int) $r['grad_year'], 'program' => $r['program'], 'status' => $r['career_status'] ?: '',
        'job' => $r['job_title'] ?: '', 'company' => $r['company'] ?: '', 'industry' => $r['industry'] ?: '',
        'photo' => photo_data_url(isset($r['profile_photo']) ? $r['profile_photo'] : null,
                                  isset($r['profile_photo_mime']) ? $r['profile_photo_mime'] : null),
        'approval' => $r['approval'], 'createdAt' => ms($r['created_at']),
                'consentAt' => empty($r['consent_at']) ? 0 : ms($r['consent_at']), 'consentVersion' => (string) ($r['consent_version'] ?? ''),
        'showDetails' => !empty($r['show_details']),
                'freshAt' => ms(!empty($r['profile_updated_at']) ? $r['profile_updated_at'] : $r['created_at']),
    ];
}

/* Who is calling? Reads the login token and returns ['account' => ..., 'row' => profile row or null, 'isAdmin' => bool].
   Throws 401 when there is no valid login. The token stays valid only while users.session_version still matches it. */
function authenticate(): array
{
    static $cached = null;
    if ($cached !== null) { return $cached; }
    ensure_privacy_schema();
    $tok = bearer_token();
    if ($tok === null) { throw new HttpError(401, 'Please sign in.'); }
    $claims = verify_token($tok);
    if (!$claims || empty($claims['uid'])) { throw new HttpError(401, 'Your login could not be verified. Please log in again.'); }

    $acct = q_one('SELECT user_id AS id, user_uid AS uid, IFNULL(email, "") AS email, full_name AS name, session_version AS token_version
                   FROM users WHERE user_uid = ?', [(string) $claims['uid']]);
    $ver = isset($claims['v']) ? (int) $claims['v'] : 0;
    if (!$acct || (int) $acct['token_version'] !== $ver) {
        throw new HttpError(401, 'Your session has ended. Please log in again.');
    }

    $row = q_one(user_select() . ' WHERE u.user_id = ?', [(int) $acct['id']]);
    if ($row) {   // "online" status: remember when they were last seen (at most every 20 seconds)
        q('UPDATE alumni_profiles SET last_seen = ? WHERE user_id = ? AND (last_seen IS NULL OR last_seen < ?)',
          [gmdate('Y-m-d H:i:s'), (int) $row['pk'], gmdate('Y-m-d H:i:s', time() - 20)]);
    }
    $isAdmin = is_admin_email($acct['email']) || ($row && $row['role'] === 'admin');
    return $cached = ['account' => $acct, 'row' => $row, 'isAdmin' => (bool) $isAdmin];
}

function need_admin(array $a): void { if (!$a['isAdmin']) { throw new HttpError(403, 'Admins only.'); } }

function need_member(array $a): void
{
    if (!$a['isAdmin'] && !($a['row'] && $a['row']['approval'] === 'approved')) {
        throw new HttpError(403, 'Your account is not approved yet.');
    }
    if (consent_required($a)) { throw new HttpError(403, 'Please read and accept the Data Privacy Notice first.'); }
}

function need_profile(array $a): void { if (!$a['row']) { throw new HttpError(403, 'Create your alumni profile first.'); } }
