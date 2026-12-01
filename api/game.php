<?php
/*
 * Freefall Chess: online game server.
 *
 * One endpoint, JSON in and out. Each game ("room") is a small JSON file in api/data/,
 * locked with flock() while it changes. Players wait for the other side's move with
 * long-polling: the "poll" action holds the request open until something changes
 * (or about 20 seconds pass), so moves arrive almost instantly without WebSockets.
 *
 * Actions (POST JSON body or GET params):
 *   create  { color: w|b|r, name? }                   -> { code, token, side, view }
 *   join    { code, token?, name? }                   -> { code, token, side, view }
 *   poll    { code, token, since, wait }              -> { view }
 *   move    { code, token, move, ply }                -> { view }
 *   resign  { code, token }                           -> { view }
 *   draw    { code, token, op: offer|accept|decline } -> { view }
 *   rematch { code, token }                           -> { view }
 */
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, max-age=0');
header('X-Content-Type-Options: nosniff');

const DATA_DIR = __DIR__ . '/data';
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I/L mix-ups
const CODE_LEN = 6;
const ROOM_TTL = 7 * 86400;   // rooms are deleted after a week without activity
const ONLINE_SECS = 35;       // a player counts as connected if seen this recently
const MAX_WAIT = 20;          // longest a poll is held open (stay under Cloudflare's 100s)
const MAX_MOVES = 2000;

function respond(array $data, int $status = 200): void {
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_SLASHES);
    exit;
}
function fail(string $msg, int $status = 400): void { respond(['ok' => false, 'error' => $msg], $status); }

function input(): array {
    $in = $_GET;
    if ($_SERVER['REQUEST_METHOD'] === 'POST') {
        $raw = file_get_contents('php://input', false, null, 0, 8192);
        $json = json_decode($raw ?: '[]', true);
        if (is_array($json)) $in = array_merge($in, $json);
    }
    return $in;
}

function ensureDataDir(): void {
    if (!is_dir(DATA_DIR) && !mkdir(DATA_DIR, 0775, true) && !is_dir(DATA_DIR)) fail('Server storage is not writable', 500);
    // keep room files private even if the server ignores .htaccess
    if (!file_exists(DATA_DIR . '/index.html')) @file_put_contents(DATA_DIR . '/index.html', '');
    if (!file_exists(DATA_DIR . '/.htaccess')) @file_put_contents(DATA_DIR . '/.htaccess', "Require all denied\nDeny from all\n");
}

function cleanCode($code): string {
    $code = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string)$code));
    if (strlen($code) !== CODE_LEN || strspn($code, CODE_CHARS) !== CODE_LEN) fail('That code does not look right. Codes are 6 letters and numbers.', 400);
    return $code;
}
// Rooms are stored as .php files that exit straight away if requested over the web,
// so the player tokens inside stay private even where nginx ignores .htaccess.
const GUARD = "<?php http_response_code(404); exit; ?>\n";
function roomPath(string $code): string { return DATA_DIR . '/' . $code . '.php'; }
function encodeRoom(array $room): string { return GUARD . json_encode($room); }
function decodeRoom(string $raw): ?array {
    if (strncmp($raw, GUARD, strlen(GUARD)) === 0) $raw = substr($raw, strlen(GUARD));
    $room = json_decode($raw, true);
    return is_array($room) ? $room : null;
}
function newToken(): string { return bin2hex(random_bytes(16)); }

/* Player names are optional, plain text, at most 20 characters. */
function cleanName($name): string {
    $name = preg_replace('/[\x00-\x1F\x7F<>]/u', '', (string)$name) ?? '';
    $name = trim(preg_replace('/\s+/u', ' ', $name) ?? '');
    return function_exists('mb_substr') ? mb_substr($name, 0, 20, 'UTF-8') : substr($name, 0, 20);
}
function other(string $side): string { return $side === 'w' ? 'b' : 'w'; }

function sideOf(array $room, string $token): ?string {
    if ($token === '') return null;
    foreach (['w', 'b'] as $s) {
        if (!empty($room['seats'][$s]['token']) && hash_equals($room['seats'][$s]['token'], $token)) return $s;
    }
    return null;
}

/* Open a room under an exclusive lock, let $fn change it, save if it changed. */
function withRoom(string $code, callable $fn) {
    $path = roomPath($code);
    if (!file_exists($path)) fail('No game with that code. Check the code, or ask your friend for a new one.', 404);
    $fp = fopen($path, 'c+');
    if (!$fp) fail('Could not open the game', 500);
    flock($fp, LOCK_EX);
    $room = decodeRoom(stream_get_contents($fp) ?: '');
    if (!is_array($room)) { flock($fp, LOCK_UN); fclose($fp); fail('This game is damaged. Start a new one.', 500); }
    $before = json_encode($room);
    $result = $fn($room);
    if (json_encode($room) !== $before) {
        $room['updated'] = time();
        ftruncate($fp, 0);
        rewind($fp);
        fwrite($fp, encodeRoom($room));
        fflush($fp);
    }
    flock($fp, LOCK_UN);
    fclose($fp);
    return $result;
}

