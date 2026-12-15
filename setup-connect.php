<?php
/*
  DATABASE SETUP PAGE (browser form, like the billing system's "Server connection" page).
  Enter the server IP, MySQL user and password here. The page first tests the login,
  and only then writes app/connect.php. Nothing is written when the test fails.

  Only the server PC itself may use this page (localhost or the server's own IP).
  Delete this file after setup if you will not need it again.
*/

/* ---- only the server PC may use this page ---- */
$remote = isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : '';
$server = isset($_SERVER['SERVER_ADDR']) ? $_SERVER['SERVER_ADDR'] : '';
$isLocal = in_array($remote, ['127.0.0.1', '::1'], true) || ($remote !== '' && $remote === $server);
if (!$isLocal) {
    http_response_code(403);
    echo 'This setup page can only be used on the server PC.';
    exit;
}

$target = __DIR__ . '/app/connect.php';

/* read the current values from connect.php (text only; the file is not run here) */
$current = ['host' => '127.0.0.1', 'port' => 3306, 'name' => 'adfc_onecampus', 'user' => 'root'];
if (is_file($target)) {
    $text = (string) file_get_contents($target);
    foreach (['host' => 'DB_HOST', 'port' => 'DB_PORT', 'name' => 'DB_NAME', 'user' => 'DB_USER'] as $key => $const) {
        if (preg_match("/const\s+$const\s*=\s*'?([^';]*)'?\s*;/", $text, $m)) { $current[$key] = trim($m[1]); }
    }
}

function h($v): string { return htmlspecialchars((string) $v, ENT_QUOTES, 'UTF-8'); }

$message = '';
$isError = false;
$saved = false;
$form = $current;

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $form = [
        'host' => trim(isset($_POST['host']) ? $_POST['host'] : ''),
        'port' => (int) (isset($_POST['port']) ? $_POST['port'] : 3306),
        'name' => trim(isset($_POST['name']) ? $_POST['name'] : ''),
        'user' => trim(isset($_POST['user']) ? $_POST['user'] : ''),
    ];
    $pass = isset($_POST['pass']) ? (string) $_POST['pass'] : '';

    if (!preg_match('/^[A-Za-z0-9.\-]+$/', $form['host'])) {
        $message = 'Enter the server IP address, for example 127.0.0.1 or 192.168.1.3.'; $isError = true;
    } elseif ($form['port'] < 1 || $form['port'] > 65535) {
        $message = 'The port must be a number from 1 to 65535.'; $isError = true;
    } elseif (!preg_match('/^\w+$/', $form['name'])) {
        $message = 'The database name can only contain letters, numbers and underscores.'; $isError = true;
    } elseif ($form['user'] === '') {
        $message = 'Enter the MySQL user name.'; $isError = true;
    } else {
        /* 1) test the login before saving anything */
        try {
            $dsn = 'mysql:host=' . $form['host'] . ';port=' . $form['port'] . ';dbname=' . $form['name'] . ';charset=utf8mb4';
            $pdo = new PDO($dsn, $form['user'], $pass, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 5]);
            $hasUsers = (bool) $pdo->query("SHOW TABLES LIKE 'users'")->fetch();
            if (!$hasUsers) {
                $message = 'Connected, but the table "users" was not found in ' . $form['name'] . '. Import adfc_onecampus_alumni_merge.sql first.';
                $isError = true;
            }
        } catch (PDOException $e) {
            $message = 'Could not connect: ' . $e->getMessage();
            $isError = true;
        }

        /* 2) the login works: write app/connect.php */
        if (!$isError) {
            $content = build_connect_file($form['host'], $form['port'], $form['name'], $form['user'], $pass);
            if (is_file($target)) { @copy($target, $target . '.bak'); }   // keep the old file as a backup
            if (@file_put_contents($target, $content, LOCK_EX) === false) {
                $message = 'The connection works, but app/connect.php could not be written. Check that the folder is not read-only.';
                $isError = true;
            } else {
                $saved = true;
                $message = 'Saved. The connection works and app/connect.php was updated.';
            }
        }
    }
}

