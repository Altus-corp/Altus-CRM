<?php
// WhatsApp Cloud API webhook relay - single file, for cPanel.
// Live at: https://cdn.productivityshastra.com/webhook.php
//
// Meta allows ONE callback URL per app, and changing it later re-runs the subscription handshake.
// Pointing Meta at a domain you own means the CRM can be redeployed or renamed without ever
// touching the Meta app configuration again.
//
// What it does, in this order, because the order is the whole point:
//   1. Authenticate the caller - X-Hub-Signature-256 (HMAC-SHA256 of the raw body, app secret).
//   2. Spool the event to disk - keyed by the body's SHA-256.
//   3. Answer Meta 200         - only once step 2 succeeded.
//   4. Forward to the CRM      - raw bytes + the original signature header, byte for byte.
//
// Steps 2 and 3 come before 4 deliberately. Meta retries any non-200 and then gives up; if the CRM
// is mid-deploy, a failed forward must not become a lost message. The event waits in the spool and
// ?replay=1 pushes it through. If the spool write itself fails, this answers 500 so Meta retries -
// the one case where a retry beats an acknowledgement.
//
// The raw body is never re-serialised, so the CRM's own signature check over the same bytes still
// passes (app/lib/whatsapp/webhook.ts). The relay is never a trusted party; it cannot forge an event.

declare(strict_types=1);

/* ============================== CONFIGURATION - EDIT THIS BLOCK ==============================
 *
 * WARNING: once WA_APP_SECRET below is filled in, this file contains a live credential.
 *   - Do NOT leave a filled-in copy in the CRM repo's public/ folder: anything under public/ is
 *     downloadable by anyone who knows the URL.
 *   - Do NOT commit the filled-in copy to Git.
 * Fill these in on the cPanel copy only. Each value can also come from a PHP environment
 * variable of the same name, which wins over what is written here.
 */

// You invent this; the same value goes in Meta's "Verify token" box and in the CRM's
// WHATSAPP_WEBHOOK_VERIFY_TOKEN. It only guards the one-time handshake.
const WA_VERIFY_TOKEN = 'Unleashed';

// REQUIRED. Meta app -> Settings -> Basic -> App Secret. This is the real credential: it
// authenticates every incoming event. Must be byte-identical to the CRM's WHATSAPP_APP_SECRET,
// or every message is refused with 401.
const WA_APP_SECRET = '';

// Where each event is forwarded - the CRM's own webhook route.
const WA_CRM_URL = 'https://crm.altuscorp.in/api/whatsapp/webhook';

// Authorises ?replay=1, ?status=1, ?diag=1 and ?log=1 only. Nothing to do with Meta.
// Use a DIFFERENT value from the app secret: one should never reveal the other.
// Generate one with:  openssl rand -hex 32
const WA_RELAY_KEY = '';

// Where undelivered events wait. Prefer a path OUTSIDE public_html, e.g.
// '/home/<cpanel-user>/private/whatsapp-webhook-spool'. Left empty, it sits beside this file and
// is protected by a deny-all .htaccess that this script writes - workable, but second best.
const WA_SPOOL_DIR = '';

/* ========================= nothing below here needs editing ================================= */

// A webhook has no human audience: a PHP notice in the body would corrupt the challenge echo and
// could leak a path. Errors go to the host's log, never to the caller.
ini_set('display_errors', '0');
ini_set('log_errors', '1');
error_reporting(E_ALL);

/** Largest webhook body accepted. Real payloads are a few KB; anything near this is not from Meta. */
const RELAY_MAX_BODY_BYTES = 1048576;      // 1 MB
/** Give up forwarding an event after this many attempts and park it in failed/ for inspection. */
const RELAY_MAX_ATTEMPTS = 48;
/** Events pushed per ?replay=1 call, so one cron run cannot exceed max_execution_time. */
const RELAY_REPLAY_BATCH = 50;

