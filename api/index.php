<?php
/* Front door of the API: every address like /api/... ends up here (see the .htaccess file). */
require __DIR__ . '/../app/bootstrap.php';


/* ---- health check: open /api/health to see if the server is set up correctly ---- */
route('GET', '/health', function ($ctx) {
    if (!cfg('debug', false)) { return ['ok' => true]; }     // on the real site only "ok"

    $c = [];
    $c['php_version'] = PHP_VERSION;
    $c['php_ok'] = version_compare(PHP_VERSION, '7.4.0', '>=');
    foreach (['pdo_mysql', 'openssl', 'json', 'curl', 'mbstring'] as $ext) { $c['ext_' . $ext] = extension_loaded($ext); }
    $c['allow_url_fopen'] = (bool) ini_get('allow_url_fopen');
    $c['logs_writable'] = is_writable(APP_DIR . '/logs');
    $c['cache_writable'] = is_dir(APP_DIR . '/cache') && is_writable(APP_DIR . '/cache');
    $c['auth_header_seen'] = auth_header_raw() !== '';        // send a request with an Authorization header to check this

    try { secret(); $c['secret_ok'] = true; } catch (Throwable $e) { $c['secret_ok'] = false; $c['secret_problem'] = $e->getMessage(); }

    try {
        $t = sign_token(['uid' => 'health-test'], 60);
        $v = verify_token($t);
        $c['token_ok'] = is_array($v) && $v['uid'] === 'health-test' && verify_token($t . 'x') === null;
    } catch (Throwable $e) { $c['token_ok'] = false; }

    /* the shared ADFC tables the alumni portal uses, plus the alumni-only tables */
    $expected = ['users', 'user_auth_credentials', 'user_source_accounts', 'user_profiles', 'programs', 'activity_logs',
                 'alumni_profiles', 'alumni_work_history', 'alumni_board_posts', 'alumni_board_likes',
                 'alumni_board_comments', 'alumni_board_post_edits', 'alumni_board_comment_edits',
                 'alumni_notifications', 'alumni_rate_limits'];
    try {
        $c['db_name'] = q_val('SELECT DATABASE()');
        $have = db()->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN);
        $c['tables_missing'] = array_values(array_diff($expected, $have));
        $c['tables_ok'] = count($c['tables_missing']) === 0;
        $c['programs'] = (int) q_val("SELECT COUNT(*) FROM programs WHERE status = 'Active'");
        $c['eteeap_program'] = (int) q_val("SELECT COUNT(*) FROM programs WHERE program_name = 'ETEEAP'") === 1;
        $c['db_clock_ok'] = abs(strtotime(q_val('SELECT NOW()') . ' UTC') - time()) < 10;
        $c['session_version_column'] = count(q_all("SHOW COLUMNS FROM users LIKE 'session_version'")) === 1;   // the login-version column the tokens check
        $c['db_connected'] = true;
    } catch (Throwable $e) {
        $c['db_connected'] = false; $c['tables_ok'] = false; $c['db_problem'] = $e->getMessage();
    }

    try { rate_limit('health:' . uniqid('', true), 1000, 60); $c['rate_limit_ok'] = true; }
    catch (Throwable $e) { $c['rate_limit_ok'] = false; }

    $must = ['php_ok', 'ext_pdo_mysql', 'ext_openssl', 'ext_json', 'logs_writable', 'secret_ok', 'token_ok',
             'db_connected', 'tables_ok', 'db_clock_ok', 'rate_limit_ok', 'session_version_column'];
    $ok = true;
    foreach ($must as $k) { if (empty($c[$k])) { $ok = false; } }
    return ['ok' => $ok, 'checks' => $c];
});

require APP_DIR . '/auth.php';
require APP_DIR . '/routes_accounts.php';
require APP_DIR . '/routes_members.php';
require APP_DIR . '/routes_admin.php';
require APP_DIR . '/routes_work.php';
require APP_DIR . '/routes_room.php';
require APP_DIR . '/routes_boards.php';
require APP_DIR . '/routes_support.php';
require APP_DIR . '/routes_pins.php';
require APP_DIR . '/routes_chat_read.php';
require APP_DIR . '/routes_privacy.php';
require APP_DIR . '/routes_events.php';
require APP_DIR . '/routes_chat.php';
/* Stage 5 (ready for the real host) changes settings and headers; no new route files are planned. */

dispatch();
