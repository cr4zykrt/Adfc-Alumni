<?php
/* Live chat support. The chat messages themselves live in Google Firebase (the free web host does not allow live chat),
   so this file only does two things:
     GET  /room/pass       - hands an approved member (or admin) a Firebase sign-in pass
     POST /admin/room-log  - writes "an admin deleted a chat message" into the activity log
   It also holds two small helpers the discussion boards use. */

/* ":id" parts of the address must be plain numbers */
function num_id($v): int
{
    $v = (string) $v;
    if ($v === '' || !ctype_digit($v) || strlen($v) > 18) { throw new HttpError(404, 'Not found.'); }
    return (int) $v;
}

/* a rate limit with a friendlier message (stops spam and runaway scripts) */
function flood_guard(string $key, int $max, int $windowSeconds, string $message): void
{
    try { rate_limit($key, $max, $windowSeconds); }
    catch (HttpError $e) { if ($e->status === 429) { throw new HttpError(429, $message); } throw $e; }
}

/* A Firebase "custom token": a small signed ticket that says who the person is and what they may do.
   Signed with the service-account key from app/config.php (never sent to the browser). Valid for one hour. */
function firebase_custom_token(string $uid, array $claims): string
{
    $email = (string) cfg('firebase.client_email', '');
    $key = str_replace('\n', "\n", (string) cfg('firebase.private_key', ''));      // config.php holds the key with literal \n marks
    if ($email === '' || strpos($key, 'BEGIN PRIVATE KEY') === false) {
        throw new HttpError(500, 'The live chat is not set up yet (the firebase key is missing in app/config.php).');
    }
    $now = time();
    $header = ['alg' => 'RS256', 'typ' => 'JWT'];
    $payload = [
        'iss' => $email,
        'sub' => $email,
        'aud' => 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
        'iat' => $now,
        'exp' => $now + 3600,
        'uid' => $uid,
        'claims' => $claims,
    ];
    $input = b64url_encode(json_encode($header)) . '.' . b64url_encode(json_encode($payload, JSON_UNESCAPED_SLASHES));
    $pk = openssl_pkey_get_private($key);
    if (!$pk) {
        app_log('Firebase key could not be read: ' . openssl_error_string());
        throw new HttpError(500, 'The live chat key in app/config.php is not valid.');
    }
    $sig = '';
    if (!openssl_sign($input, $sig, $pk, OPENSSL_ALGO_SHA256)) {
        app_log('Firebase pass could not be signed: ' . openssl_error_string());
        throw new HttpError(500, 'Could not create the live chat pass.');
    }
    return $input . '.' . b64url_encode($sig);
}

/* only approved members and admins get a pass; a declined or pending member gets a 403 here */
route('GET', '/room/pass', function ($ctx) {
    $a = authenticate();
    need_member($a);
    flood_guard('roompass:' . $a['account']['uid'], 120, 3600, 'Too many requests. Please wait a little.');
    $name = $a['row'] ? (string) $a['row']['name'] : (string) $a['account']['name'];
    $token = firebase_custom_token((string) $a['account']['uid'],
        ['approved' => true, 'admin' => (bool) $a['isAdmin'], 'dname' => ssub($name, 80)]);
    return ['token' => $token];
});

/* the browser deletes the message in Firebase (only admins are allowed to); this records it in the Activity tab */
route('POST', '/admin/room-log', function ($ctx) {
    $a = authenticate();
    need_admin($a);
    $b = $ctx['body'];
    $uid = isset($b['uid']) && is_string($b['uid']) ? $b['uid'] : '';
    $text = isset($b['text']) && is_string($b['text']) ? $b['text'] : '';
    $pk = $uid !== '' ? q_val('SELECT user_id FROM users WHERE user_uid = ?', [$uid]) : null;
    log_admin($a, 'delete_chat', $pk ? (int) $pk : null, $text);
    return ['ok' => true];
});
