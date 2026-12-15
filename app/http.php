<?php
/* Small helpers: JSON answers, errors, request reading and the route table. */

class HttpError extends Exception
{
    public $status;
    public function __construct(int $status, string $message)
    {
        parent::__construct($message);
        $this->status = $status;
    }
}

function json_out($data, int $status = 200): void
{
    if (!headers_sent()) {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        header('X-Content-Type-Options: nosniff');
    }
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

/* the JSON the browser sent (max about 600 KB, enough for the small profile photo) */
function read_json_body(): array
{
    $raw = file_get_contents('php://input', false, null, 0, 600000);
    if ($raw === false || trim($raw) === '') { return []; }
    $data = json_decode($raw, true);
    if (!is_array($data)) { throw new HttpError(400, 'Invalid data.'); }
    return $data;
}

/* the raw Authorization header, whichever way the web server hands it over */
function auth_header_raw(): string
{
    $h = '';
    if (!empty($_SERVER['HTTP_AUTHORIZATION'])) { $h = $_SERVER['HTTP_AUTHORIZATION']; }
    elseif (!empty($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) { $h = $_SERVER['REDIRECT_HTTP_AUTHORIZATION']; }
    elseif (function_exists('apache_request_headers')) {
        foreach (apache_request_headers() as $k => $v) {
            if (strtolower($k) === 'authorization') { $h = $v; break; }
        }
    }
    return (string) $h;
}

function bearer_token(): ?string
{
    return preg_match('/^Bearer\s+(.+)$/i', auth_header_raw(), $m) ? trim($m[1]) : null;
}

/* the part of the address after ".../api", e.g. "/health" */
function request_path(): string
{
    $uri = parse_url(isset($_SERVER['REQUEST_URI']) ? $_SERVER['REQUEST_URI'] : '/', PHP_URL_PATH);
    $uri = is_string($uri) ? $uri : '/';
    $base = rtrim(str_replace('\\', '/', dirname(isset($_SERVER['SCRIPT_NAME']) ? $_SERVER['SCRIPT_NAME'] : '')), '/');
    if ($base !== '' && strpos($uri, $base) === 0) { $uri = substr($uri, strlen($base)); }
    return '/' . trim($uri, '/');
}

/* ---- routes ---- */
$GLOBALS['ROUTES'] = [];

/* route('GET', '/chat/:id/unsend', function ($ctx) { ... });  ":id" parts arrive URL-decoded in $ctx['params'] */
function route(string $method, string $pattern, callable $handler): void
{
    $regex = '#^' . preg_replace('#:(\w+)#', '(?P<$1>[^/]+)', $pattern) . '$#';
    $GLOBALS['ROUTES'][] = [strtoupper($method), $regex, $handler];
}

function dispatch(): void
{
    $method = strtoupper(isset($_SERVER['REQUEST_METHOD']) ? $_SERVER['REQUEST_METHOD'] : 'GET');
    $path = request_path();
    foreach ($GLOBALS['ROUTES'] as $r) {
        list($m, $regex, $handler) = $r;
        if ($m !== $method || !preg_match($regex, $path, $mm)) { continue; }
        $params = [];
        foreach ($mm as $k => $v) {
            if (is_string($k)) { $params[$k] = rawurldecode($v); }   // decodes "local%3Aabc" style ids
        }
        $ctx = ['params' => $params, 'query' => $_GET, 'method' => $method, 'path' => $path, 'body' => []];
        if ($method === 'POST' || $method === 'PATCH' || $method === 'PUT') { $ctx['body'] = read_json_body(); }
        $out = $handler($ctx);
        json_out($out === null ? ['ok' => true] : $out);
    }
    throw new HttpError(404, 'Not found');
}