/* the file that the rest of the alumni system reads (same layout as the sample) */
function build_connect_file(string $host, int $port, string $name, string $user, string $pass): string
{
    $q = function ($v) { return var_export($v, true); };
    return "<?php\n"
        . "/*\n  DATABASE CONNECTION: the ONE place that holds the database login.\n"
        . "  Written by setup-connect.php. You can also edit these values by hand.\n*/\n\n"
        . "const DB_HOST = " . $q($host) . ";\n"
        . "const DB_PORT = " . $port . ";\n"
        . "const DB_NAME = " . $q($name) . ";\n"
        . "const DB_USER = " . $q($user) . ";\n"
        . "const DB_PASS = " . $q($pass) . ";\n\n"
        . "/* Opens the connection and returns it. Throws PDOException when the server cannot be reached or the login is wrong. */\n"
        . "function connect_database(): PDO\n{\n"
        . "    \$dsn = 'mysql:host=' . DB_HOST . ';port=' . (int) DB_PORT . ';dbname=' . DB_NAME . ';charset=utf8mb4';\n"
        . "    return new PDO(\$dsn, DB_USER, DB_PASS, [\n"
        . "        PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,\n"
        . "        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,\n"
        . "        PDO::ATTR_EMULATE_PREPARES   => false,\n"
        . "        PDO::MYSQL_ATTR_INIT_COMMAND => \"SET time_zone = '+00:00'\",\n"
        . "        PDO::ATTR_TIMEOUT            => 5,\n"
        . "    ]);\n}\n";
}
?>
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Alumni database connection</title>
<style>
  body { font-family: Arial, Helvetica, sans-serif; background: #0d1020; color: #e6ebff; margin: 0; padding: 32px 16px; }
  .card { max-width: 420px; margin: 0 auto; background: #161b33; border: 1px solid #2a3158; border-radius: 12px; padding: 24px; }
  h1 { font-size: 22px; margin: 0 0 6px; text-align: center; }
  p.sub { color: #9aa6d6; text-align: center; margin: 0 0 20px; font-size: 14px; }
  label { display: block; font-size: 13px; color: #9aa6d6; margin: 14px 0 6px; }
  input { width: 100%; box-sizing: border-box; padding: 10px; border-radius: 8px; border: 1px solid #3a4478; background: #0d1020; color: #e6ebff; font-size: 15px; }
  button { margin-top: 20px; width: 100%; padding: 12px; border: 0; border-radius: 8px; background: #4f5bd5; color: #fff; font-size: 16px; cursor: pointer; }
  .msg { margin: 0 0 16px; padding: 12px; border-radius: 8px; font-size: 14px; }
  .ok { background: #123b2a; border: 1px solid #1f7a52; }
  .err { background: #3b1620; border: 1px solid #8a2e42; }
  .hint { color: #9aa6d6; font-size: 13px; margin-top: 14px; line-height: 1.5; }
  a { color: #9fb0ff; }
</style>
</head>
<body>
<div class="card">
  <h1>Database connection</h1>
  <p class="sub">Choose which database server the alumni portal uses.</p>

  <?php if ($message !== ''): ?>
    <div class="msg <?php echo $isError ? 'err' : 'ok'; ?>"><?php echo h($message); ?></div>
  <?php endif; ?>

  <?php if ($saved): ?>
    <p class="hint">Next, open <a href="api/health">api/health</a> to check the setup. Delete this setup page when you are done.</p>
  <?php else: ?>
  <form method="post" action="">
    <label for="host">Server IP address</label>
    <input id="host" name="host" value="<?php echo h($form['host']); ?>" required>

    <label for="port">Port</label>
    <input id="port" name="port" value="<?php echo h($form['port']); ?>" required>

    <label for="name">Database name</label>
    <input id="name" name="name" value="<?php echo h($form['name']); ?>" required>

    <label for="user">MySQL user</label>
    <input id="user" name="user" value="<?php echo h($form['user']); ?>" required>

    <label for="pass">Password</label>
    <input id="pass" name="pass" type="password" placeholder="leave empty if the user has no password">

    <button type="submit">Connect</button>
  </form>
  <p class="hint">On the server PC itself, use IP 127.0.0.1, port 3306, database adfc_onecampus, user root and an empty password (XAMPP defaults). If you created a dedicated MySQL user for this system, use that user and its password.</p>
  <?php endif; ?>
</div>
</body>
</html>