function readRoom(string $code): ?array {
    $fp = @fopen(roomPath($code), 'r');
    if (!$fp) return null;
    flock($fp, LOCK_SH);
    $room = decodeRoom(stream_get_contents($fp) ?: '');
    flock($fp, LOCK_UN);
    fclose($fp);
    return $room;
}

/* What one player is allowed to see. Tokens never leave the server. */
function view(array $room, string $side): array {
    $opp = other($side);
    $oppSeat = $room['seats'][$opp] ?? null;
    return [
        'ok' => true,
        'code' => $room['code'],
        'version' => $room['version'],
        'game' => $room['game'],
        'you' => $side,
        'moves' => $room['moves'],
        'result' => $room['result'],
        'drawOffer' => $room['drawOffer'],
        'rematch' => ['you' => !empty($room['rematch'][$side]), 'them' => !empty($room['rematch'][$opp])],
        'names' => [
            'you' => $room['seats'][$side]['name'] ?? '',
            'them' => $oppSeat['name'] ?? '',
        ],
        'opponent' => [
            'joined' => !empty($oppSeat['token']),
            'online' => !empty($oppSeat['seen']) && (time() - $oppSeat['seen']) <= ONLINE_SECS,
        ],
    ];
}

function touch_seen(array &$room, string $side): void {
    // only write presence every few seconds to keep file writes low
    if (time() - ($room['seats'][$side]['seen'] ?? 0) >= 5) $room['seats'][$side]['seen'] = time();
}

function cleanupOldRooms(): void {
    if (random_int(1, 20) !== 1) return;
    foreach (glob(DATA_DIR . '/*.php') ?: [] as $f) {
        if (filemtime($f) < time() - ROOM_TTL) @unlink($f);
    }
}

/* ------------------------------------------------------------------ */

if (!in_array($_SERVER['REQUEST_METHOD'], ['GET', 'POST'], true)) fail('Method not allowed', 405);
ensureDataDir();
$in = input();
$action = (string)($in['action'] ?? '');
$token = preg_replace('/[^a-f0-9]/', '', (string)($in['token'] ?? ''));

