<?php
/* Loads everything the API needs. Included first by api/index.php. */

define('APP_DIR', __DIR__);
define('ROOT_DIR', dirname(__DIR__));

date_default_timezone_set('UTC');           // everything is stored in UTC; the browser shows local time
error_reporting(E_ALL);
ini_set('display_errors', '0');             // never show PHP errors to visitors
ini_set('log_errors', '1');
if (!is_dir(APP_DIR . '/logs')) { @mkdir(APP_DIR . '/logs', 0755, true); }
ini_set('error_log', APP_DIR . '/logs/error.log');

function app_log(string $msg): void
{
    @error_log('[' . gmdate('Y-m-d H:i:s') . '] ' . $msg . "\n", 3, APP_DIR . '/logs/error.log');
}

require APP_DIR . '/http.php';

set_exception_handler(function ($e) {
    if ($e instanceof HttpError) {
        json_out(['error' => $e->getMessage()], $e->status);
    }
    app_log(get_class($e) . ': ' . $e->getMessage() . ' in ' . $e->getFile() . ':' . $e->getLine());
    $out = ['error' => 'Something went wrong on the server. Please try again.'];
    if (cfg('debug', false)) { $out['detail'] = $e->getMessage(); }
    json_out($out, 500);
});

register_shutdown_function(function () {
    $err = error_get_last();
    if ($err && in_array($err['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR], true)) {
        app_log('FATAL: ' . $err['message'] . ' in ' . $err['file'] . ':' . $err['line']);
        if (!headers_sent()) {
            http_response_code(500);
            header('Content-Type: application/json; charset=utf-8');
            echo '{"error":"Something went wrong on the server. Please try again."}';
        }
    }
});

/* settings from config.php: cfg('debug', false), cfg('mail.driver'), ... (the database login is in connect.php) */
function cfg(string $key, $default = null)
{
    $v = isset($GLOBALS['CONFIG']) ? $GLOBALS['CONFIG'] : [];
    foreach (explode('.', $key) as $part) {
        if (!is_array($v) || !array_key_exists($part, $v)) { return $default; }
        $v = $v[$part];
    }
    return $v;
}

$configFile = APP_DIR . '/config.php';
/* on your own computer, use config.local.php if it exists, so config.php can stay the live-site one */
$__h = $_SERVER['HTTP_HOST'] ?? '';
if (preg_match('/^(localhost|127\.0\.0\.1)(:\d+)?$/', $__h) && is_file(APP_DIR . '/config.local.php')) {
    $configFile = APP_DIR . '/config.local.php';
}
if (!is_file($configFile)) {
    json_out(['error' => 'Setup needed: copy app/config.sample.php to app/config.php and fill it in.'], 500);
}
$GLOBALS['CONFIG'] = require $configFile;

require APP_DIR . '/db.php';
require APP_DIR . '/security.php';
