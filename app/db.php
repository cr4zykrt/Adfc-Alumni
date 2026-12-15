<?php
/* Database access (PDO) and short query helpers. The login comes from app/connect.php.
   Every value goes through prepared statements. */

require_once APP_DIR . '/connect.php';

function db(): PDO
{
    static $pdo = null;
    if ($pdo !== null) { return $pdo; }
    try {
        $pdo = connect_database();
    } catch (PDOException $e) {
        app_log('Database connection failed: ' . $e->getMessage());
        throw new HttpError(503, 'The database is not available right now. Please try again later.');
    }
    return $pdo;
}

/* q('SELECT * FROM users WHERE user_id = ?', [5]) */
function q(string $sql, array $params = []): PDOStatement
{
    $st = db()->prepare($sql);
    $i = 1;
    foreach ($params as $v) {
        if (is_int($v))       { $st->bindValue($i, $v, PDO::PARAM_INT); }
        elseif (is_bool($v))  { $st->bindValue($i, $v ? 1 : 0, PDO::PARAM_INT); }
        elseif ($v === null)  { $st->bindValue($i, null, PDO::PARAM_NULL); }
        else                  { $st->bindValue($i, (string) $v, PDO::PARAM_STR); }
        $i++;
    }
    $st->execute();
    return $st;
}

function q_all(string $sql, array $params = []): array { return q($sql, $params)->fetchAll(); }

function q_one(string $sql, array $params = []): ?array
{
    $r = q($sql, $params)->fetch();
    return $r === false ? null : $r;
}

function q_val(string $sql, array $params = [])
{
    $r = q($sql, $params)->fetch(PDO::FETCH_NUM);
    return $r === false ? null : $r[0];
}

function q_id(): int { return (int) db()->lastInsertId(); }

/* runs $fn inside one database transaction: all of its writes succeed together, or none do */
function run_tx(callable $fn)
{
    $pdo = db();
    $pdo->beginTransaction();
    try {
        $result = $fn();
        $pdo->commit();
        return $result;
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) { $pdo->rollBack(); }
        throw $e;
    }
}

/* true when a query failed only because the value already exists (unique key) */
function is_duplicate(PDOException $e): bool
{
    return isset($e->errorInfo[1]) && (int) $e->errorInfo[1] === 1062;
}
