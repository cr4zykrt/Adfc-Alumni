<?php
/* Tokens, random codes and rate limiting. */

function secret(): string
{
    $s = (string) cfg('secret', '');
    if (strlen($s) < 32 || stripos($s, 'CHANGE-ME') !== false) {
        throw new HttpError(500, 'The server is not set up yet: put a long random "secret" in app/config.php.');
    }
    return $s;
}

function b64url_encode(string $s): string { return rtrim(strtr(base64_encode($s), '+/', '-_'), '='); }

function b64url_decode(string $s): string
{
    $d = base64_decode(strtr($s, '-_', '+/'), true);
    return $d === false ? '' : $d;
}

/* login token: "payload.signature". The payload carries the account id and an expiry time. */
function sign_token(array $claims, int $ttlSeconds): string
{
    $claims['iat'] = time();
    $claims['exp'] = time() + $ttlSeconds;
    $payload = b64url_encode(json_encode($claims));
    return $payload . '.' . b64url_encode(hash_hmac('sha256', $payload, secret(), true));
}

function verify_token(string $token): ?array
{
    $parts = explode('.', $token);
    if (count($parts) !== 2) { return null; }
    $expected = b64url_encode(hash_hmac('sha256', $parts[0], secret(), true));
    if (!hash_equals($expected, $parts[1])) { return null; }
    $claims = json_decode(b64url_decode($parts[0]), true);
    if (!is_array($claims) || !isset($claims['exp']) || (int) $claims['exp'] < time()) { return null; }
    return $claims;
}


/* random public id for an account (24 hex characters, safe in a URL) */
function new_uid(): string { return bin2hex(random_bytes(12)); }

function client_ip(): string { return isset($_SERVER['REMOTE_ADDR']) ? (string) $_SERVER['REMOTE_ADDR'] : '0.0.0.0'; }

/* Allow at most $max tries per $windowSeconds for a key such as "login:1.2.3.4". Throws HTTP 429 when exceeded. */
function rate_limit(string $key, int $max, int $windowSeconds): void
{
    $k = substr(hash('sha256', $key), 0, 40);
    $now = time();
    $row = q_one('SELECT hits, window_start FROM alumni_rate_limits WHERE k = ?', [$k]);
    if (!$row || ($now - strtotime($row['window_start'] . ' UTC')) >= $windowSeconds) {
        q('REPLACE INTO alumni_rate_limits (k, hits, window_start) VALUES (?, 1, ?)', [$k, gmdate('Y-m-d H:i:s', $now)]);
        if (random_int(1, 50) === 1) {   // now and then, sweep out old rows
            q('DELETE FROM alumni_rate_limits WHERE window_start < ?', [gmdate('Y-m-d H:i:s', $now - 86400)]);
        }
        return;
    }
    if ((int) $row['hits'] >= $max) {
        throw new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
    }
    q('UPDATE alumni_rate_limits SET hits = hits + 1 WHERE k = ?', [$k]);
}