function relay_config(): array
{
    static $config = null;
    if ($config !== null) {
        return $config;
    }
    // An environment variable, where the host supports one, beats the constant above - that is how
    // you keep the real app secret out of the file altogether if you would rather.
    $read = static function (string $env, string $fallback): string {
        $value = getenv($env);
        return is_string($value) && trim($value) !== '' ? trim($value) : trim($fallback);
    };
    $spool = $read('WHATSAPP_RELAY_SPOOL_DIR', WA_SPOOL_DIR);
    $config = [
        'verify_token' => $read('WHATSAPP_WEBHOOK_VERIFY_TOKEN', WA_VERIFY_TOKEN),
        'app_secret'   => $read('WHATSAPP_APP_SECRET', WA_APP_SECRET),
        'crm_url'      => $read('CRM_WHATSAPP_WEBHOOK_URL', WA_CRM_URL),
        'relay_key'    => $read('WHATSAPP_RELAY_KEY', WA_RELAY_KEY),
        'spool_dir'    => $spool !== '' ? $spool : (__DIR__ . '/whatsapp-spool'),
    ];
    return $config;
}

/* ------------------------------------------ helpers ------------------------------------------ */

function relay_json(int $status, array $payload): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload);
    exit;
}

/** One line per event. Never the body, never a phone number, never a token - only counts, the hash,
 * the action and the HTTP code. Rejected requests are logged too (that is the whole point of having a
 * log), so the file is capped: anyone who knows the URL could otherwise grow it without limit. */
const RELAY_LOG_MAX_BYTES = 524288;        // 512 KB, then the oldest half is dropped

function relay_log(string $spoolDir, string $message): void
{
    $path = $spoolDir . '/relay.log';
    if (is_file($path) && filesize($path) > RELAY_LOG_MAX_BYTES) {
        $keep = (string) @file_get_contents($path, false, null, intdiv(RELAY_LOG_MAX_BYTES, 2));
        @file_put_contents($path, "--- trimmed ---\n" . $keep, LOCK_EX);
    }
    @file_put_contents($path, gmdate('c') . ' ' . $message . "\n", FILE_APPEND | LOCK_EX);
}

/** What arrived, without what it said. Counts and field names only - no phone numbers, no text. */
function relay_summarise(string $rawBody): string
{
    $payload = json_decode($rawBody, true);
    if (!is_array($payload)) return 'unparseable-body';
    $messages = 0; $statuses = 0; $fields = []; $waba = '';
    foreach ($payload['entry'] ?? [] as $entry) {
        if (!is_array($entry)) continue;
        if ($waba === '' && isset($entry['id'])) $waba = (string) $entry['id'];
        foreach ($entry['changes'] ?? [] as $change) {
            if (!is_array($change)) continue;
            if (isset($change['field'])) $fields[(string) $change['field']] = true;
            $value = is_array($change['value'] ?? null) ? $change['value'] : [];
            $messages += is_array($value['messages'] ?? null) ? count($value['messages']) : 0;
            $statuses += is_array($value['statuses'] ?? null) ? count($value['statuses']) : 0;
        }
    }
    return sprintf('field=%s messages=%d statuses=%d waba=%s',
        implode(',', array_keys($fields)) ?: '-', $messages, $statuses, $waba ?: '-');
}

function relay_prepare_spool(string $spoolDir): bool
{
    foreach ([$spoolDir, $spoolDir . '/failed'] as $directory) {
        if (!is_dir($directory) && !@mkdir($directory, 0700, true) && !is_dir($directory)) {
            return false;
        }
    }
    // Matters most when the spool sits under public_html: without this, stored payloads would be
    // downloadable by anyone who guessed the folder name.
    $guard = $spoolDir . '/.htaccess';
    if (!is_file($guard)) {
        @file_put_contents($guard, "Require all denied\nOrder allow,deny\nDeny from all\n");
    }
    return is_writable($spoolDir);
}

/**
 * POST the stored event to the CRM with the signature Meta sent, so the CRM's own verification is
 * the one that decides. Returns the HTTP status, or 0 when the request never completed.
 */