switch ($action) {

case 'create': {
    cleanupOldRooms();
    $color = (string)($in['color'] ?? 'w');
    $side = $color === 'b' ? 'b' : ($color === 'r' ? (random_int(0, 1) ? 'w' : 'b') : 'w');
    $code = '';
    for ($i = 0; $i < 20; $i++) {
        $try = '';
        for ($j = 0; $j < CODE_LEN; $j++) $try .= CODE_CHARS[random_int(0, strlen(CODE_CHARS) - 1)];
        $fp = @fopen(roomPath($try), 'x'); // 'x' fails if the file exists, so codes never collide
        if ($fp) { $code = $try; break; }
    }
    if ($code === '') fail('Could not create a game. Try again.', 500);
    $tok = newToken();
    $room = [
        'code' => $code, 'created' => time(), 'updated' => time(), 'version' => 1, 'game' => 1,
        'seats' => ['w' => null, 'b' => null],
        'moves' => [], 'result' => null, 'drawOffer' => null, 'rematch' => [],
    ];
    $room['seats'][$side] = ['token' => $tok, 'seen' => time(), 'name' => cleanName($in['name'] ?? '')];
    flock($fp, LOCK_EX);
    fwrite($fp, encodeRoom($room));
    flock($fp, LOCK_UN);
    fclose($fp);
    respond(['ok' => true, 'code' => $code, 'token' => $tok, 'side' => $side, 'view' => view($room, $side)]);
}

case 'join': {
    $code = cleanCode($in['code'] ?? '');
    $name = cleanName($in['name'] ?? '');
    $res = withRoom($code, function (array &$room) use ($token, $name) {
        $side = sideOf($room, $token);
        if ($side) { // rejoining from the same browser
            $room['seats'][$side]['seen'] = time();
            return [$side, $room['seats'][$side]['token']];
        }
        foreach (['w', 'b'] as $s) {
            if (empty($room['seats'][$s]['token'])) {
                $tok = newToken();
                $room['seats'][$s] = ['token' => $tok, 'seen' => time(), 'name' => $name];
                $room['version']++;
                return [$s, $tok];
            }
        }
        return null;
    });
    if (!$res) fail('This game already has two players.', 409);
    [$side, $tok] = $res;
    $room = readRoom($code);
    respond(['ok' => true, 'code' => $code, 'token' => $tok, 'side' => $side, 'view' => view($room, $side)]);
}

case 'poll': {
    $code = cleanCode($in['code'] ?? '');
    $since = (int)($in['since'] ?? 0);
    $wait = max(0, min(MAX_WAIT, (int)($in['wait'] ?? 0)));
    $side = withRoom($code, function (array &$room) use ($token) {
        $s = sideOf($room, $token);
        if ($s) touch_seen($room, $s);
        return $s;
    });
    if (!$side) fail('You are not a player in this game.', 403);

    ignore_user_abort(false);
    set_time_limit($wait + 10);
    $deadline = microtime(true) + $wait;
    $path = roomPath($code);
    do {
        clearstatcache(true, $path);
        $room = readRoom($code);
        if (!$room) fail('This game has ended and was removed.', 404);
        if ($room['version'] > $since) break;
        if (connection_aborted()) exit;
        usleep(250000);
    } while (microtime(true) < $deadline);
    // colours swap on a rematch, so look the player up again after waiting
    $side = sideOf($room, $token);
    if (!$side) fail('You are not a player in this game.', 403);
    respond(view($room, $side));
}

case 'move': {
    $code = cleanCode($in['code'] ?? '');
    $move = (int)($in['move'] ?? -1);
    $ply = (int)($in['ply'] ?? -1);
    $err = withRoom($code, function (array &$room) use ($token, $move, $ply) {
        $side = sideOf($room, $token);
        if (!$side) return ['You are not a player in this game.', 403];
        if ($room['result']) return ['This game is over.', 409];
        if (empty($room['seats'][other($side)]['token'])) return ['Wait for your friend to join.', 409];
        $count = count($room['moves']);
        if ($ply !== $count) return ['out_of_sync', 409];
        $toMove = $count % 2 === 0 ? 'w' : 'b'; // White always moves first
        if ($toMove !== $side) return ['It is not your turn.', 409];
        if ($move < 0 || $move > 65535 || $count >= MAX_MOVES) return ['Invalid move.', 400];
        $room['moves'][] = $move;
        $room['drawOffer'] = null; // making a move turns down a pending draw offer
        $room['version']++;
        touch_seen($room, $side);
        return null;
    });
    if ($err) fail($err[0], $err[1]);
    respond(viewFor($code, $token));
}

case 'resign': {
    $code = cleanCode($in['code'] ?? '');
    $err = withRoom($code, function (array &$room) use ($token) {
        $side = sideOf($room, $token);
        if (!$side) return ['You are not a player in this game.', 403];
        if (!$room['result']) {
            $room['result'] = ['winner' => other($side), 'reason' => 'resign'];
            $room['version']++;
        }
        return null;
    });
    if ($err) fail($err[0], $err[1]);
    respond(viewFor($code, $token));
}

case 'draw': {
    $code = cleanCode($in['code'] ?? '');
    $op = (string)($in['op'] ?? '');
    $err = withRoom($code, function (array &$room) use ($token, $op) {
        $side = sideOf($room, $token);
        if (!$side) return ['You are not a player in this game.', 403];
        if ($room['result']) return ['This game is over.', 409];
        if ($op === 'offer') {
            if ($room['drawOffer'] === null) { $room['drawOffer'] = $side; $room['version']++; }
        } elseif ($op === 'accept') {
            if ($room['drawOffer'] !== other($side)) return ['There is no draw offer to accept.', 409];
            $room['result'] = ['winner' => null, 'reason' => 'agreed'];
            $room['drawOffer'] = null;
            $room['version']++;
        } elseif ($op === 'decline') {
            if ($room['drawOffer'] === other($side)) { $room['drawOffer'] = null; $room['version']++; }
        } else {
            return ['Unknown draw action.', 400];
        }
        return null;
    });
    if ($err) fail($err[0], $err[1]);
    respond(viewFor($code, $token));
}

case 'rematch': {
    $code = cleanCode($in['code'] ?? '');
    $err = withRoom($code, function (array &$room) use ($token) {
        $side = sideOf($room, $token);
        if (!$side) return ['You are not a player in this game.', 403];
        $room['rematch'][$side] = true;
        if (!empty($room['rematch']['w']) && !empty($room['rematch']['b'])) {
            // both agreed: new game in the same room, colours swapped
            $room['seats'] = ['w' => $room['seats']['b'], 'b' => $room['seats']['w']];
            $room['moves'] = [];
            $room['result'] = null;
            $room['drawOffer'] = null;
            $room['rematch'] = [];
            $room['game']++;
        }
        $room['version']++;
        return null;
    });
    if ($err) fail($err[0], $err[1]);
    respond(viewFor($code, $token));
}

default:
    fail('Unknown action.', 400);
}

function viewFor(string $code, string $token): array {
    $room = readRoom($code);
    if (!$room) fail('Game not found.', 404);
    $side = sideOf($room, $token);
    if (!$side) fail('You are not a player in this game.', 403);
    return view($room, $side);
}
