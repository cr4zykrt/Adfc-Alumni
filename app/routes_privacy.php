<?php
/* Data privacy: consent to the Data Privacy Notice, "show my details in the directory", and the rules for what other members see. */

const PRIVACY_VERSION = '1.0';      // raise this (e.g. '1.1') when the notice changes and members must agree again

function ensure_privacy_schema(): void
{
    static $done = false;
    if ($done) { return; }
    $done = true;
    $dbKey = defined('DB_NAME') ? (defined('DB_HOST') ? DB_HOST : '') . '|' . DB_NAME : (string) q_val('SELECT DATABASE()');
    $flag = APP_DIR . '/cache/privacy_schema_' . md5($dbKey) . '.ok';   // one flag per database, so a copied project re-checks the new database
    if (is_file($flag)) { return; }
    try {
        if (!q_all("SHOW COLUMNS FROM alumni_profiles LIKE 'consent_at'")) {
            q("ALTER TABLE alumni_profiles
                 ADD COLUMN consent_at datetime DEFAULT NULL,
                 ADD COLUMN consent_version varchar(20) DEFAULT NULL,
                 ADD COLUMN show_details tinyint(1) NOT NULL DEFAULT 0");
        }
        if (!q_all("SHOW COLUMNS FROM alumni_profiles LIKE 'profile_updated_at'")) {
            q("ALTER TABLE alumni_profiles ADD COLUMN profile_updated_at datetime DEFAULT NULL");
        }
        q("CREATE TABLE IF NOT EXISTS alumni_consent_log (
             id int(10) UNSIGNED NOT NULL AUTO_INCREMENT,
             user_id int(10) UNSIGNED NOT NULL,
             action varchar(20) NOT NULL,
             version varchar(20) NOT NULL,
             show_details tinyint(1) NOT NULL DEFAULT 0,
             ip_address varchar(45) DEFAULT NULL,
             created_at datetime NOT NULL,
             PRIMARY KEY (id),
             KEY ix_consent_user (user_id, created_at)
           ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
        @file_put_contents($flag, gmdate('c'));
    } catch (Throwable $e) {
        app_log('privacy schema: ' . $e->getMessage());
        throw new HttpError(500, 'The privacy settings need a database update. Ask the administrator to import privacy_consent_migration.sql.');
    }
}

/* has this member agreed to the CURRENT notice? Admins are not asked. */
function consent_required(array $a): bool
{
    if ($a['isAdmin']) { return false; }
    $r = $a['row'];
    return !$r || empty($r['consent_at']) || (string) $r['consent_version'] !== PRIVACY_VERSION;
}

/* my own profile (for /me): the normal profile plus the privacy state */
function my_profile_out(array $row, bool $isAdmin): array
{
    $p = to_profile($row);
    $p['consentRequired'] = !$isAdmin && (empty($row['consent_at']) || (string) $row['consent_version'] !== PRIVACY_VERSION);
    return $p;
}

/* what ANOTHER member may see. Admins see everything. */
function to_directory_profile(array $r, bool $isAdmin): array
{
    $p = to_profile($r);
    if ($isAdmin) { $p['recordStatus'] = (string) ($r['record_status'] ?? ''); return $p; }
    $p['email'] = ''; $p['phone'] = '';
    $p['detailsHidden'] = empty($r['show_details']);
    if ($p['detailsHidden']) { $p['status'] = ''; $p['job'] = ''; $p['company'] = ''; $p['industry'] = ''; }
    unset($p['consentAt'], $p['consentVersion'], $p['showDetails'], $p['freshAt']);
    return $p;
}

function log_consent(int $pk, string $action, bool $show): void
{
    q('INSERT INTO alumni_consent_log (user_id, action, version, show_details, ip_address, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [$pk, $action, PRIVACY_VERSION, $show ? 1 : 0, client_ip(), gmdate('Y-m-d H:i:s')]);
}

function read_bool(array $b, string $key): bool { return isset($b[$key]) && $b[$key] === true; }

route('POST', '/me/consent', function ($ctx) {
    $a = authenticate(); need_profile($a);
    if (!read_bool($ctx['body'], 'agree')) { throw new HttpError(400, 'You need to agree to the Data Privacy Notice to continue.'); }
    $show = read_bool($ctx['body'], 'showDetails');
    $pk = (int) $a['row']['pk'];
    run_tx(function () use ($pk, $show) {
        q('UPDATE alumni_profiles SET consent_at = ?, consent_version = ?, show_details = ? WHERE user_id = ?',
          [gmdate('Y-m-d H:i:s'), PRIVACY_VERSION, $show ? 1 : 0, $pk]);
        log_consent($pk, 'accepted', $show);
    });
    $row = q_one(user_select() . ' WHERE u.user_id = ?', [$pk]);
    return ['isAdmin' => $a['isAdmin'], 'profile' => my_profile_out($row, $a['isAdmin'])];
});

route('PATCH', '/me/privacy', function ($ctx) {
    $a = authenticate(); need_profile($a);
    if (!array_key_exists('showDetails', $ctx['body']) || !is_bool($ctx['body']['showDetails'])) { throw new HttpError(400, 'Invalid choice.'); }
    $show = $ctx['body']['showDetails'];
    $pk = (int) $a['row']['pk'];
    q('UPDATE alumni_profiles SET show_details = ? WHERE user_id = ?', [$show ? 1 : 0, $pk]);
    log_consent($pk, 'visibility', $show);
    $row = q_one(user_select() . ' WHERE u.user_id = ?', [$pk]);
    return ['isAdmin' => $a['isAdmin'], 'profile' => my_profile_out($row, $a['isAdmin'])];
});

/* anonymous figures for the Overview and Tracer Hub charts (no name, id or photo) */
route('GET', '/alumni/stats', function ($ctx) {
    $a = authenticate();
    need_member($a);
    $rows = q_all("SELECT p.grad_year AS year, pr.program_name AS program, p.career_status AS status, p.industry
                   FROM alumni_profiles p JOIN programs pr ON pr.program_id = p.program_id
                   WHERE p.approval = 'approved' AND p.role <> 'admin'");
    return array_map(function ($r) {
        return ['year' => (int) $r['year'], 'program' => $r['program'], 'status' => $r['status'] ?: '', 'industry' => $r['industry'] ?: ''];
    }, $rows);
});

/* "My profile is still correct": counts as an update for the 12-month banner */
route('POST', '/me/confirm', function ($ctx) {
    $a = authenticate(); need_profile($a);
    $pk = (int) $a['row']['pk'];
    q('UPDATE alumni_profiles SET profile_updated_at = ? WHERE user_id = ?', [gmdate('Y-m-d H:i:s'), $pk]);
    $row = q_one(user_select() . ' WHERE u.user_id = ?', [$pk]);
    return ['isAdmin' => $a['isAdmin'], 'profile' => my_profile_out($row, $a['isAdmin'])];
});