function relay_forward(string $crmUrl, string $rawBody, string $signature, string $eventHash): int
{
    if ($crmUrl === '' || !function_exists('curl_init')) {
        return 0;
    }
    $handle = curl_init($crmUrl);
    if ($handle === false) {
        return 0;
    }
    curl_setopt_array($handle, [
        CURLOPT_POST           => true,
        CURLOPT_POSTFIELDS     => $rawBody,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER     => [
            'Content-Type: application/json',
            'X-Hub-Signature-256: ' . $signature,
            // Diagnostics only. The CRM authenticates by signature, never by these.
            'X-Relay-Event: ' . substr($eventHash, 0, 16),
            'User-Agent: AltusCRM-WhatsApp-Relay/1.0',
        ],
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_TIMEOUT        => 15,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_FOLLOWLOCATION => false,   // a 3xx to another host would resend the payload elsewhere
    ]);
    curl_exec($handle);
    $status = (int) curl_getinfo($handle, CURLINFO_HTTP_CODE);
    curl_close($handle);
    return $status;
}

/** Push one spooled envelope. Deletes it on success, parks it after too many attempts. */
function relay_flush_file(string $path, string $crmUrl, string $spoolDir): string
{
    $contents = @file_get_contents($path);
    if ($contents === false) {
        return 'unreadable';
    }
    $envelope = json_decode($contents, true);
    if (!is_array($envelope) || !isset($envelope['body']) || !is_string($envelope['body'])) {
        @rename($path, $spoolDir . '/failed/' . basename($path));
        return 'corrupt';
    }

    $eventHash = isset($envelope['hash']) && is_string($envelope['hash']) ? $envelope['hash'] : basename($path, '.json');
    $signature = isset($envelope['signature']) && is_string($envelope['signature']) ? $envelope['signature'] : '';
    $status = relay_forward($crmUrl, $envelope['body'], $signature, $eventHash);

    if ($status >= 200 && $status < 300) {
        @unlink($path);
        relay_log($spoolDir, substr($eventHash, 0, 16) . ' forwarded ' . $status);
        return 'forwarded';
    }

    $attempts = (int) ($envelope['attempts'] ?? 0) + 1;
    $envelope['attempts'] = $attempts;
    $envelope['last_status'] = $status;
    $envelope['last_attempt_at'] = gmdate('c');
    @file_put_contents($path, json_encode($envelope), LOCK_EX);

    if ($attempts >= RELAY_MAX_ATTEMPTS) {
        @rename($path, $spoolDir . '/failed/' . basename($path));
        relay_log($spoolDir, substr($eventHash, 0, 16) . ' parked after ' . $attempts . ' attempts, last ' . $status);
        return 'parked';
    }
    relay_log($spoolDir, substr($eventHash, 0, 16) . ' pending (' . $attempts . ') last ' . $status);
    return 'pending';
}

/* -------------------------------------------- routing ---------------------------------------- */

$config = relay_config();
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

