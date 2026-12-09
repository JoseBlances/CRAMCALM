<?php
/**
 * CramCalm — create the database tables on a fresh server
 * Run by docker/entrypoint.sh at every start. Waits for MySQL, then imports
 * database/schema.sql only when the tables are missing, so existing data is never touched.
 *
 * Usage: php tools/setup_database.php [--wait]
 */
if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

require_once __DIR__ . '/../config.php';

$wait = in_array('--wait', $argv, true);
$dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=%s', DB_HOST, DB_PORT, DB_NAME, DB_CHARSET);

$pdo = null;
for ($attempt = 1; $attempt <= ($wait ? 30 : 1); $attempt++) {
    try {
        $pdo = new PDO($dsn, DB_USER, DB_PASS, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
        break;
    } catch (PDOException $e) {
        fwrite(STDERR, "Waiting for the database ({$e->getMessage()})\n");
        if ($wait) {
            sleep(2);
        }
    }
}
if (!$pdo) {
    fwrite(STDERR, "Could not reach the database at " . DB_HOST . ":" . DB_PORT . "\n");
    exit(1);
}

if ($pdo->query("SHOW TABLES LIKE 'users'")->fetchColumn()) {
    echo "Database tables already exist.\n";
    exit(0);
}

// The schema file targets phpMyAdmin: drop its CREATE DATABASE / USE / DROP lines
// so it runs inside whatever database the host gave us.
$sql = file_get_contents(__DIR__ . '/../database/schema.sql');
$sql = preg_replace('/CREATE DATABASE[^;]*;/is', '', str_replace("\r", '', $sql));
$lines = array_filter(explode("\n", $sql), function ($line) {
    return !preg_match('/^\s*(--|USE |DROP TABLE)/i', $line);
});
$sql = implode("\n", $lines);

foreach (preg_split('/;\s*\n/', $sql) as $statement) {
    if (trim($statement) !== '') {
        $pdo->exec($statement);
    }
}

echo "Database tables created.\n";