// ?replay=1 / ?status=1 / ?diag=1 / ?log=1 - operator endpoints, authorised by the relay key.
$wantsReplay = isset($_GET['replay']);
$wantsStatus = isset($_GET['status']);
$wantsDiag   = isset($_GET['diag']);
$wantsLog    = isset($_GET['log']);
if ($wantsReplay || $wantsStatus || $wantsDiag || $wantsLog) {
    $presentedKey = $_SERVER['HTTP_X_RELAY_KEY'] ?? ($_GET['key'] ?? '');
    if ($config['relay_key'] === '' || !is_string($presentedKey) || !hash_equals($config['relay_key'], $presentedKey)) {
        relay_json(403, ['ok' => false, 'error' => 'Forbidden.']);
    }

    // Setup check. Reports whether each value is set and how long it is - never the value itself.
    if ($wantsDiag) {
        $describe = static function (string $value): string {
            return $value === '' ? 'MISSING' : 'set (' . strlen($value) . ' chars)';
        };
        relay_json(200, [
            'ok' => true,
            'verify_token'   => $describe($config['verify_token']),
            'app_secret'     => $describe($config['app_secret']),
            'relay_key'      => $describe($config['relay_key']),
            'crm_url'        => $config['crm_url'] !== '' ? $config['crm_url'] : 'MISSING',
            'spool_dir'      => $config['spool_dir'],
            'spool_writable' => relay_prepare_spool($config['spool_dir']),
            'curl_available' => function_exists('curl_init'),
            'php_version'    => PHP_VERSION,
        ]);
    }

    // ?log=1 - the last lines of relay.log, as plain text. The spool is not web-reachable, so this is
    // the only way to read it without cPanel's file manager.
    if ($wantsLog) {
        relay_prepare_spool($config['spool_dir']);
        $path = $config['spool_dir'] . '/relay.log';
        header('Content-Type: text/plain; charset=utf-8');
        header('Cache-Control: no-store');
        if (!is_file($path)) {
            exit("No log yet. Nothing has reached this file since logging was added.
");
        }
        $lines = preg_split('/
?
/', (string) @file_get_contents($path)) ?: [];
        $lines = array_values(array_filter($lines, static fn ($l) => $l !== ''));
        $want = max(1, min(500, (int) ($_GET['lines'] ?? 100)));
        echo implode("
", array_slice($lines, -$want)) . "
";
        exit;
    }

    if (!relay_prepare_spool($config['spool_dir'])) {
        relay_json(503, ['ok' => false, 'error' => 'Spool directory is not writable.']);
    }
    $queued = glob($config['spool_dir'] . '/*.json') ?: [];
    sort($queued);                                     // oldest first: filenames are time-prefixed
    if ($wantsStatus) {
        relay_json(200, [
            'ok' => true,
            'queued' => count($queued),
            'parked' => count(glob($config['spool_dir'] . '/failed/*.json') ?: []),
            'crm_configured' => $config['crm_url'] !== '',
        ]);
    }

    $report = ['forwarded' => 0, 'pending' => 0, 'parked' => 0, 'corrupt' => 0, 'unreadable' => 0];
    foreach (array_slice($queued, 0, RELAY_REPLAY_BATCH) as $path) {
        $outcome = relay_flush_file($path, $config['crm_url'], $config['spool_dir']);
        $report[$outcome] = ($report[$outcome] ?? 0) + 1;
    }
    relay_json(200, ['ok' => true, 'replayed' => $report, 'remaining' => max(0, count($queued) - RELAY_REPLAY_BATCH)]);
}

// Meta's subscription handshake. HEAD is treated as GET so uptime probes do not see a 405.
if ($method === 'GET' || $method === 'HEAD') {
    if ($config['verify_token'] === '') {
        relay_json(503, ['ok' => false, 'error' => 'Webhook verify token is not configured.']);
    }
    // PHP rewrites dots in query keys to underscores on some versions, so both spellings are read.
    $mode = $_GET['hub_mode'] ?? ($_GET['hub.mode'] ?? '');
    $token = $_GET['hub_verify_token'] ?? ($_GET['hub.verify_token'] ?? '');
    $challenge = $_GET['hub_challenge'] ?? ($_GET['hub.challenge'] ?? '');
    if ($mode !== 'subscribe' || !is_string($token) || !hash_equals($config['verify_token'], $token)) {
        relay_prepare_spool($config['spool_dir']);
        relay_log($config['spool_dir'], sprintf('handshake REFUSED mode=%s token=%s',
            is_string($mode) && $mode !== '' ? $mode : '-',
            is_string($token) && $token !== '' ? 'wrong (' . strlen($token) . ' chars)' : 'missing'));
        http_response_code(403);
        header('Content-Type: text/plain; charset=utf-8');
        echo 'Forbidden';
        exit;
    }
    relay_prepare_spool($config['spool_dir']);
    relay_log($config['spool_dir'], 'handshake OK');
    // Meta requires the challenge echoed back as plain text, nothing else in the body.
    http_response_code(200);
    header('Content-Type: text/plain; charset=utf-8');
    echo is_string($challenge) ? $challenge : '';
    exit;
}

if ($method !== 'POST') {
    header('Allow: GET, HEAD, POST');
    relay_json(405, ['ok' => false, 'error' => 'GET or POST only.']);
}

/* --------------------------------------- the event itself ------------------------------------ */

if ($config['app_secret'] === '') {
    // Refusing beats accepting: an unsigned event cannot be told from a forged one, and the CRM
    // would reject it anyway. 503 makes Meta retry once the secret is in place.
    relay_prepare_spool($config['spool_dir']);
    relay_log($config['spool_dir'], 'POST REFUSED 503 app secret not configured');
    relay_json(503, ['ok' => false, 'error' => 'App secret is not configured.']);
}

if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > RELAY_MAX_BODY_BYTES) {
    relay_json(413, ['ok' => false, 'error' => 'Payload too large.']);
}
$rawBody = file_get_contents('php://input');
if (!is_string($rawBody) || $rawBody === '' || strlen($rawBody) > RELAY_MAX_BODY_BYTES) {
    relay_json(400, ['ok' => false, 'error' => 'Empty or oversized body.']);
}

$signatureHeader = $_SERVER['HTTP_X_HUB_SIGNATURE_256'] ?? '';
$presented = is_string($signatureHeader) ? trim(preg_replace('/^sha256=/i', '', $signatureHeader) ?? '') : '';
if ($presented === '' || !preg_match('/^[0-9a-f]{64}$/i', $presented)) {
    relay_prepare_spool($config['spool_dir']);
    relay_log($config['spool_dir'], 'POST REFUSED 401 no X-Hub-Signature-256 (not from Meta, or a manual test)');
    relay_json(401, ['ok' => false, 'error' => 'Signature missing.']);
}
if (!hash_equals(hash_hmac('sha256', $rawBody, $config['app_secret']), strtolower($presented))) {
    // Nothing is spooled for an unverified request - otherwise anyone with the URL could fill the disk.
    // It IS logged, because a wrong app secret looks exactly like silence from Meta otherwise.
    relay_prepare_spool($config['spool_dir']);
    relay_log($config['spool_dir'], sprintf(
        'POST REFUSED 401 SIGNATURE MISMATCH - the app secret here does not match the Meta app that sent this. %s',
        relay_summarise($rawBody)));
    relay_json(401, ['ok' => false, 'error' => 'Signature mismatch.']);
}

if (!relay_prepare_spool($config['spool_dir'])) {
    // Cannot store it, so do not acknowledge it: 500 keeps the event alive in Meta's retry queue.
    relay_json(500, ['ok' => false, 'error' => 'Spool directory is not writable.']);
}

// Same hash the CRM dedupes on (webhook.ts eventHash), so a Meta retry overwrites one spool file
// instead of queueing the event twice.
$eventHash = hash('sha256', $rawBody);
$spoolPath = $config['spool_dir'] . '/' . gmdate('Ymd-His') . '-' . substr($eventHash, 0, 16) . '.json';
$duplicate = false;
$attempts = 0;
foreach (glob($config['spool_dir'] . '/*-' . substr($eventHash, 0, 16) . '.json') ?: [] as $existing) {
    $spoolPath = $existing;
    $duplicate = true;
    // Carry the attempt count over. A Meta retry must not reset it, or an event that can never be
    // forwarded would be retried for ever instead of being parked in failed/ for a human to see.
    $previous = json_decode((string) @file_get_contents($existing), true);
    if (is_array($previous)) {
        $attempts = (int) ($previous['attempts'] ?? 0);
    }
    break;
}

$envelope = json_encode([
    'hash' => $eventHash,
    'signature' => 'sha256=' . strtolower($presented),
    'received_at' => gmdate('c'),
    'attempts' => $attempts,
    'body' => $rawBody,
]);
if ($envelope === false || @file_put_contents($spoolPath, $envelope, LOCK_EX) === false) {
    relay_json(500, ['ok' => false, 'error' => 'Unable to store the event.']);
}

relay_log($config['spool_dir'], sprintf('%s ACCEPTED %s%s',
    substr($eventHash, 0, 16), relay_summarise($rawBody), $duplicate ? ' (Meta retry)' : ''));

// Safely stored - from here on Meta gets a 200 whatever the CRM does.
$outcome = relay_flush_file($spoolPath, $config['crm_url'], $config['spool_dir']);
relay_json(200, ['ok' => true, 'stored' => true, 'duplicate' => $duplicate, 'delivery' => $outcome]);
